import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { OrderStatus } from '@prisma/client';

/**
 * Cursor pagination for `GET /orders`.
 *
 * The endpoint is backwards compatible: without `limit` and `cursor` it still
 * returns a plain array (capped at 100, as before). Supplying either one asks
 * for the paginated envelope `{ items, nextCursor }`.
 */
export class ListOrdersQueryDto {
  @IsOptional() @IsEnum(OrderStatus) status?: OrderStatus;

  /** Page size for cursor pagination; ignored when no cursor/limit is used. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50)
  limit?: number;

  /** Id of the last order of the previous page. */
  @IsOptional() @IsString() @MaxLength(64) cursor?: string;
}
