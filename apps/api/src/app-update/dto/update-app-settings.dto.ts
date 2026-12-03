import { IsOptional, IsString, Matches } from 'class-validator';

const VERSION_PATTERN = /^\d+(\.\d+){0,3}([+-][0-9A-Za-z.-]+)?$/;

export class UpdateAppSettingsDto {
  @IsString()
  @Matches(VERSION_PATTERN, {
    message: 'latestVersion must look like 1.2.3',
  })
  latestVersion: string;

  @IsString()
  @Matches(VERSION_PATTERN, {
    message: 'minimumVersion must look like 1.2.3',
  })
  minimumVersion: string;

  @IsOptional()
  @IsString()
  downloadUrl?: string | null;

  @IsOptional()
  @IsString()
  releaseNotes?: string | null;
}
