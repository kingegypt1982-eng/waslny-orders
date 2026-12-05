/**
 * Orders domain constants shared by the service, the expiry scheduler, and
 * the local demo seed script.
 */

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
