import 'dart:async';

import 'package:flutter/services.dart' show MissingPluginException;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';

import 'app_settings_service.dart';

/// Reasons a position could not be resolved, so the UI can explain the problem
/// instead of quietly falling back to a fixed city centre.
enum LocationFailure {
  /// GPS / location services are switched off on the device.
  serviceDisabled,

  /// The user dismissed the permission prompt.
  permissionDenied,

  /// The user permanently denied the permission.
  permissionDeniedForever,

  /// No location plugin on this platform (desktop, headless tests).
  unsupported,

  /// No fix within the time limit.
  timeout,

  /// Anything else.
  unknown,
}

/// The outcome of a location request: either a [point] or a [failure].
class LocationResult {
  const LocationResult.ok(LatLng this.point) : failure = null;
  const LocationResult.failed(LocationFailure this.failure) : point = null;

  final LatLng? point;
  final LocationFailure? failure;

  bool get ok => point != null;
}

/// Resolves the device position. Abstracts geolocator so widget tests can
/// inject a deterministic implementation.
abstract class LocationService {
  Future<LocationResult> current();

  /// Opens the OS settings so a permanently denied permission can be restored.
  static Future<bool> openSettings() => AppSettingsService.openAppSettings();

  /// Arabic, user-facing explanation for [failure].
  static String message(LocationFailure failure) => switch (failure) {
    LocationFailure.serviceDisabled =>
      'خدمة الموقع مغلقة على جهازك. شغّل GPS ثم أعد المحاولة.',
    LocationFailure.permissionDenied =>
      'لم تسمح باستخدام موقعك. اسمح بالوصول للموقع لعرض الطلبات القريبة.',
    LocationFailure.permissionDeniedForever =>
      'صلاحية الموقع مرفوضة نهائياً. فعّلها من إعدادات الهاتف.',
    LocationFailure.unsupported => 'الموقع غير متاح على هذه المنصة.',
    LocationFailure.timeout => 'تعذر تحديد موقعك الآن. حاول مرة أخرى.',
    LocationFailure.unknown => 'الموقع غير متاح حالياً.',
  };
}

class GeolocatorLocationService implements LocationService {
  const GeolocatorLocationService();

  static const _settings = LocationSettings(
    accuracy: LocationAccuracy.high,
    timeLimit: Duration(seconds: 15),
  );

  @override
  Future<LocationResult> current() async {
    try {
      // Geolocator's own timeLimit is not honoured by every OEM build, so keep
      // an outer ceiling as well. A late fix must never hang a map screen.
      return await _locate().timeout(const Duration(seconds: 20));
    } on TimeoutException {
      return _lastKnownOr(LocationFailure.timeout);
    } on MissingPluginException {
      return const LocationResult.failed(LocationFailure.unsupported);
    } on UnimplementedError {
      return const LocationResult.failed(LocationFailure.unsupported);
    } on LocationServiceDisabledException {
      return const LocationResult.failed(LocationFailure.serviceDisabled);
    } catch (_) {
      return const LocationResult.failed(LocationFailure.unknown);
    }
  }

  Future<LocationResult> _locate() async {
    if (!await Geolocator.isLocationServiceEnabled()) {
      return const LocationResult.failed(LocationFailure.serviceDisabled);
    }
    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
    }
    if (permission == LocationPermission.denied) {
      return const LocationResult.failed(LocationFailure.permissionDenied);
    }
    if (permission == LocationPermission.deniedForever) {
      return const LocationResult.failed(
        LocationFailure.permissionDeniedForever,
      );
    }

    try {
      final position = await Geolocator.getCurrentPosition(
        locationSettings: _settings,
      );
      return _valid(position) ?? await _lastKnownOr(LocationFailure.unknown);
    } on TimeoutException {
      // A stale fix is still the device's own position, never a constant.
      return _lastKnownOr(LocationFailure.timeout);
    } on LocationServiceDisabledException {
      return const LocationResult.failed(LocationFailure.serviceDisabled);
    }
  }

  /// The OS can return 0/NaN coordinates when a fix is incomplete. Those are
  /// rejected instead of being drawn as a fake point in the Gulf of Guinea.
  LocationResult? _valid(Position? position) {
    if (position == null) return null;
    final lat = position.latitude;
    final lon = position.longitude;
    if (!lat.isFinite || !lon.isFinite) return null;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
    return LocationResult.ok(LatLng(lat, lon));
  }

  Future<LocationResult> _lastKnownOr(LocationFailure failure) async {
    try {
      final last = await Geolocator.getLastKnownPosition().timeout(
        const Duration(seconds: 5),
      );
      return _valid(last) ?? LocationResult.failed(failure);
    } catch (_) {
      return LocationResult.failed(failure);
    }
  }
}

final locationServiceProvider = Provider<LocationService>(
  (ref) => const GeolocatorLocationService(),
);

/// The captain's last resolved position.
///
/// Starts as `null` on purpose: the app never assumes a fixed city, it waits
/// for a real device fix (or a location the captain picked on the map picker).
final captainLocationProvider = StateProvider<LatLng?>((ref) => null);
