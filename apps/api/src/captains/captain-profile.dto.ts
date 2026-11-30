import { IsDateString, IsIn, IsOptional, IsPhoneNumber, IsString, Matches, Validate, ValidationArguments, ValidationOptions, ValidatorConstraint, ValidatorConstraintInterface } from 'class-validator';
import { EGYPT_GOVERNORATE_NAMES, type EgyptGovernorateName } from './national-id.util';
import { canonicalMake, normalizeVehicleMake, normalizeVehicleModel, sanitizeVehicleText, VEHICLE_MAKE_MAX_LENGTH, VEHICLE_MODEL_MAX_LENGTH } from './vehicle-catalog';

@ValidatorConstraint({ name: 'vehicleMake', async: false })
class VehicleMakeConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return typeof value === 'string' && normalizeVehicleMake(value) !== null;
  }

  defaultMessage(): string {
    return `vehicleMake must be a listed brand or free text up to ${VEHICLE_MAKE_MAX_LENGTH} characters`;
  }
}

@ValidatorConstraint({ name: 'vehicleModel', async: false })
class VehicleModelConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments): boolean {
    if (typeof value !== 'string') return false;
    const make = (args.object as CaptainProfileUpdateDto).vehicleMake;
    if (make && canonicalMake(make)) {
      return normalizeVehicleModel(make, value) !== null;
    }
    return sanitizeVehicleText(value, VEHICLE_MODEL_MAX_LENGTH) !== null;
  }

  defaultMessage(): string {
    return `vehicleModel must be a listed model or free text up to ${VEHICLE_MODEL_MAX_LENGTH} characters`;
  }
}

function IsVehicleMake(options?: ValidationOptions) {
  return Validate(VehicleMakeConstraint, options);
}

function IsVehicleModel(options?: ValidationOptions) {
  return Validate(VehicleModelConstraint, options);
}

export class CaptainProfileUpdateDto {
  @IsOptional()
  @Matches(/^\d{14}$/, { message: 'National ID must be exactly 14 digits' })
  nationalId?: string;

  @IsOptional()
  @IsPhoneNumber('EG')
  phone?: string;

  @IsOptional()
  @IsIn(EGYPT_GOVERNORATE_NAMES as readonly string[])
  governorate?: EgyptGovernorateName;

  @IsOptional()
  @IsString()
  licenseNumber?: string;

  @IsOptional()
  @IsString()
  vehicleRegistrationNumber?: string;

  @IsOptional()
  @IsString()
  vehiclePlate?: string;

  @IsOptional()
  @IsString()
  @IsVehicleMake()
  vehicleMake?: string;

  @IsOptional()
  @IsString()
  @IsVehicleModel()
  vehicleModel?: string;

  @IsOptional()
  @IsString()
  vehicleColor?: string;

  @IsOptional()
  @IsDateString()
  dateOfBirth?: string;
}
