import { Injectable, Logger } from '@nestjs/common';
import { routingEnv } from './env';
import {
  PlaceResult,
  PlaceSearchResult,
  RoutePoint,
  RoutePreview,
  RoutingFailure,
  RoutingProvider,
} from './routing-provider';

// The current ORS host is api.heigit.org/openrouteservice. The old
// api.openrouteservice.org host is not the endpoint used by this deployment.
const ORS_BASE = 'https://api.heigit.org/openrouteservice';
const DIRECTIONS_PATH = '/v2/directions/driving-car';
const TIMEOUT_MS = 8_000;
const MAX_POINTS = 60;
const WARN_INTERVAL_MS = 60_000;

/** ORS returns a Google-encoded polyline (precision 5) in the JSON response. */
function decodePolyline(encoded: string): RoutePoint[] {
  const points: RoutePoint[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      if (index >= encoded.length) throw new Error('truncated polyline');
      byte = encoded.charCodeAt(index++) - 63;
      if (byte < 0) throw new Error('invalid polyline');
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    shift = 0;
    result = 0;
    do {
      if (index >= encoded.length) throw new Error('truncated polyline');
      byte = encoded.charCodeAt(index++) - 63;
      if (byte < 0) throw new Error('invalid polyline');
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

@Injectable()
export class OrsRoutingProvider extends RoutingProvider {
  /** Public so tests and /admin/routing/status can read the daily counter. */
  static dailyCalls = 0;
  static readonly logger = new Logger(OrsRoutingProvider.name);
  private static day = new Date().toISOString().slice(0, 10);
  private static warned = false;
  private static lastWarnAt = new Map<string, number>();

  /** Test-only helper: keeps throttling deterministic across suites. */
  static resetDiagnostics() {
    OrsRoutingProvider.dailyCalls = 0;
    OrsRoutingProvider.day = new Date().toISOString().slice(0, 10);
    OrsRoutingProvider.warned = false;
    OrsRoutingProvider.lastWarnAt.clear();
  }

  private static resetDailyIfNeeded(): void {
    const today = new Date().toISOString().slice(0, 10);
    if (OrsRoutingProvider.day !== today) OrsRoutingProvider.resetDiagnostics();
  }

  static get dailyCount(): number {
    OrsRoutingProvider.resetDailyIfNeeded();
    return OrsRoutingProvider.dailyCalls;
  }

  private get apiKey(): string {
    return routingEnv('ORS_API_KEY');
  }

  get configured(): boolean {
    return this.apiKey.length > 0;
  }

  private countCall() {
    OrsRoutingProvider.resetDailyIfNeeded();
    OrsRoutingProvider.dailyCalls += 1;
    if (!OrsRoutingProvider.warned && OrsRoutingProvider.dailyCalls >= 1500) {
      OrsRoutingProvider.warned = true;
      // No key, no URL and no provider response body are logged.
      OrsRoutingProvider.logger.warn(
        '[Routing] ORS daily request budget is nearly exhausted',
      );
    }
  }

  /** At most one warn per error type per minute; no key or headers are logged. */
  private warnOnce(type: string, status: string, detail = ''): void {
    const now = Date.now();
    const last = OrsRoutingProvider.lastWarnAt.get(type) ?? 0;
    if (now - last < WARN_INTERVAL_MS) return;
    OrsRoutingProvider.lastWarnAt.set(type, now);
    let safe = detail.replace(/\s+/g, ' ').trim();
    const key = this.apiKey;
    if (key) safe = safe.split(key).join('[redacted]');
    safe = safe.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').slice(0, 120);
    OrsRoutingProvider.logger.warn(
      `[Routing] ORS ${type} status=${status}${safe ? ` detail=${safe}` : ''}`,
    );
  }

  private async shortMessage(response: Response): Promise<string> {
    try {
      const body = (await response.json()) as any;
      const raw = body?.error?.message ?? body?.message ?? body?.error;
      return typeof raw === 'string' ? raw : '';
    } catch {
      return '';
    }
  }

  private async request(path: string, init?: RequestInit): Promise<Response> {
    if (!this.configured) throw new RoutingFailure('NO_KEY');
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
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      if (name === 'TimeoutError' || name === 'AbortError') {
        this.warnOnce('ORS_TIMEOUT', 'TIMEOUT', 'request timed out');
        throw new RoutingFailure('ORS_TIMEOUT');
      }
      this.warnOnce('ORS_ERROR', 'NETWORK', name || 'request failed');
      throw new RoutingFailure('ORS_ERROR');
    }
    if (!response.ok) {
      const detail = await this.shortMessage(response);
      // Never forward ORS bodies/details to the client.
      if (response.status === 401 || response.status === 403) {
        this.warnOnce('ORS_AUTH', String(response.status), detail);
        throw new RoutingFailure('ORS_AUTH');
      }
      if (response.status === 429) {
        this.warnOnce('ORS_RATE_LIMIT', '429', detail);
        throw new RoutingFailure('ORS_RATE_LIMIT');
      }
      if (response.status === 404) {
        this.warnOnce('ORS_NO_ROUTE', '404', detail);
        throw new RoutingFailure('ORS_NO_ROUTE');
      }
      this.warnOnce('ORS_ERROR', String(response.status), detail);
      throw new RoutingFailure('ORS_ERROR');
    }
    return response;
  }

  private simplify(points: RoutePoint[]): RoutePoint[] {
    const step = Math.max(1, Math.ceil(points.length / MAX_POINTS));
    const result: RoutePoint[] = [];
    for (let i = 0; i < points.length; i += step) result.push(points[i]);
    const last = points[points.length - 1];
    const previous = result[result.length - 1];
    if (last && (!previous || previous.lat !== last.lat || previous.lng !== last.lng)) {
      result.push(last);
    }
    return result;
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
    // Exactly the payload proven to work: no extra fields ORS may reject.
    const response = await this.request(DIRECTIONS_PATH, {
      method: 'POST',
      body: JSON.stringify({ coordinates }),
    });
    let data: any;
    try {
      data = await response.json();
    } catch {
      this.warnOnce('ORS_ERROR', 'PARSE', 'invalid JSON response');
      throw new RoutingFailure('ORS_ERROR');
    }
    const route = data?.routes?.[0];
    if (!route) {
      this.warnOnce('ORS_NO_ROUTE', '200', 'no routes returned');
      throw new RoutingFailure('ORS_NO_ROUTE');
    }
    const summary = route.summary;
    const distance = Number(summary?.distance);
    const duration = Number(summary?.duration);
    if (!Number.isFinite(distance) || !Number.isFinite(duration)) {
      this.warnOnce('ORS_ERROR', 'PARSE', 'missing route summary');
      throw new RoutingFailure('ORS_ERROR');
    }
    let points: RoutePoint[];
    try {
      if (typeof route.geometry === 'string') {
        points = decodePolyline(route.geometry);
      } else if (Array.isArray(route.geometry?.coordinates)) {
        points = route.geometry.coordinates.map((pair: number[]) => ({
          lng: Number(pair[0]),
          lat: Number(pair[1]),
        }));
      } else {
        throw new Error('missing geometry');
      }
    } catch {
      this.warnOnce('ORS_ERROR', 'PARSE', 'invalid route geometry');
      throw new RoutingFailure('ORS_ERROR');
    }
    if (points.length < 2 || points.some((p) => !Number.isFinite(p.lat) || !Number.isFinite(p.lng))) {
      this.warnOnce('ORS_NO_ROUTE', '200', 'no usable route geometry');
      throw new RoutingFailure('ORS_NO_ROUTE');
    }
    return {
      distanceMeters: distance,
      durationSeconds: duration,
      points: this.simplify(points),
      approximate: false,
      provider: 'ors',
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
    let data: any;
    try {
      data = await response.json();
    } catch {
      this.warnOnce('ORS_ERROR', 'PARSE', 'invalid geocode response');
      throw new RoutingFailure('ORS_ERROR');
    }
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
    let data: any;
    try {
      data = await response.json();
    } catch {
      this.warnOnce('ORS_ERROR', 'PARSE', 'invalid reverse geocode response');
      throw new RoutingFailure('ORS_ERROR');
    }
    return this.place(data?.features?.[0]);
  }
}
