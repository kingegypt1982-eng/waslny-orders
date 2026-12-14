import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsOptional,
  IsPhoneNumber,
  IsString,
  Length,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { AdminSectionGrantDto } from './admin-section-grant.dto';

export class CreateAdminDto {
  @IsString()
  @Length(2, 120)
  name: string;

  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsOptional()
  @IsPhoneNumber('EG')
  phone?: string;

  @IsString()
  @MinLength(12)
  @MaxLength(128)
  password: string;

  @IsArray()
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => AdminSectionGrantDto)
  sections: AdminSectionGrantDto[];
}
