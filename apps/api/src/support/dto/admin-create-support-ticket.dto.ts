import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { SupportTicketCategory } from '@prisma/client';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Admin opens a support conversation on behalf of a client or captain. */
export class AdminCreateSupportTicketDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  userId: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(40)
  orderId?: string;

  /** Defaults to TRIP when orderId is present, otherwise OTHER. */
  @IsOptional()
  @IsEnum(SupportTicketCategory)
  category?: SupportTicketCategory;

  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  subject: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  message: string;
}
