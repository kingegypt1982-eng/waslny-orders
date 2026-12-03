import { IsString, Matches } from 'class-validator';

/** Emergency short numbers are digits only; 2-15 keeps typos out. */
const EMERGENCY_NUMBER_PATTERN = /^[0-9]{2,15}$/;

export class UpdateEmergencyNumbersDto {
  @IsString()
  @Matches(EMERGENCY_NUMBER_PATTERN, {
    message: 'emergencyNumber1 must contain 2-15 digits',
  })
  emergencyNumber1: string;

  @IsString()
  @Matches(EMERGENCY_NUMBER_PATTERN, {
    message: 'emergencyNumber2 must contain 2-15 digits',
  })
  emergencyNumber2: string;
}
