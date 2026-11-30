// Generated from packages/shared/vehicle-catalog.json by generate-vehicle-catalog.mjs.
// Do not edit apps/admin/src/vehicle-catalog.ts by hand; edit the JSON source and re-run the generator.


export const VEHICLE_OTHER = 'OTHER'
export const VEHICLE_OTHER_LABEL = "Other"
export const VEHICLE_MAKE_MAX_LENGTH = 60
export const VEHICLE_MODEL_MAX_LENGTH = 80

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
] as const

const canonical = (values: readonly string[], value: string | null | undefined): string | null => {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return values.find((item) => item.toLowerCase() === trimmed.toLowerCase()) ?? null;
}

export function vehicleBrandLabel(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return canonical(VEHICLE_BRANDS.map((brand) => brand.value), trimmed) ?? trimmed;
}

export function vehicleModelLabel(make: string | null | undefined, value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const brand = VEHICLE_BRANDS.find((item) => item.value === canonical(VEHICLE_BRANDS.map((b) => b.value), make));
  return (brand && canonical(brand.models, trimmed)) ?? trimmed;
}
