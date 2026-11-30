// Generated from packages/shared/vehicle-catalog.json by generate-vehicle-catalog.mjs.
// Do not edit apps/api/src/captains/vehicle-catalog.ts by hand; edit the JSON source and re-run the generator.


export const VEHICLE_OTHER = 'OTHER';
export const VEHICLE_MAKE_MAX_LENGTH = 60;
export const VEHICLE_MODEL_MAX_LENGTH = 80;

export const VEHICLE_BRANDS = [
  { value: "Sanya", arabic: "سانيا", models: [] },
  { value: "Zongshen", arabic: "زونجشن", models: [] },
  { value: "Loncin", arabic: "لونسين", models: [] },
  { value: "Lifan", arabic: "ليفان", models: [] },
  { value: "Haojue", arabic: "هوجو", models: [] },
  { value: "Qingqi", arabic: "تشينجكي", models: [] },
  { value: "Jincheng", arabic: "جينشينج", models: [] },
  { value: "Dayang", arabic: "دايانج", models: [] },
  { value: "CFMoto", arabic: "سي إف موتو", models: [] },
  { value: "Benelli", arabic: "بينيلي", models: [] },
  { value: "Keeway", arabic: "كي وي", models: [] },
  { value: "Zontes", arabic: "زونتيس", models: [] },
  { value: "Voge", arabic: "فوجي", models: [] },
  { value: "Honda", arabic: "هوندا", models: ["CG125", "Wave"] },
  { value: "Yamaha", arabic: "ياماها", models: ["YBR125"] },
  { value: "Suzuki", arabic: "سوزوكي", models: ["GS125"] },
  { value: "Bajaj", arabic: "باجاج", models: ["Boxer 150"] },
  { value: "TVS", arabic: "تي في إس", models: [] },
  { value: "Hero", arabic: "هيرو", models: [] },
  { value: "Kymco", arabic: "كيمكو", models: [] },
  { value: "SYM", arabic: "سيم", models: [] },
  { value: "Vespa", arabic: "فيسبا", models: [] },
  { value: "Piaggio", arabic: "بياجيو", models: [] },
] as const;

const findIgnoreCase = (values: readonly string[], input: string): string | null =>
  values.find((value) => value.toLowerCase() === input.toLowerCase()) ?? null;

export function canonicalMake(value: string): string | null {
  return findIgnoreCase(VEHICLE_BRANDS.map((brand) => brand.value), value.trim());
}

export function canonicalModel(make: string, value: string): string | null {
  const brand = VEHICLE_BRANDS.find((item) => item.value === canonicalMake(make));
  if (!brand) return null;
  return findIgnoreCase(brand.models, value.trim());
}

/** Trim, collapse whitespace and reject control characters. */
export function sanitizeVehicleText(value: string, maxLength: number): string | null {
  const trimmed = value.replace(/\s+/g, ' ').trim();
  if (!trimmed || trimmed.length > maxLength || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  return trimmed;
}

/** A known catalog value is canonicalized; anything else is kept as sanitized free text. */
export function normalizeVehicleMake(value: string): string | null {
  return canonicalMake(value) ?? sanitizeVehicleText(value, VEHICLE_MAKE_MAX_LENGTH);
}

export function normalizeVehicleModel(make: string, value: string): string | null {
  return canonicalModel(make, value) ?? sanitizeVehicleText(value, VEHICLE_MODEL_MAX_LENGTH);
}
