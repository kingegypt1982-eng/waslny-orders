import { Transform, Type } from 'class-transformer';
import { IsArray, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import {
  CAPTAIN_MAP_MAX_RESULTS,
  CAPTAIN_MAP_STATUSES,
  CaptainMapStatus,
} from '../captain-map';

function toStatusList(value: unknown): unknown {
  if (value === undefined || value === null) return value;
  const raw = Array.isArray(value) ? value : [value];
  return raw
    .flatMap((entry) => String(entry).split(','))
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export class AdminCaptainsMapQueryDto {
  @IsOptional()
  @Transform(({ value }) => toStatusList(value))
  @IsArray()
  @IsIn(CAPTAIN_MAP_STATUSES as unknown as string[], { each: true })
  status?: CaptainMapStatus[];

  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(CAPTAIN_MAP_MAX_RESULTS)
  take?: number;
}
