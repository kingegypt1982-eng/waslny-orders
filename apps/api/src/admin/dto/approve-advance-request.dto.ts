import { IsOptional, IsString, MaxLength } from 'class-validator';

export class ApproveAdvanceRequestDto {
  /** Optional note stored on the request (adminNote). */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
