import { Prisma } from '@prisma/client';

export interface PromoGrantSnapshot {
  id: string;
  promoEndsAt: Date;
  promoCommissionPercent: Prisma.Decimal | number | string;
}

/** A grant still gives the promo rate while the current time is not past it. */
export function isPromoActive(
  grant: Pick<PromoGrantSnapshot, 'promoEndsAt'> | null | undefined,
  now: Date,
): boolean {
  return Boolean(grant) && grant!.promoEndsAt.getTime() >= now.getTime();
}

/**
 * The single place where the promo rate is chosen. Used by the available feed,
 * accept, and admin reassignment so all three agree.
 */
export function effectiveCommissionPercent(
  basePercent: number,
  grant: PromoGrantSnapshot | null | undefined,
  now: Date,
): number {
  if (!isPromoActive(grant, now)) return basePercent;
  return Number(grant!.promoCommissionPercent);
}

/** Same rounding as the order quote (two decimal places). */
export function commissionForPrice(price: number, percent: number): number {
  return Number(((price * percent) / 100).toFixed(2));
}
