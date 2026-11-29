export interface RoutePoint {
  lat: number;
  lng: number;
}

export type RoutingProviderId = 'ors' | 'fallback';

export type FallbackReason =
  | 'NO_KEY'
  | 'PROVIDER_DISABLED'
  | 'ORS_AUTH'
  | 'ORS_RATE_LIMIT'
  | 'ORS_TIMEOUT'
  | 'ORS_NO_ROUTE'
  | 'ORS_ERROR';

export interface RoutePreview {
  distanceMeters: number;
  durationSeconds: number;
  points: RoutePoint[];
  approximate: boolean;
  /** Which provider actually produced this preview (never a secret). */
  provider: RoutingProviderId;
  /** Present only when the straight-line fallback was used. */
  fallbackReason?: FallbackReason;
}

export interface PlaceResult {
  id: string;
  label: string;
  lat: number;
  lng: number;
}

export interface PlaceSearchResult {
  items: PlaceResult[];
  degraded: boolean;
}

export interface RoutingStatus {
  provider: RoutingProviderId;
  keyConfigured: boolean;
  dailyCalls: number;
  lastFailureReason: FallbackReason | null;
}

export class RoutingFailure extends Error {}

/** Swappable provider boundary. Add a new implementation without touching the
 * controller, DTOs or the Flutter client. */
export abstract class RoutingProvider {
  abstract preview(
    pickup: RoutePoint,
    dropoff: RoutePoint,
    waypoints: RoutePoint[],
  ): Promise<RoutePreview>;

  abstract search(text: string, near?: RoutePoint): Promise<PlaceSearchResult>;

  abstract reverse(point: RoutePoint): Promise<PlaceResult | null>;
}
