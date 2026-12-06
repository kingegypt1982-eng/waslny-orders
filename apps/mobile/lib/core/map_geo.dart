import 'package:flutter/widgets.dart' show EdgeInsets;
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';

import 'json_utils.dart';

/// Coordinates that FlutterMap can project without producing NaN.
///
/// The API sends Prisma `Decimal` values as strings and an old/broken payload
/// can contain `null`, `NaN`, or a latitude outside -90..90. Passing those to
/// `LatLng`/`LatLngBounds` silently corrupts the camera (or trips asserts in
/// debug builds), so every map reads coordinates through these helpers.
bool isValidLatitude(Object? value) {
  final latitude = asDoubleOrNull(value);
  return latitude != null && latitude >= -90 && latitude <= 90;
}

bool isValidLongitude(Object? value) {
  final longitude = asDoubleOrNull(value);
  return longitude != null && longitude >= -180 && longitude <= 180;
}

LatLng? validLatLng(Object? latitude, Object? longitude) {
  final lat = asDoubleOrNull(latitude);
  final lon = asDoubleOrNull(longitude);
  if (lat == null || lon == null) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return LatLng(lat, lon);
}

bool isValidPoint(LatLng? point) =>
    point != null &&
    point.latitude.isFinite &&
    point.longitude.isFinite &&
    point.latitude >= -90 &&
    point.latitude <= 90 &&
    point.longitude >= -180 &&
    point.longitude <= 180;

/// Keeps only usable, on-earth points and removes exact duplicates.
List<LatLng> validMapPoints(Iterable<LatLng?> points) {
  final seen = <String>{};
  final result = <LatLng>[];
  for (final point in points) {
    if (!isValidPoint(point)) continue;
    final key =
        '${point!.latitude.toStringAsFixed(7)},'
        '${point.longitude.toStringAsFixed(7)}';
    if (seen.add(key)) result.add(point);
  }
  return result;
}

/// A bounding box only makes sense for two or more distinct points.
///
/// A pickup and drop-off at the same coordinates (or a route payload that was
/// reduced to one point) gives a zero-width box; fitting it asks FlutterMap for
/// an infinite zoom. Returning null lets the caller fall back to a normal
/// centre/zoom instead.
LatLngBounds? mapBoundsForPoints(
  Iterable<LatLng?> points, {
  double minimumSpanDegrees = 0.00002,
}) {
  final valid = validMapPoints(points);
  if (valid.length < 2) return null;
  var minLat = valid.first.latitude;
  var maxLat = minLat;
  var minLon = valid.first.longitude;
  var maxLon = minLon;
  for (final point in valid.skip(1)) {
    if (point.latitude < minLat) minLat = point.latitude;
    if (point.latitude > maxLat) maxLat = point.latitude;
    if (point.longitude < minLon) minLon = point.longitude;
    if (point.longitude > maxLon) maxLon = point.longitude;
  }
  if (maxLat - minLat < minimumSpanDegrees &&
      maxLon - minLon < minimumSpanDegrees) {
    return null;
  }
  return LatLngBounds.fromPoints(valid);
}

/// Bounds-based fit with a hard zoom ceiling.
///
/// [maxZoom] matters: without it a very small box (two pins a few metres
/// apart) produces a huge fractional zoom and an unstable map.
CameraFit? cameraFitForPoints(
  Iterable<LatLng?> points, {
  EdgeInsets padding = EdgeInsets.zero,
  double? maxZoom = 16,
  double minZoom = 0,
}) {
  final bounds = mapBoundsForPoints(points);
  if (bounds == null) return null;
  return CameraFit.bounds(
    bounds: bounds,
    padding: padding,
    maxZoom: maxZoom,
    minZoom: minZoom,
  );
}
