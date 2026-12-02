import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class RejectAdvanceRequestDto {
  /** Why the request is rejected — required, shown to the captain. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}
