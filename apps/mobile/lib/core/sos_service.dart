import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'api_client.dart';

/// Emergency numbers used by the direct-call buttons. The app always keeps a
/// usable pair, so a failed settings fetch never leaves the captain without a
/// way to call for help.
const defaultEmergencyNumber1 = '122';
const defaultEmergencyNumber2 = '123';

const _settingsKey = 'sos_emergency_settings';
const _pendingKey = 'sos_pending_alerts';

class SosSettings {
  const SosSettings({required this.number1, required this.number2});

  final String number1;
  final String number2;

  static const defaults = SosSettings(
    number1: defaultEmergencyNumber1,
    number2: defaultEmergencyNumber2,
  );

  static bool _valid(String value) => RegExp(r'^[0-9]{2,15}$').hasMatch(value);

  /// Falls back field-by-field so one bad value cannot discard the other.
  factory SosSettings.fromJson(Map<String, dynamic> json) {
    final first = '${json['emergencyNumber1'] ?? ''}'.trim();
    final second = '${json['emergencyNumber2'] ?? ''}'.trim();
    return SosSettings(
      number1: _valid(first) ? first : defaultEmergencyNumber1,
      number2: _valid(second) ? second : defaultEmergencyNumber2,
    );
  }

  Map<String, dynamic> toJson() => {
    'emergencyNumber1': number1,
    'emergencyNumber2': number2,
  };
}

/// One SOS alert that has not been confirmed by the server yet.
class PendingSos {
  const PendingSos({
    required this.localId,
    required this.createdAt,
    this.orderId,
    this.latitude,
    this.longitude,
  });

  final String localId;
  final DateTime createdAt;
  final String? orderId;
  final double? latitude;
  final double? longitude;

  Map<String, dynamic> toJson() => {
    'localId': localId,
    'createdAt': createdAt.toIso8601String(),
    if (orderId != null) 'orderId': orderId,
    if (latitude != null) 'latitude': latitude,
    if (longitude != null) 'longitude': longitude,
  };

  static PendingSos? fromJson(Object? raw) {
    if (raw is! Map) return null;
    final localId = raw['localId'];
    final createdAt = DateTime.tryParse('${raw['createdAt'] ?? ''}');
    if (localId is! String || localId.isEmpty || createdAt == null) return null;
    final orderId = raw['orderId'];
    final latitude = raw['latitude'];
    final longitude = raw['longitude'];
    return PendingSos(
      localId: localId,
      createdAt: createdAt,
      orderId: orderId is String && orderId.isNotEmpty ? orderId : null,
      latitude: latitude is num ? latitude.toDouble() : null,
      longitude: longitude is num ? longitude.toDouble() : null,
    );
  }
}

class SosSendResult {
  const SosSendResult({
    required this.localId,
    required this.delivered,
    this.alertId,
  });

  final String localId;
  final bool delivered;
  final String? alertId;
}

/// Raises and cancels captain SOS alerts.
///
/// The alert is written to [SharedPreferences] *before* the request, so a
/// dropped connection (or the app being killed) never loses an emergency. It
/// is removed only after the server confirms it, which is also the exact
/// moment the UI is allowed to say "وصل التنبيه لفريق الدعم".
class SosService {
  SosService(this.api, this.preferences);

  final ApiClient api;
  final SharedPreferences preferences;
  final Set<String> _inFlight = <String>{};

  /// Server ids learned in this session, keyed by the local id. They let a
  /// dialog whose alert was already delivered by a background retry still
  /// cancel the right server alert.
  final Map<String, String> _deliveredIds = <String, String>{};

  Future<SosSettings> loadSettings() async {
    try {
      final data = await api.getMap('/app/settings');
      final settings = SosSettings.fromJson(data);
      await preferences.setString(_settingsKey, jsonEncode(settings.toJson()));
      return settings;
    } catch (_) {
      final cached = preferences.getString(_settingsKey);
      if (cached != null) {
        try {
          final decoded = jsonDecode(cached);
          if (decoded is Map) {
            return SosSettings.fromJson(Map<String, dynamic>.from(decoded));
          }
        } catch (_) {
          // A corrupted cache is no worse than no cache.
        }
      }
      return SosSettings.defaults;
    }
  }

  List<PendingSos> pendingAlerts() {
    final raw = preferences.getString(_pendingKey);
    if (raw == null) return [];
    try {
      final decoded = jsonDecode(raw);
      if (decoded is! List) return [];
      return [for (final item in decoded) ?PendingSos.fromJson(item)];
    } catch (_) {
      return [];
    }
  }

  bool hasPending(String localId) =>
      pendingAlerts().any((item) => item.localId == localId);

  Future<SosSendResult> send({
    String? orderId,
    double? latitude,
    double? longitude,
  }) async {
    final pending = PendingSos(
      localId: 'sos-${DateTime.now().microsecondsSinceEpoch}',
      createdAt: DateTime.now(),
      orderId: orderId,
      latitude: latitude,
      longitude: longitude,
    );
    await _save([...pendingAlerts(), pending]);
    final alertId = await _deliver(pending);
    if (alertId == null) {
      return SosSendResult(localId: pending.localId, delivered: false);
    }
    await _remove(pending.localId);
    return SosSendResult(
      localId: pending.localId,
      delivered: true,
      alertId: alertId,
    );
  }

  /// Retries every queued alert; returns how many the server confirmed.
  Future<int> retryPending() async {
    var delivered = 0;
    for (final pending in pendingAlerts()) {
      final alertId = await _deliver(pending);
      if (alertId == null) continue;
      await _remove(pending.localId);
      delivered += 1;
    }
    return delivered;
  }

  /// Retries one queued alert. A result with `delivered == false` means the
  /// server is still unreachable; a delivered result carries the server id
  /// when this attempt created the alert.
  Future<SosSendResult> retry(String localId) async {
    PendingSos? pending;
    for (final item in pendingAlerts()) {
      if (item.localId == localId) {
        pending = item;
        break;
      }
    }
    if (pending == null) {
      return SosSendResult(
        localId: localId,
        delivered: true,
        alertId: _deliveredIds[localId],
      );
    }
    final alertId = await _deliver(pending);
    if (alertId == null) {
      return SosSendResult(localId: localId, delivered: false);
    }
    await _remove(localId);
    return SosSendResult(localId: localId, delivered: true, alertId: alertId);
  }

  /// Stops retrying an alert the captain withdrew before it reached the API.
  Future<void> discard(String localId) async {
    await _remove(localId);
  }

  /// Marks a delivered alert as "I am safe / false alarm". Returns false when
  /// the server could not be reached; the alert itself stays untouched.
  Future<bool> cancel(
    String alertId, {
    String note = 'أنا بخير / إنذار خاطئ',
  }) async {
    try {
      await api.post('/sos/$alertId/cancel', data: {'note': note});
      return true;
    } catch (_) {
      return false;
    }
  }

  Future<String?> _deliver(PendingSos pending) async {
    // A stale retry list from a concurrent resume/startup pass can still hold
    // an alert this session already delivered. Never post it a second time.
    final known = _deliveredIds[pending.localId];
    if (known != null) return known;
    // A resume-triggered retry and the open dialog can race; only one request
    // per queued alert may be in flight, or the same SOS would be duplicated.
    if (!_inFlight.add(pending.localId)) return null;
    try {
      final response = await api.post(
        '/sos',
        data: {
          if (pending.orderId != null) 'orderId': pending.orderId,
          if (pending.latitude != null) 'latitude': pending.latitude,
          if (pending.longitude != null) 'longitude': pending.longitude,
        },
      );
      final alert = response['alert'];
      final id = alert is Map ? alert['id'] : null;
      if (id is String && id.isNotEmpty) {
        _deliveredIds[pending.localId] = id;
        return id;
      }
      return null;
    } catch (_) {
      return null;
    } finally {
      _inFlight.remove(pending.localId);
    }
  }

  Future<void> _save(List<PendingSos> items) async {
    if (items.isEmpty) {
      await preferences.remove(_pendingKey);
      return;
    }
    await preferences.setString(
      _pendingKey,
      jsonEncode([for (final item in items) item.toJson()]),
    );
  }

  Future<void> _remove(String localId) async {
    await _save(
      pendingAlerts().where((item) => item.localId != localId).toList(),
    );
  }
}

final sosServiceProvider = Provider<SosService>(
  (ref) =>
      SosService(ref.watch(apiClientProvider), ref.watch(preferencesProvider)),
);
