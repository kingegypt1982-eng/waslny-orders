import { IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { CommissionRefundStatus } from '@prisma/client';

export class AdminCommissionRefundsQueryDto {
  @IsOptional()
  @IsEnum(CommissionRefundStatus)
  status?: CommissionRefundStatus;

  @IsOptional()
  @IsString()
  captainId?: string;

  @IsOptional()
  @IsString()
  orderId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  skip?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  take?: number;
}