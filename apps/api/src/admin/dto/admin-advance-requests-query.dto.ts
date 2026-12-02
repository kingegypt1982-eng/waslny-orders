import { AdvanceRequestStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class AdminAdvanceRequestsQueryDto {
  @IsOptional() @IsString() captainId?: string;
  @IsOptional() @IsEnum(AdvanceRequestStatus) status?: AdvanceRequestStatus;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) take?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) skip?: number;
}
