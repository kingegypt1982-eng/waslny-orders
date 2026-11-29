import { Type } from 'class-transformer';
import { routingEnv } from '../env';
import {
  ArrayMaxSize,
  IsArray,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const bbox = routingEnv('ROUTING_BBOX', '20,24,34,38')
  .split(',')
  .map((value) => Number(value.trim()));
const [MIN_LAT, MIN_LNG, MAX_LAT, MAX_LNG] =
  bbox.length === 4 && bbox.every((value) => Number.isFinite(value))
    ? bbox
    : [20, 24, 34, 38];

export class PointDto {
  @IsNumber() @Min(MIN_LAT) @Max(MAX_LAT) lat: number;
  @IsNumber() @Min(MIN_LNG) @Max(MAX_LNG) lng: number;
}

export class RoutePreviewDto {
  @ValidateNested() @Type(() => PointDto) pickup: PointDto;
  @ValidateNested() @Type(() => PointDto) dropoff: PointDto;
  @IsOptional() @IsArray() @ArrayMaxSize(5)
  @ValidateNested({ each: true }) @Type(() => PointDto)
  waypoints?: PointDto[];
}

export class GeocodeSearchDto {
  @IsString() @MaxLength(120) q: string;
  @IsOptional() @IsNumber() @Min(MIN_LAT) @Max(MAX_LAT) lat?: number;
  @IsOptional() @IsNumber() @Min(MIN_LNG) @Max(MAX_LNG) lng?: number;
}

export class GeocodeReverseDto {
  @IsNumber() @Min(MIN_LAT) @Max(MAX_LAT) lat: number;
  @IsNumber() @Min(MIN_LNG) @Max(MAX_LNG) lng: number;
}
