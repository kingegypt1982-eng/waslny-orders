import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { SiteLeadStatus } from '@prisma/client';

const trimmedOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value ?? null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

export class UpdateSiteLeadDto {
  @IsOptional()
  @IsEnum(SiteLeadStatus)
  status?: SiteLeadStatus;

  @IsOptional()
  @Transform(trimmedOrNull)
  @IsString()
  @MaxLength(1000)
  adminNote?: string | null;
}
