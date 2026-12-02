import { Prisma } from '@prisma/client';

/**
 * Absolute safety net for advance limits only. The real limits always come
 * from PricingSettings (`manualCreditMaxAmount` per operation,
 * `advanceMaxOpenTotal` outstanding debt) — this ceiling just guards against
 * a misconfigured runaway value and is intentionally far above the defaults
 * (200 / 400 EGP).
 */
export const ADVANCE_AMOUNT_CEILING = new Prisma.Decimal(5000);

export interface AdvancePricing {
  manualCreditMaxAmount: Prisma.Decimal | number | string;
  advanceMaxOpenTotal: Prisma.Decimal | number | string;
}

const capAtCeiling = (value: Prisma.Decimal | number | string): Prisma.Decimal => {
  const configured = new Prisma.Decimal(value);
  return configured.gt(ADVANCE_AMOUNT_CEILING) ? ADVANCE_AMOUNT_CEILING : configured;
};

/** Max amount for a single advance operation (any kind). */
export function perAdvanceMax(pricing: AdvancePricing): Prisma.Decimal {
  return capAtCeiling(pricing.manualCreditMaxAmount);
}

/** Max total outstanding OPEN advance debt for one captain. */
export function maxOpenTotal(pricing: AdvancePricing): Prisma.Decimal {
  return capAtCeiling(pricing.advanceMaxOpenTotal);
}
