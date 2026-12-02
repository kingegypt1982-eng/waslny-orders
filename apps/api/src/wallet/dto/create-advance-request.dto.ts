import { IsNumber, IsNotEmpty, IsString, Max, MaxLength, Min } from 'class-validator';

export class CreateAdvanceRequestDto {
  @IsNumber()
  @Min(0.01)
  @Max(1000000)
  amount: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}
