import { Injectable } from '@nestjs/common';
import {
  PlaceResult,
  PlaceSearchResult,
  RoutePoint,
  RoutePreview,
  RoutingFailure,
  RoutingProvider,
} from './routing-provider';

const ORS_BASE = 'https://api.openrouteservice.org';
const TIMEOUT_MS = 8_000;
const MAX_POINTS = 60;

@Injectable()
export class OrsRoutingProvider extends RoutingProvider {
  /** Shared daily counter so the free quota is never silently exceeded. */
  static dailyCalls = 0;
  private static warned = false;

  private get apiKey(): string {
    return process.env.ORS_API_KEY?.trim() ?? '';
  }

  get configured(): boolean {
    return this.apiKey.length > 0;
  }

  private countCall() {
    OrsRoutingProvider.dailyCalls += 1;
    if (!OrsRoutingProvider.warned && OrsRoutingProvider.dailyCalls >= 1500) {
      OrsRoutingProvider.warned = true;
      // No key, no URL and no provider response body are logged.
      console.warn('[Routing] ORS daily request budget is nearly exhausted');
    }
  }

  private async request(path: string, init?: RequestInit): Promise<Response> {
    if (!this.configured) throw new RoutingFailure('ROUTING_NOT_CONFIGURED');
    this.countCall();
    let response: Response;
    try {
      response = await fetch(`${ORS_BASE}${path}`, {
        ...init,
        headers: {
          Authorization: this.apiKey,
          'Content-Type': 'application/json',
          ...init?.headers,
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new RoutingFailure('ROUTING_UNAVAILABLE');
    }
    if (!response.ok) {
      // Never forward ORS bodies/details to the client.
      if (response.status === 429) throw new RoutingFailure('ROUTING_RATE_LIMITED');
      if (response.status === 401 || response.status === 403) {
        throw new RoutingFailure('ROUTING_NOT_CONFIGURED');
      }
      throw new RoutingFailure('ROUTING_UNAVAILABLE');
    }
    return response;
  }

  private simplify(coordinates: number[][]): RoutePoint[] {
    const step = Math.max(1, Math.ceil(coordinates.length / MAX_POINTS));
    const points: RoutePoint[] = [];
    for (let i = 0; i < coordinates.length; i += step) {
      // ORS GeoJSON uses [longitude, latitude].
      points.push({ lng: coordinates[i][0], lat: coordinates[i][1] });
    }
    const last = coordinates[coordinates.length - 1];
    if (last && points[points.length - 1]?.lng !== last[0]) {
      points.push({ lng: last[0], lat: last[1] });
    }
    return points;
  }

  async preview(
    pickup: RoutePoint,
    dropoff: RoutePoint,
    waypoints: RoutePoint[],
  ): Promise<RoutePreview> {
    const coordinates: number[][] = [
      [pickup.lng, pickup.lat],
      ...waypoints.map((p) => [p.lng, p.lat]),
      [dropoff.lng, dropoff.lat],
    ];
    const response = await this.request('/v2/directions/driving-car/geojson', {
      method: 'POST',
      body: JSON.stringify({ coordinates }),
    });
    const data = (await response.json()) as any;
    const feature = data?.features?.[0];
    if (!feature?.geometry?.coordinates || !feature?.properties?.summary) {
      throw new RoutingFailure('ROUTING_UNAVAILABLE');
    }
    return {
      distanceMeters: Number(feature.properties.summary.distance),
      durationSeconds: Number(feature.properties.summary.duration),
      points: this.simplify(feature.geometry.coordinates as number[][]),
      approximate: false,
    };
  }

  private place(feature: any): PlaceResult | null {
    const coordinates = feature?.geometry?.coordinates;
    if (!Array.isArray(coordinates) || coordinates.length < 2) return null;
    return {
      id: String(feature.id ?? `${coordinates[0]},${coordinates[1]}`),
      label: String(
        feature.properties?.label ?? feature.properties?.name ?? 'موقع',
      ),
      lng: Number(coordinates[0]),
      lat: Number(coordinates[1]),
    };
  }

  async search(text: string, near?: RoutePoint): Promise<PlaceSearchResult> {
    const params = new URLSearchParams({
      text,
      'boundary.country': 'EGY',
      size: '5',
    });
    if (near) {
      params.set('focus.point.lat', String(near.lat));
      params.set('focus.point.lon', String(near.lng));
    }
    const response = await this.request(`/geocode/search?${params.toString()}`);
    const data = (await response.json()) as any;
    const items = (data?.features ?? [])
      .map((feature: any) => this.place(feature))
      .filter((item: PlaceResult | null): item is PlaceResult => item !== null);
    return { items, degraded: false };
  }

  async reverse(point: RoutePoint): Promise<PlaceResult | null> {
    const params = new URLSearchParams({
      'point.lat': String(point.lat),
      'point.lon': String(point.lng),
      size: '1',
    });
    const response = await this.request(`/geocode/reverse?${params.toString()}`);
    const data = (await response.json()) as any;
    return this.place(data?.features?.[0]);
  }
}
