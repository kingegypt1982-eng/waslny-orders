import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  Max,
  Min,
} from 'class-validator';

export class UpdateWelcomeOfferSettingsDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(100000) captainLimit?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100000) bonusAmount?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100) promoCommissionPercent?: number;
  @IsOptional() @IsInt() @Min(1) @Max(365) durationDays?: number;
}
