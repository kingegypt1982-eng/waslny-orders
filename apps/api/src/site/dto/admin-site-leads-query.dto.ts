import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { SiteLeadStatus, SiteLeadType } from '@prisma/client';

export class AdminSiteLeadsQueryDto {
  @IsOptional()
  @IsEnum(SiteLeadType)
  type?: SiteLeadType;

  @IsOptional()
  @IsEnum(SiteLeadStatus)
  status?: SiteLeadStatus;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  skip?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  take?: number;
}
