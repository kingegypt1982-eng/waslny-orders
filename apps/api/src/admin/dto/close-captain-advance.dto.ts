import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class CloseCaptainAdvanceDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  note: string;
}
