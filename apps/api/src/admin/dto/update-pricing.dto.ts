import { Transform } from 'class-transformer';
import { IsArray, IsBoolean, IsEnum, IsInt, IsNumber, IsOptional, Max, Min } from 'class-validator';
import { ShipmentCategory } from '@prisma/client';

/**
 * Prisma Decimal columns are serialized as strings, and keyboard input can
 * contain Arabic-Indic digits/separators. Normalize before class-validator so
 * the global ValidationPipe can stay strict (whitelist + forbidNonWhitelisted).
 */
function normalizeNumber(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const normalized = value
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06F0))
    .replace(/٫/g, '.')
    .replace(/[٬,\s\u00a0]/g, '')
    .trim();
  return normalized === '' ? Number.NaN : Number(normalized);
}

const Numeric = () => Transform(({ value }) => normalizeNumber(value));

export class UpdatePricingDto {
  @Numeric() @IsNumber() @Min(0) basePrice: number;
  @Numeric() @IsNumber() @Min(0) pricePerKm: number;
  @Numeric() @IsNumber() @Min(0) @Max(100) commissionPercent: number;
  @Numeric() @IsNumber() @Min(0) minimumWalletBalance: number;
  @IsOptional() @Numeric() @IsNumber() @Min(1) minTopUpAmount?: number;
  @IsOptional() @Numeric() @IsNumber() @Min(1) maxTopUpAmount?: number;
  @IsOptional() @Numeric() @IsNumber() @Min(0) @Max(20) paymentFeePercent?: number;
  @IsOptional() @Numeric() @IsNumber() @Min(0) paymentFeeFixed?: number;
  @IsOptional() @Numeric() @IsNumber() @Min(0) manualCreditMaxAmount?: number;
  @IsOptional() @Numeric() @IsNumber() @Min(0) advanceMaxOpenTotal?: number;
  @IsOptional() @Numeric() @IsInt() @Min(0) @Max(10000) advanceMinCompletedTrips?: number;
  @IsOptional() @IsBoolean() advanceRequiresTopUp?: boolean;
  @IsOptional() @Numeric() @IsInt() @Min(0) @Max(168) commissionRefundDelayHours?: number;
  @IsOptional() @IsBoolean() captainReleaseRefundDelayed?: boolean;
  @IsOptional() @IsArray() @IsEnum(ShipmentCategory, { each: true }) disabledCategories?: ShipmentCategory[];
}
