import { Transform } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsEnum,
  IsOptional,
  IsPhoneNumber,
  IsString,
  Length,
  MaxLength,
  Matches,
} from 'class-validator';
import { SiteLeadType } from '@prisma/client';
import { normalizeEgyptianPhone } from '../phone.util';

const trimmed = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateSiteLeadDto {
  @IsEnum(SiteLeadType, {
    message: 'نوع الطلب غير صالح.',
  })
  type: SiteLeadType;

  @Transform(trimmed)
  @IsString({ message: 'الاسم مطلوب.' })
  @Length(2, 80, { message: 'يجب أن يكون الاسم بين 2 و80 حرفًا.' })
  @Matches(/\S/, { message: 'الاسم مطلوب.' })
  name: string;

  @Transform(({ value }) => normalizeEgyptianPhone(value))
  @IsPhoneNumber('EG', { message: 'رقم الهاتف المصري غير صالح.' })
  phone: string;

  @Transform(trimmed)
  @IsString({ message: 'المدينة مطلوبة.' })
  @Length(2, 60, { message: 'يجب أن تكون المدينة بين 2 و60 حرفًا.' })
  @Matches(/\S/, { message: 'المدينة مطلوبة.' })
  city: string;

  @IsOptional()
  @Transform(trimmed)
  @IsString({ message: 'نوع المركبة غير صالح.' })
  @MaxLength(40, { message: 'نوع المركبة طويل جدًا.' })
  vehicleType?: string;

  @IsOptional()
  @Transform(trimmed)
  @IsString({ message: 'الملاحظات غير صالحة.' })
  @MaxLength(500, { message: 'يجب ألا تتجاوز الملاحظات 500 حرف.' })
  notes?: string;

  @IsBoolean({ message: 'الموافقة مطلوبة.' })
  @Equals(true, { message: 'يجب الموافقة على سياسة الخصوصية.' })
  consent: boolean;

  /**
   * Hidden anti-spam field. Real visitors never fill it; when a bot does the
   * API answers with the normal success payload without storing anything.
   */
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(200)
  honeypot?: string;
}
