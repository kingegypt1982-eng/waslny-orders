import { CaptainAdvanceStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class AdminAdvancesQueryDto {
  @IsOptional() @IsString() captainId?: string;
  @IsOptional() @IsEnum(CaptainAdvanceStatus) status?: CaptainAdvanceStatus;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) take?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) skip?: number;
}
