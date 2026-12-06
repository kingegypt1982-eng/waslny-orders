import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:latlong2/latlong.dart';

import 'api_client.dart';
import 'json_utils.dart';
import 'map_geo.dart';

/// A degraded route must never look like a real road on the map.
StrokePattern routePattern(bool fallback) =>
    fallback ? const StrokePattern.dotted() : const StrokePattern.solid();

class RoutePreview {
  final List<LatLng> points;
  final int distanceMeters;
  final int durationSeconds;
  final bool approximate;
  final String provider;
  final String? fallbackReason;

  const RoutePreview({
    required this.points,
    required this.distanceMeters,
    required this.durationSeconds,
    required this.approximate,
    this.provider = 'fallback',
    this.fallbackReason,
  });

  /// Falls back for older API responses that predate the `provider` field.
  bool get isFallback => provider != 'ors' || approximate;

  factory RoutePreview.fromMap(Map<String, dynamic> data) => RoutePreview(
    points: (data['points'] as List<dynamic>? ?? [])
        .whereType<Map>()
        .map((point) => validLatLng(point['lat'], point['lng']))
        .whereType<LatLng>()
        .toList(),
    distanceMeters: _nonNegativeInt(data['distanceMeters']),
    durationSeconds: _nonNegativeInt(data['durationSeconds']),
    approximate: data['approximate'] == true,
    provider: data['provider'] == 'ors' ? 'ors' : 'fallback',
    fallbackReason: data['fallbackReason']?.toString(),
  );
}

/// A malformed route payload must not throw while parsing; a missing or NaN
/// distance simply becomes zero so the map can still draw the line.
int _nonNegativeInt(Object? value) {
  final number = asDoubleOrNull(value);
  if (number == null || !number.isFinite || number < 0) return 0;
  return number.round();
}

abstract class RoutingClient {
  Future<RoutePreview> preview(LatLng pickup, LatLng dropoff);
  Future<String?> reverse(LatLng point);
  Future<List<Map<String, dynamic>>> search(String query, {LatLng? near});
}

class ApiRoutingClient implements RoutingClient {
  ApiRoutingClient(this._api);
  final ApiClient _api;

  @override
  Future<RoutePreview> preview(LatLng pickup, LatLng dropoff) async {
    final data = await _api.post(
      '/routes/preview',
      data: {
        'pickup': {'lat': pickup.latitude, 'lng': pickup.longitude},
        'dropoff': {'lat': dropoff.latitude, 'lng': dropoff.longitude},
      },
    );
    return RoutePreview.fromMap(data);
  }

  @override
  Future<String?> reverse(LatLng point) async {
    final data = await _api.getMap(
      '/geocode/reverse',
      query: {
        'lat': point.latitude.toStringAsFixed(6),
        'lng': point.longitude.toStringAsFixed(6),
      },
    );
    return data['label']?.toString();
  }

  @override
  Future<List<Map<String, dynamic>>> search(
    String query, {
    LatLng? near,
  }) async {
    final data = await _api.getMap(
      '/geocode/search',
      query: {
        'q': query,
        if (near != null) ...{
          'lat': near.latitude.toStringAsFixed(6),
          'lng': near.longitude.toStringAsFixed(6),
        },
      },
    );
    return (data['items'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .toList();
  }
}

final routingClientProvider = Provider<RoutingClient>(
  (ref) => ApiRoutingClient(ref.read(apiClientProvider)),
);
