import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CaptainProfileUpdateDto } from './captain-profile.dto';
import {
  canonicalMake,
  canonicalModel,
  normalizeVehicleMake,
  normalizeVehicleModel,
  sanitizeVehicleText,
  VEHICLE_BRANDS,
  VEHICLE_MAKE_MAX_LENGTH,
  VEHICLE_MODEL_MAX_LENGTH,
} from './vehicle-catalog';

describe('motorcycle catalog helpers', () => {
  it('contains the agreed brand list and only a small set of known models', () => {
    expect(VEHICLE_BRANDS.map((brand) => brand.value)).toEqual([
      'Sanya', 'Zongshen', 'Loncin', 'Lifan', 'Haojue', 'Qingqi', 'Jincheng',
      'Dayang', 'CFMoto', 'Benelli', 'Keeway', 'Zontes', 'Voge', 'Honda',
      'Yamaha', 'Suzuki', 'Bajaj', 'TVS', 'Hero', 'Kymco', 'SYM', 'Vespa', 'Piaggio',
    ]);
    expect(canonicalModel('Honda', 'cg125')).toBe('CG125');
    expect(canonicalModel('Sanya', 'anything')).toBeNull();
  });

  it('canonicalizes known values and sanitizes legacy free text', () => {
    expect(normalizeVehicleMake(' honda ')).toBe('Honda');
    expect(normalizeVehicleMake('هوندا  ')).toBe('هوندا');
    expect(normalizeVehicleMake('  some   brand  ')).toBe('some brand');
    expect(normalizeVehicleModel('Honda', ' cb  1100 ')).toBe('cb 1100');
    expect(normalizeVehicleModel('Suzuki', 'gs125')).toBe('GS125');
    expect(sanitizeVehicleText('bad\u0001text', 60)).toBeNull();
    expect(sanitizeVehicleText('x'.repeat(VEHICLE_MAKE_MAX_LENGTH + 1), VEHICLE_MAKE_MAX_LENGTH)).toBeNull();
  });
});

describe('CaptainProfileUpdateDto vehicle validation', () => {
  const errorsFor = async (data: Record<string, unknown>) =>
    validate(plainToInstance(CaptainProfileUpdateDto, data));

  it('accepts listed values and sanitized free text', async () => {
    expect(await errorsFor({ vehicleMake: 'Honda', vehicleModel: 'CG125' })).toHaveLength(0);
    expect(await errorsFor({ vehicleMake: 'هوندا', vehicleModel: 'CB 1100' })).toHaveLength(0);
  });

  it('rejects overlong text, control characters and empty values', async () => {
    const tooLong = await errorsFor({ vehicleMake: 'x'.repeat(VEHICLE_MAKE_MAX_LENGTH + 1) });
    expect(tooLong.some((error) => error.property === 'vehicleMake')).toBe(true);

    const control = await errorsFor({ vehicleMake: 'bad\u0001make' });
    expect(control.some((error) => error.property === 'vehicleMake')).toBe(true);

    const empty = await errorsFor({ vehicleMake: '   ' });
    expect(empty.some((error) => error.property === 'vehicleMake')).toBe(true);

    const longModel = await errorsFor({ vehicleMake: 'Honda', vehicleModel: 'y'.repeat(VEHICLE_MODEL_MAX_LENGTH + 1) });
    expect(longModel.some((error) => error.property === 'vehicleModel')).toBe(true);
  });
});
