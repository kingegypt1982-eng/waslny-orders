import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

const trimmedOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value ?? null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

export class UpdateSiteSettingsDto {
  @IsOptional()
  @Transform(trimmedOrNull)
  @IsString({ message: 'رابط فيسبوك غير صالح.' })
  @MaxLength(500, { message: 'رابط فيسبوك طويل جدًا.' })
  facebookUrl?: string | null;

  @IsOptional()
  @Transform(trimmedOrNull)
  @IsString({ message: 'رابط إنستجرام غير صالح.' })
  @MaxLength(500, { message: 'رابط إنستجرام طويل جدًا.' })
  instagramUrl?: string | null;

  @IsOptional()
  @Transform(trimmedOrNull)
  @IsString({ message: 'رابط تيك توك غير صالح.' })
  @MaxLength(500, { message: 'رابط تيك توك طويل جدًا.' })
  tiktokUrl?: string | null;

  @IsOptional()
  @Transform(trimmedOrNull)
  @IsString({ message: 'رقم واتساب غير صالح.' })
  @MaxLength(30, { message: 'رقم واتساب طويل جدًا.' })
  whatsappNumber?: string | null;

  @IsOptional()
  @Transform(trimmedOrNull)
  @IsEmail({}, { message: 'البريد الإلكتروني غير صالح.' })
  @MaxLength(120, { message: 'البريد الإلكتروني طويل جدًا.' })
  supportEmail?: string | null;
}
