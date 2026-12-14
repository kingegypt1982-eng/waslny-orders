import { AdminAccessLevel, AdminSection } from '@prisma/client';
import { IsEnum } from 'class-validator';

export class AdminSectionGrantDto {
  @IsEnum(AdminSection)
  section: AdminSection;

  @IsEnum(AdminAccessLevel)
  level: AdminAccessLevel;
}
