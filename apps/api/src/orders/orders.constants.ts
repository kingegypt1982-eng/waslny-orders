/**
 * Orders domain constants shared by the service, the expiry scheduler, and
 * the local demo seed script.
 */

import { ShipmentCategory } from '@prisma/client';

/**
 * Categories where the captain buys the goods and pays out of pocket. The
 * pickup confirmation must carry the purchase invoice photo for these
 * categories; every other category may confirm pickup without a photo.
 *
 * This is the single server-side source of truth. Keep in sync with
 * `apps/mobile/lib/core/order_constants.dart`.
 */
export const INVOICE_REQUIRED_CATEGORIES: readonly ShipmentCategory[] = [
  ShipmentCategory.PURCHASES,
  ShipmentCategory.FOOD,
];

export function requiresInvoicePhoto(
  category: ShipmentCategory | string | null | undefined,
): boolean {
  return (
    !!category &&
    INVOICE_REQUIRED_CATEGORIES.some((value) => value === category)
  );
}

/**
 * Orders waiting for a captain expire after this window: the server cancels
 * them and tells the client, so a stale order never sits open forever.
 */
export const ORDER_SEARCH_EXPIRY_MINUTES = 15;

/**
 * A delivered order is auto-completed after this many minutes when the client
 * does not confirm. Overridable through ORDER_AUTO_COMPLETE_MINUTES; invalid or
 * non-positive values fall back to the default (never an immediate close).
 */
export const DEFAULT_ORDER_AUTO_COMPLETE_MINUTES = 120;

export function resolveOrderAutoCompleteMinutes(
  value = process.env.ORDER_AUTO_COMPLETE_MINUTES,
): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0
    ? Math.floor(parsed)
    : DEFAULT_ORDER_AUTO_COMPLETE_MINUTES;
}

/**
 * Fallbacks when PricingSettings has no radius band configured yet.
 * The product spec allows the captain to narrow the radius down to 500 m,
 * so the minimum is half a kilometre (the app's slider moves in 0.5 km steps).
 */
export const DEFAULT_MIN_RADIUS_KM = 0.5;
export const DEFAULT_MAX_RADIUS_KM = 15;

/**
 * Public API base used when building absolute media links. Accepts either the
 * origin or the full `/api/v1` base; the returned value always ends in
 * `/api/v1`. Empty means the API returns relative paths instead.
 */
export function resolvePublicApiUrl(value = process.env.PUBLIC_API_URL): string {
  const trimmed = (value ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return trimmed.endsWith('/api/v1') ? trimmed : `${trimmed}/api/v1`;
}
