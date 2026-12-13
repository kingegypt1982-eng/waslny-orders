import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  Max,
  Min,
} from 'class-validator';

export class UpdateReferralSettingsDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsNumber() @Min(0) @Max(1000000) rewardAmount?: number;
  /** Number of qualified referrals that earn one reward batch. */
  @IsOptional() @IsInt() @Min(1) @Max(1000) referralsPerReward?: number;
  @IsOptional() @IsInt() @Min(1) @Max(100) qualifyingTrips?: number;
  /** Omit or send null for no cap. */
  @IsOptional() @IsInt() @Min(1) @Max(1000000) maxRewardsPerCaptain?: number | null;
}
