// Generated from packages/shared/vehicle-catalog.json by generate-vehicle-catalog.mjs.
// Do not edit apps/mobile/lib/core/vehicle_catalog.dart by hand; edit the JSON source and re-run the generator.


class VehicleBrand {
  const VehicleBrand({
    required this.value,
    required this.arabic,
    required this.models,
  });

  final String value;
  final String arabic;
  final List<String> models;
}

const String vehicleOther = 'OTHER';
const String vehicleOtherLabelEn = 'Other';
const String vehicleOtherLabelAr = 'أخرى';
const int vehicleMakeMaxLength = 60;
const int vehicleModelMaxLength = 80;

const List<VehicleBrand> vehicleBrands = <VehicleBrand>[
  VehicleBrand(value: 'Sanya', arabic: 'سانيا', models: <String>[]),
  VehicleBrand(value: 'Zongshen', arabic: 'زونجشن', models: <String>[]),
  VehicleBrand(value: 'Loncin', arabic: 'لونسين', models: <String>[]),
  VehicleBrand(value: 'Lifan', arabic: 'ليفان', models: <String>[]),
  VehicleBrand(value: 'Haojue', arabic: 'هوجو', models: <String>[]),
  VehicleBrand(value: 'Qingqi', arabic: 'تشينجكي', models: <String>[]),
  VehicleBrand(value: 'Jincheng', arabic: 'جينشينج', models: <String>[]),
  VehicleBrand(value: 'Dayang', arabic: 'دايانج', models: <String>[]),
  VehicleBrand(value: 'CFMoto', arabic: 'سي إف موتو', models: <String>[]),
  VehicleBrand(value: 'Benelli', arabic: 'بينيلي', models: <String>[]),
  VehicleBrand(value: 'Keeway', arabic: 'كي وي', models: <String>[]),
  VehicleBrand(value: 'Zontes', arabic: 'زونتيس', models: <String>[]),
  VehicleBrand(value: 'Voge', arabic: 'فوجي', models: <String>[]),
  VehicleBrand(value: 'Honda', arabic: 'هوندا', models: <String>['CG125', 'Wave']),
  VehicleBrand(value: 'Yamaha', arabic: 'ياماها', models: <String>['YBR125']),
  VehicleBrand(value: 'Suzuki', arabic: 'سوزوكي', models: <String>['GS125']),
  VehicleBrand(value: 'Bajaj', arabic: 'باجاج', models: <String>['Boxer 150']),
  VehicleBrand(value: 'TVS', arabic: 'تي في إس', models: <String>[]),
  VehicleBrand(value: 'Hero', arabic: 'هيرو', models: <String>[]),
  VehicleBrand(value: 'Kymco', arabic: 'كيمكو', models: <String>[]),
  VehicleBrand(value: 'SYM', arabic: 'سيم', models: <String>[]),
  VehicleBrand(value: 'Vespa', arabic: 'فيسبا', models: <String>[]),
  VehicleBrand(value: 'Piaggio', arabic: 'بياجيو', models: <String>[]),
];

VehicleBrand? vehicleBrandByValue(String value) {
  for (final brand in vehicleBrands) {
    if (brand.value.toLowerCase() == value.trim().toLowerCase()) return brand;
  }
  return null;
}

List<String> vehicleModelsByBrand(String? value) {
  final brand = value == null ? null : vehicleBrandByValue(value);
  return brand?.models ?? const <String>[];
}
