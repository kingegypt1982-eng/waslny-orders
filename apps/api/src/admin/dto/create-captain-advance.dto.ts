import { CaptainAdvanceKind } from '@prisma/client';
import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class CreateCaptainAdvanceDto {
  @IsEnum(CaptainAdvanceKind)
  kind: CaptainAdvanceKind;

  @IsNumber()
  @Min(0.01)
  amount: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  idempotencyKey: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  currency?: string;
}
