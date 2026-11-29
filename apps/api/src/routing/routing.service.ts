import { Injectable, Logger } from '@nestjs/common';
import { routingEnv } from './env';
import { OrsRoutingProvider } from './ors-routing.provider';
import { StraightLineRoutingProvider } from './straight-line-routing.provider';
import {
  FallbackReason,
  PlaceResult,
  PlaceSearchResult,
  RoutePoint,
  RoutePreview,
  RoutingFailure,
  RoutingProvider,
  RoutingStatus,
} from './routing-provider';

const CACHE_TTL_MS = 15 * 60 * 1000;
const CACHE_MAX = 500;
const FALLBACK_REASONS = new Set<FallbackReason>([
  'NO_KEY',
  'PROVIDER_DISABLED',
  'ORS_AUTH',
  'ORS_RATE_LIMIT',
  'ORS_TIMEOUT',
  'ORS_NO_ROUTE',
  'ORS_ERROR',
]);

interface CacheEntry<T> {
  expires: number;
  value: T;
}

@Injectable()
export class RoutingService {
  private readonly logger = new Logger(RoutingService.name);
  private readonly cache = new Map<string, CacheEntry<unknown>>();
  private lastFailureReason: FallbackReason | null = null;

  constructor(
    private readonly ors: OrsRoutingProvider,
    private readonly straight: StraightLineRoutingProvider,
  ) {}

  /** Normalised env values: `"ors"` and ` ors ` both select ORS. */
  private selection(): { provider: RoutingProvider; reason?: FallbackReason } {
    const selected = routingEnv('ROUTING_PROVIDER', 'ors').toLowerCase();
    if (selected !== 'ors') {
      return { provider: this.straight, reason: 'PROVIDER_DISABLED' };
    }
    if (!this.ors.configured) {
      return { provider: this.straight, reason: 'NO_KEY' };
    }
    return { provider: this.ors };
  }

  status(): RoutingStatus {
    const { reason } = this.selection();
    return {
      provider: reason ? 'fallback' : 'ors',
      keyConfigured: this.ors.configured,
      dailyCalls: OrsRoutingProvider.dailyCount,
      lastFailureReason: this.lastFailureReason ?? reason ?? null,
    };
  }

  private reasonFrom(error: unknown): FallbackReason {
    if (error instanceof RoutingFailure && FALLBACK_REASONS.has(error.message as FallbackReason)) {
      return error.message as FallbackReason;
    }
    return 'ORS_ERROR';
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

  private async degraded(
    key: string,
    pickup: RoutePoint,
    dropoff: RoutePoint,
    waypoints: RoutePoint[],
    reason: FallbackReason,
  ): Promise<RoutePreview> {
    this.lastFailureReason = reason;
    this.logger.warn(`Route provider unavailable (${reason}); using straight line`);
    const fallback = await this.straight.preview(pickup, dropoff, waypoints);
    return this.write(key, { ...fallback, fallbackReason: reason });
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
    const { provider, reason } = this.selection();
    if (reason) {
      return this.degraded(key, pickup, dropoff, waypoints, reason);
    }
    try {
      return this.write(key, await provider.preview(pickup, dropoff, waypoints));
    } catch (error) {
      return this.degraded(key, pickup, dropoff, waypoints, this.reasonFrom(error));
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
    const { provider, reason } = this.selection();
    if (reason) {
      this.lastFailureReason = reason;
      const fallback = await this.straight.search(text, near);
      return this.write(key, fallback);
    }
    try {
      return this.write(key, await provider.search(text, near));
    } catch (error) {
      const failure = this.reasonFrom(error);
      this.lastFailureReason = failure;
      this.logger.warn(`Geocoder unavailable (${failure}); returning no suggestions`);
      return this.write(key, await this.straight.search(text, near));
    }
  }

  async reverse(point: RoutePoint): Promise<PlaceResult | null> {
    const key = this.cacheKey('reverse', this.rounded(point));
    const cached = this.read<PlaceResult | null>(key);
    if (cached !== undefined) return cached;
    const { provider, reason } = this.selection();
    if (reason) {
      this.lastFailureReason = reason;
      return this.write(key, await this.straight.reverse(point));
    }
    try {
      return this.write(key, await provider.reverse(point));
    } catch (error) {
      const failure = this.reasonFrom(error);
      this.lastFailureReason = failure;
      this.logger.warn(`Reverse geocoder unavailable (${failure}); using coordinates`);
      return this.write(key, await this.straight.reverse(point));
    }
  }
}
