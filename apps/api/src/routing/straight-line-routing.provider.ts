import { Injectable } from '@nestjs/common';
import {
  PlaceResult,
  PlaceSearchResult,
  RoutePoint,
  RoutePreview,
  RoutingProvider,
} from './routing-provider';

const radians = (degrees: number) => (degrees * Math.PI) / 180;

function distanceKm(a: RoutePoint, b: RoutePoint): number {
  const dLat = radians(b.lat - a.lat);
  const dLng = radians(b.lng - a.lng);
  const arc =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(a.lat)) *
      Math.cos(radians(b.lat)) *
      Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(arc), Math.sqrt(1 - arc));
}

/** Offline fallback: never throws, always marks the result as approximate. */
@Injectable()
export class StraightLineRoutingProvider extends RoutingProvider {
  async preview(
    pickup: RoutePoint,
    dropoff: RoutePoint,
    waypoints: RoutePoint[],
  ): Promise<RoutePreview> {
    const stops = [pickup, ...waypoints, dropoff];
    let meters = 0;
    for (let i = 1; i < stops.length; i += 1) {
      meters += distanceKm(stops[i - 1], stops[i]) * 1000;
    }
    return {
      distanceMeters: Math.round(meters),
      // Rough planning estimate only; not a live traffic duration.
      durationSeconds: Math.round((meters / 1000 / 30) * 3600),
      points: stops,
      approximate: true,
      provider: 'fallback',
    };
  }

  async search(
    _text?: string,
    _near?: RoutePoint,
  ): Promise<PlaceSearchResult> {
    return { items: [], degraded: true };
  }

  async reverse(point: RoutePoint): Promise<PlaceResult | null> {
    return {
      id: `${point.lat},${point.lng}`,
      label: `${point.lat.toFixed(4)}، ${point.lng.toFixed(4)}`,
      lat: point.lat,
      lng: point.lng,
    };
  }
}
