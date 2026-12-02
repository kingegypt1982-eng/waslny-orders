export interface CaptainTier {
  key: 'BASIC' | 'SILVER' | 'GOLD' | 'PLATINUM';
  nameAr: string;
  minTrips: number;
}

/**
 * Lifetime completed-trip tiers for the captain achievements screen.
 * Order matters: each entry starts a new tier at `minTrips`.
 */
export const CAPTAIN_TIERS: CaptainTier[] = [
  { key: 'BASIC', nameAr: 'أساسي', minTrips: 0 },
  { key: 'SILVER', nameAr: 'فضي', minTrips: 50 },
  { key: 'GOLD', nameAr: 'ذهبي', minTrips: 150 },
  { key: 'PLATINUM', nameAr: 'بلاتيني', minTrips: 300 },
];

export interface TierProgress {
  tier: CaptainTier;
  nextTier: CaptainTier | null;
  tripsToNextTier: number | null;
  progressPercent: number;
}

export function tierProgress(totalTrips: number): TierProgress {
  const trips = Math.max(0, Math.floor(totalTrips));
  let index = 0;
  for (let i = 0; i < CAPTAIN_TIERS.length; i += 1) {
    if (trips >= CAPTAIN_TIERS[i].minTrips) index = i;
  }

  const tier = CAPTAIN_TIERS[index];
  const nextTier = CAPTAIN_TIERS[index + 1] ?? null;
  if (!nextTier) {
    return { tier, nextTier: null, tripsToNextTier: null, progressPercent: 100 };
  }

  const span = nextTier.minTrips - tier.minTrips;
  const completedInTier = trips - tier.minTrips;
  return {
    tier,
    nextTier,
    tripsToNextTier: nextTier.minTrips - trips,
    progressPercent: span > 0 ? Math.round((completedInTier / span) * 100) : 100,
  };
}

/**
 * Calendar starts in the API server's local timezone, matching the admin
 * dashboard's existing "today" handling. Returned dates are inclusive.
 */
export function periodStarts(now: Date): { day: Date; week: Date; month: Date } {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const mondayOffset = (day.getDay() + 6) % 7; // Monday = 0
  const week = new Date(day);
  week.setDate(day.getDate() - mondayOffset);
  const month = new Date(now.getFullYear(), now.getMonth(), 1);
  return { day, week, month };
}

/** Captain net earnings from an order's delivery price minus company commission. */
export function netEarnings(price: unknown, commission: unknown): number {
  const net = Number(price ?? 0) - Number(commission ?? 0);
  return Number.isFinite(net) ? Math.round(net * 100) / 100 : 0;
}
