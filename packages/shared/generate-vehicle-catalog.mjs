/**
 * Generates the motorcycle brand/model catalog for API, admin and mobile from
 * the single editable source `vehicle-catalog.json`.
 *
 * Usage:
 *   node packages/shared/generate-vehicle-catalog.mjs          # write files
 *   node packages/shared/generate-vehicle-catalog.mjs --check  # verify no drift
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const sourcePath = join(root, 'packages', 'shared', 'vehicle-catalog.json');
const header = (target) =>
  `// Generated from packages/shared/vehicle-catalog.json by generate-vehicle-catalog.mjs.\n// Do not edit ${target} by hand; edit the JSON source and re-run the generator.\n\n`;

const tsString = (value) => JSON.stringify(value);
const dartString = (value) =>
  `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

function render() {
  const catalog = JSON.parse(readFileSync(sourcePath, 'utf8'));
  const other = catalog.otherLabel;
  const makeMax = catalog.maxLengths.make;
  const modelMax = catalog.maxLengths.model;

  const api = [
    header('apps/api/src/captains/vehicle-catalog.ts'),
    "export const VEHICLE_OTHER = 'OTHER';",
    `export const VEHICLE_MAKE_MAX_LENGTH = ${makeMax};`,
    `export const VEHICLE_MODEL_MAX_LENGTH = ${modelMax};`,
    '',
    'export const VEHICLE_BRANDS = [',
    ...catalog.brands.map(
      (brand) =>
        `  { value: ${tsString(brand.value)}, arabic: ${tsString(brand.ar)}, models: [${brand.models.map(tsString).join(', ')}] },`,
    ),
    '] as const;',
    '',
    'const findIgnoreCase = (values: readonly string[], input: string): string | null =>',
    '  values.find((value) => value.toLowerCase() === input.toLowerCase()) ?? null;',
    '',
    'export function canonicalMake(value: string): string | null {',
    '  return findIgnoreCase(VEHICLE_BRANDS.map((brand) => brand.value), value.trim());',
    '}',
    '',
    'export function canonicalModel(make: string, value: string): string | null {',
    '  const brand = VEHICLE_BRANDS.find((item) => item.value === canonicalMake(make));',
    '  if (!brand) return null;',
    '  return findIgnoreCase(brand.models, value.trim());',
    '}',
    '',
    '/** Trim, collapse whitespace and reject control characters. */',
    'export function sanitizeVehicleText(value: string, maxLength: number): string | null {',
    "  const trimmed = value.replace(/\\s+/g, ' ').trim();",
    '  if (!trimmed || trimmed.length > maxLength || /[\\u0000-\\u001f\\u007f]/.test(trimmed)) return null;',
    '  return trimmed;',
    '}',
    '',
    '/** A known catalog value is canonicalized; anything else is kept as sanitized free text. */',
    'export function normalizeVehicleMake(value: string): string | null {',
    '  return canonicalMake(value) ?? sanitizeVehicleText(value, VEHICLE_MAKE_MAX_LENGTH);',
    '}',
    '',
    'export function normalizeVehicleModel(make: string, value: string): string | null {',
    '  return canonicalModel(make, value) ?? sanitizeVehicleText(value, VEHICLE_MODEL_MAX_LENGTH);',
    '}',
    '',
  ].join('\n');

  const admin = [
    header('apps/admin/src/vehicle-catalog.ts'),
    `export const VEHICLE_OTHER = 'OTHER'`,
    `export const VEHICLE_OTHER_LABEL = ${tsString(other.en)}`,
    `export const VEHICLE_MAKE_MAX_LENGTH = ${makeMax}`,
    `export const VEHICLE_MODEL_MAX_LENGTH = ${modelMax}`,
    '',
    'export const VEHICLE_BRANDS = [',
    ...catalog.brands.map(
      (brand) =>
        `  { value: ${tsString(brand.value)}, arabic: ${tsString(brand.ar)}, models: [${brand.models.map(tsString).join(', ')}] },`,
    ),
    '] as const',
    '',
    'const canonical = (values: readonly string[], value: string | null | undefined): string | null => {',
    "  const trimmed = value?.trim();",
    '  if (!trimmed) return null;',
    '  return values.find((item) => item.toLowerCase() === trimmed.toLowerCase()) ?? null;',
    '}',
    '',
    'export function vehicleBrandLabel(value: string | null | undefined): string | null {',
    '  const trimmed = value?.trim();',
    '  if (!trimmed) return null;',
    '  return canonical(VEHICLE_BRANDS.map((brand) => brand.value), trimmed) ?? trimmed;',
    '}',
    '',
    'export function vehicleModelLabel(make: string | null | undefined, value: string | null | undefined): string | null {',
    '  const trimmed = value?.trim();',
    '  if (!trimmed) return null;',
    '  const brand = VEHICLE_BRANDS.find((item) => item.value === canonical(VEHICLE_BRANDS.map((b) => b.value), make));',
    '  return (brand && canonical(brand.models, trimmed)) ?? trimmed;',
    '}',
    '',
  ].join('\n');

  const dart = [
    header('apps/mobile/lib/core/vehicle_catalog.dart'),
    'class VehicleBrand {',
    '  const VehicleBrand({',
    '    required this.value,',
    '    required this.arabic,',
    '    required this.models,',
    '  });',
    '',
    '  final String value;',
    '  final String arabic;',
    '  final List<String> models;',
    '}',
    '',
    "const String vehicleOther = 'OTHER';",
    `const String vehicleOtherLabelEn = ${dartString(other.en)};`,
    `const String vehicleOtherLabelAr = ${dartString(other.ar)};`,
    `const int vehicleMakeMaxLength = ${makeMax};`,
    `const int vehicleModelMaxLength = ${modelMax};`,
    '',
    'const List<VehicleBrand> vehicleBrands = <VehicleBrand>[',
    ...catalog.brands.map(
      (brand) =>
        `  VehicleBrand(value: ${dartString(brand.value)}, arabic: ${dartString(brand.ar)}, models: <String>[${brand.models.map(dartString).join(', ')}]),`,
    ),
    '];',
    '',
    'VehicleBrand? vehicleBrandByValue(String value) {',
    '  for (final brand in vehicleBrands) {',
    '    if (brand.value.toLowerCase() == value.trim().toLowerCase()) return brand;',
    '  }',
    '  return null;',
    '}',
    '',
    'List<String> vehicleModelsByBrand(String? value) {',
    '  final brand = value == null ? null : vehicleBrandByValue(value);',
    '  return brand?.models ?? const <String>[];',
    '}',
    '',
  ].join('\n');

  return [
    { path: join(root, 'apps/api/src/captains/vehicle-catalog.ts'), content: api },
    { path: join(root, 'apps/admin/src/vehicle-catalog.ts'), content: admin },
    { path: join(root, 'apps/mobile/lib/core/vehicle_catalog.dart'), content: dart },
  ];
}

export function catalogDrift() {
  return render()
    .filter(({ path, content }) => {
      try {
        return readFileSync(path, 'utf8') !== content;
      } catch {
        return true;
      }
    })
    .map(({ path }) => path.replace(`${root}\\`, '').replace(`${root}/`, '').replaceAll('\\', '/'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--check')) {
    const drift = catalogDrift();
    if (drift.length) {
      console.error(`Generated catalog files are out of date: ${drift.join(', ')}`);
      process.exitCode = 1;
    } else {
      console.log('Generated catalog files are up to date.');
    }
  } else {
    for (const { path, content } of render()) writeFileSync(path, content, 'utf8');
    console.log('Generated catalog files updated.');
  }
}
