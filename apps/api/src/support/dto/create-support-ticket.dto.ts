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

export class CreateSupportTicketDto {
  @IsEnum(SupportTicketCategory)
  category: SupportTicketCategory;

  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  subject: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  body: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(40)
  orderId?: string;
}
