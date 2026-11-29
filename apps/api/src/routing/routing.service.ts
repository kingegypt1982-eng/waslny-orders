import { Injectable, Logger } from '@nestjs/common';
import { OrsRoutingProvider } from './ors-routing.provider';
import { StraightLineRoutingProvider } from './straight-line-routing.provider';
import {
  PlaceResult,
  PlaceSearchResult,
  RoutePoint,
  RoutePreview,
  RoutingFailure,
  RoutingProvider,
} from './routing-provider';

const CACHE_TTL_MS = 15 * 60 * 1000;
const CACHE_MAX = 500;

interface CacheEntry<T> {
  expires: number;
  value: T;
}

@Injectable()
export class RoutingService {
  private readonly logger = new Logger(RoutingService.name);
  private readonly cache = new Map<string, CacheEntry<unknown>>();

  constructor(
    private readonly ors: OrsRoutingProvider,
    private readonly straight: StraightLineRoutingProvider,
  ) {}

  private get primary(): RoutingProvider {
    const selected = process.env.ROUTING_PROVIDER?.trim().toLowerCase() ?? 'ors';
    return selected === 'ors' && this.ors.configured ? this.ors : this.straight;
  }

  private cacheKey(prefix: string, ...parts: Array<string | number>): string {
    return `${prefix}:${parts.join(':')}`;
  }

  private read<T>(key: string): T | undefined {
    const entry = this.cache.get(key) as CacheEntry<T> | undefined;
    if (!entry) return undefined;
    if (entry.expires < Date.now()) {
      this.cache.delete(key);
      return undefined;
    }
    return entry.value;
  }

  private write<T>(key: string, value: T): T {
    if (this.cache.size >= CACHE_MAX) {
      const oldest = this.cache.keys().next().value;
      if (oldest) this.cache.delete(oldest);
    }
    this.cache.set(key, { expires: Date.now() + CACHE_TTL_MS, value });
    return value;
  }

  private rounded(point: RoutePoint) {
    return `${point.lat.toFixed(4)},${point.lng.toFixed(4)}`;
  }

  /** Returns a degraded straight-line preview when the provider is unavailable. */
  async preview(
    pickup: RoutePoint,
    dropoff: RoutePoint,
    waypoints: RoutePoint[],
  ): Promise<RoutePreview> {
    const key = this.cacheKey(
      'route',
      this.rounded(pickup),
      this.rounded(dropoff),
      ...waypoints.map((point) => this.rounded(point)),
    );
    const cached = this.read<RoutePreview>(key);
    if (cached) return cached;
    try {
      return this.write(key, await this.primary.preview(pickup, dropoff, waypoints));
    } catch (error) {
      // Log the code only, never a provider key or response body.
      const code = error instanceof RoutingFailure ? error.message : 'ROUTING_ERROR';
      this.logger.warn(`Route provider unavailable (${code}); using straight line`);
      return this.write(
        key,
        await this.straight.preview(pickup, dropoff, waypoints),
      );
    }
  }

  async search(text: string, near?: RoutePoint): Promise<PlaceSearchResult> {
    const key = this.cacheKey(
      'search',
      text.trim().toLowerCase(),
      near ? this.rounded(near) : '',
    );
    const cached = this.read<PlaceSearchResult>(key);
    if (cached) return cached;
    try {
      return this.write(key, await this.primary.search(text, near));
    } catch (error) {
      const code = error instanceof RoutingFailure ? error.message : 'ROUTING_ERROR';
      this.logger.warn(`Geocoder unavailable (${code}); returning no suggestions`);
      const fallback = await this.straight.search(text, near);
      return this.write(key, fallback);
    }
  }

  async reverse(point: RoutePoint): Promise<PlaceResult | null> {
    const key = this.cacheKey('reverse', this.rounded(point));
    const cached = this.read<PlaceResult | null>(key);
    if (cached !== undefined) return cached;
    try {
      return this.write(key, await this.primary.reverse(point));
    } catch (error) {
      const code = error instanceof RoutingFailure ? error.message : 'ROUTING_ERROR';
      this.logger.warn(`Reverse geocoder unavailable (${code}); using coordinates`);
      return this.write(key, await this.straight.reverse(point));
    }
  }
}
