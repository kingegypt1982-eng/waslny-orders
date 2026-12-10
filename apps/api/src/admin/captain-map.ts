import { OrderStatus } from '@prisma/client';

/**
 * A captain is considered stale when the last location heartbeat is older than
 * this. Keep it named (never inline the number) so the admin UI copy and the
 * API stay in agreement.
 */
export const CAPTAIN_MAP_STALE_AFTER_MS = 5 * 60_000;

/** Hard cap on rows returned by GET /admin/captains/map. */
export const CAPTAIN_MAP_MAX_RESULTS = 500;

/** The map is polled by the admin dashboard; a few seconds of cache is enough. */
export const CAPTAIN_MAP_CACHE_TTL_MS = 4_000;
export const CAPTAIN_MAP_CACHE_MAX_ENTRIES = 100;

/** An order in any of these states means the captain is on an active trip. */
export const CAPTAIN_MAP_ACTIVE_ORDER_STATUSES = [
  OrderStatus.ACCEPTED,
  OrderStatus.ARRIVED_AT_PICKUP,
  OrderStatus.PICKED_UP,
  OrderStatus.ON_THE_WAY,
] as const;

export const CAPTAIN_MAP_STATUSES = ['ACTIVE', 'BUSY', 'INACTIVE'] as const;
export type CaptainMapStatus = (typeof CAPTAIN_MAP_STATUSES)[number];
export type CaptainMapInactiveReason = 'OFFLINE' | 'STALE';

/** Shape selected from CaptainProfile (plus the minimum User fields). */
export interface CaptainMapProfile {
  userId: string;
  vehicleType: string | null;
  rating: number;
  isOnline: boolean;
  lastLat: number | null;
  lastLng: number | null;
  lastSeenAt: Date | null;
  user: {
    id: string;
    name: string;
    captainOrders: { id: string }[];
  };
}

export interface CaptainMapCaptain {
  id: string;
  name: string;
  vehicleType: string | null;
  rating: number;
  status: CaptainMapStatus;
  lat: number;
  lng: number;
  lastSeenAt: Date | null;
  activeOrderId: string | null;
  inactiveReason: CaptainMapInactiveReason | null;
}

export interface CaptainMapSummary {
  active: number;
  busy: number;
  inactive: number;
  noLocation: number;
  total: number;
}

export interface CaptainMapResult {
  summary: CaptainMapSummary;
  captains: CaptainMapCaptain[];
}

export interface CaptainMapFilters {
  statuses?: CaptainMapStatus[];
  q?: string;
  take?: number;
}

const STATUS_RANK: Record<CaptainMapStatus, number> = { BUSY: 0, ACTIVE: 1, INACTIVE: 2 };

/**
 * Returns the coordinates only when they are usable on a map:
 * finite numbers inside the valid ranges and not the NULL-island (0, 0)
 * placeholder some devices report before their first GPS fix.
 */
export function validMapCoordinates(
  lat: number | null | undefined,
  lng: number | null | undefined,
): { lat: number; lng: number } | null {
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return { lat, lng };
}

/**
 * Pure classifier shared by the endpoint and its tests.
 *
 * Rules:
 * - No valid coordinates  -> summary.noLocation only (never in the list).
 * - Active order          -> BUSY (takes priority over ACTIVE and INACTIVE).
 * - Offline               -> INACTIVE / OFFLINE.
 * - Heartbeat older than  -> INACTIVE / STALE, still with the last known point.
 *   the stale threshold
 * - Otherwise             -> ACTIVE.
 *
 * The summary always describes the whole eligible fleet; `status`, `q` and
 * `take` only shape `captains[]`.
 */
export function buildCaptainMap(
  profiles: CaptainMapProfile[],
  now: Date,
  filters: CaptainMapFilters = {},
): CaptainMapResult {
  const summary: CaptainMapSummary = { active: 0, busy: 0, inactive: 0, noLocation: 0, total: 0 };
  const rows: CaptainMapCaptain[] = [];
  const staleBefore = now.getTime() - CAPTAIN_MAP_STALE_AFTER_MS;
  const statuses = filters.statuses?.length ? new Set(filters.statuses) : null;
  const query = filters.q?.trim().toLowerCase() ?? '';
  const take = Math.min(
    Math.max(1, Math.trunc(filters.take ?? CAPTAIN_MAP_MAX_RESULTS)),
    CAPTAIN_MAP_MAX_RESULTS,
  );

  for (const profile of profiles) {
    summary.total += 1;
    const coordinates = validMapCoordinates(profile.lastLat, profile.lastLng);
    if (!coordinates) {
      summary.noLocation += 1;
      continue;
    }

    const activeOrderId = profile.user.captainOrders[0]?.id ?? null;
    let status: CaptainMapStatus;
    let inactiveReason: CaptainMapInactiveReason | null = null;
    if (activeOrderId) {
      status = 'BUSY';
      summary.busy += 1;
    } else if (!profile.isOnline) {
      status = 'INACTIVE';
      inactiveReason = 'OFFLINE';
      summary.inactive += 1;
    } else if (
      !profile.lastSeenAt ||
      !Number.isFinite(profile.lastSeenAt.getTime()) ||
      profile.lastSeenAt.getTime() < staleBefore
    ) {
      status = 'INACTIVE';
      inactiveReason = 'STALE';
      summary.inactive += 1;
    } else {
      status = 'ACTIVE';
      summary.active += 1;
    }

    const name = profile.user.name;
    if (statuses && !statuses.has(status)) continue;
    if (query && !name.toLowerCase().includes(query)) continue;

    rows.push({
      id: profile.userId,
      name,
      vehicleType: profile.vehicleType,
      rating: profile.rating,
      status,
      lat: coordinates.lat,
      lng: coordinates.lng,
      lastSeenAt: profile.lastSeenAt,
      activeOrderId,
      inactiveReason,
    });
  }

  rows.sort((a, b) => {
    const byStatus = STATUS_RANK[a.status] - STATUS_RANK[b.status];
    if (byStatus !== 0) return byStatus;
    const byName = a.name.localeCompare(b.name);
    return byName !== 0 ? byName : a.id.localeCompare(b.id);
  });

  return { summary, captains: rows.slice(0, take) };
}
