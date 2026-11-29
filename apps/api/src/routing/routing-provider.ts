export interface RoutePoint {
  lat: number;
  lng: number;
}

export interface RoutePreview {
  distanceMeters: number;
  durationSeconds: number;
  points: RoutePoint[];
  approximate: boolean;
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
