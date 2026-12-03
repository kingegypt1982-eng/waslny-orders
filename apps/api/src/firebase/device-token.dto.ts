import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/**
 * Shared by every route that registers a device for pushes:
 * `POST /notifications/device-token` and the legacy captain alias
 * `POST /captains/me/fcm-token`. Validation lives here so both routes accept
 * exactly the same payload, and both write through FcmService.
 */
export class DeviceTokenDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  token: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  platform?: string;
}

export class ClearDeviceTokenDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  token?: string;
}

/**
 * Diagnostic lookup used by the profile screen: reports whether the token
 * currently held by this device is registered for the signed-in account.
 */
export class DeviceTokenStatusDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  token: string;
}
