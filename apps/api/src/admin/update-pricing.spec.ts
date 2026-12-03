import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdatePricingDto } from './dto/update-pricing.dto';

function validDto(patch: Partial<UpdatePricingDto> = {}) {
  return Object.assign(new UpdatePricingDto(), {
    basePrice: 30,
    pricePerKm: 8,
    commissionPercent: 10,
    minimumWalletBalance: 0,
    ...patch,
  });
}

describe('UpdatePricingDto fee ranges', () => {
  it('accepts fee settings inside their ranges', async () => {
    expect(await validate(validDto({ paymentFeePercent: 2.5, paymentFeeFixed: 1 }))).toHaveLength(0);
    expect(await validate(validDto({ paymentFeePercent: 0, paymentFeeFixed: 0 }))).toHaveLength(0);
    expect(await validate(validDto({ paymentFeePercent: 20 }))).toHaveLength(0);
    expect(await validate(validDto({}))).toHaveLength(0);
    expect(await validate(validDto({ manualCreditMaxAmount: 0, advanceMaxOpenTotal: 0, commissionRefundDelayHours: 0, captainReleaseRefundDelayed: true }))).toHaveLength(0);
  });

  it('rejects fee settings outside their ranges', async () => {
    expect((await validate(validDto({ paymentFeePercent: 25 }))).length).toBeGreaterThan(0);
    expect((await validate(validDto({ paymentFeePercent: -1 }))).length).toBeGreaterThan(0);
    expect((await validate(validDto({ paymentFeeFixed: -5 }))).length).toBeGreaterThan(0);
  });
});

describe('UpdatePricingDto advance eligibility settings', () => {
  it('accepts a whole trip count and the top-up flag', async () => {
    expect(await validate(validDto({ advanceMinCompletedTrips: 35, advanceRequiresTopUp: true }))).toHaveLength(0);
    expect(await validate(validDto({ advanceMinCompletedTrips: 0, advanceRequiresTopUp: false }))).toHaveLength(0);
  });

  it('rejects a fractional or negative trip count', async () => {
    expect((await validate(validDto({ advanceMinCompletedTrips: 1.5 }))).length).toBeGreaterThan(0);
    expect((await validate(validDto({ advanceMinCompletedTrips: -1 }))).length).toBeGreaterThan(0);
  });
});

describe('UpdatePricingDto through the global ValidationPipe', () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  const body = { type: 'body' as const, metatype: UpdatePricingDto };
  const validBody = { basePrice: 30, pricePerKm: 8, commissionPercent: 10, minimumWalletBalance: 0 };

  it('accepts numeric strings, including Prisma Decimals and Arabic digits', async () => {
    const result = await pipe.transform({
      ...validBody,
      basePrice: '30.00',
      pricePerKm: '٨٫٥٠',
      commissionPercent: '10',
      minimumWalletBalance: '0.00',
      paymentFeePercent: '٢٫٥',
    }, body);
    expect(result).toMatchObject({
      basePrice: 30, pricePerKm: 8.5, commissionPercent: 10, minimumWalletBalance: 0, paymentFeePercent: 2.5,
    });
    expect(await validate(plainToInstance(UpdatePricingDto, {
      ...validBody, basePrice: '30.00', pricePerKm: '٨٫٥٠',
    }))).toHaveLength(0);
  });

  it('rejects non-numeric text but keeps Min/Max limits', async () => {
    await expect(pipe.transform({ ...validBody, basePrice: 'abc' }, body)).rejects.toBeInstanceOf(BadRequestException);
    await expect(pipe.transform({ ...validBody, commissionPercent: '101' }, body)).rejects.toBeInstanceOf(BadRequestException);
    await expect(pipe.transform({ ...validBody, basePrice: '' }, body)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('still rejects unknown properties under forbidNonWhitelisted', async () => {
    await expect(pipe.transform({ ...validBody, id: 'default', updatedAt: '2026-01-01' }, body))
      .rejects.toBeInstanceOf(BadRequestException);
  });
});
