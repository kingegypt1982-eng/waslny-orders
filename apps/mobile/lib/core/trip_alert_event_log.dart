import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

/// One locally stored notification event, shown by the diagnostics card.
///
/// Deliberately stores no order id, user id or device token: only the message
/// type, the app state and what the alert pipeline managed to do.
class TripAlertEvent {
  const TripAlertEvent({
    required this.at,
    required this.type,
    required this.context,
    this.localNotificationShown,
    this.soundStarted,
    this.failure,
  });

  final DateTime at;
  final String type;

  /// `foreground`, `background` or `terminated`.
  final String context;
  final bool? localNotificationShown;
  final bool? soundStarted;
  final String? failure;

  Map<String, dynamic> toJson() => {
    'at': at.toIso8601String(),
    'type': type,
    'context': context,
    if (localNotificationShown != null)
      'localNotificationShown': localNotificationShown,
    if (soundStarted != null) 'soundStarted': soundStarted,
    if (failure != null) 'failure': failure,
  };

  static TripAlertEvent? fromJson(Object? value) {
    if (value is! Map) return null;
    final at = DateTime.tryParse(value['at']?.toString() ?? '');
    final type = value['type']?.toString();
    final context = value['context']?.toString();
    if (at == null || type == null || type.isEmpty) return null;
    if (context == null || context.isEmpty) return null;
    return TripAlertEvent(
      at: at,
      type: type,
      context: context,
      localNotificationShown: value['localNotificationShown'] is bool
          ? value['localNotificationShown'] as bool
          : null,
      soundStarted: value['soundStarted'] is bool
          ? value['soundStarted'] as bool
          : null,
      failure: _sanitize(value['failure']?.toString()),
    );
  }
}

/// Keeps the last [maxEvents] notification events on the device.
class TripAlertEventLog {
  static const maxEvents = 10;
  static const _storageKey = 'trip_alert_events_v1';

  static Future<void> record({
    required String type,
    required String context,
    bool? localNotificationShown,
    bool? soundStarted,
    Object? failure,
  }) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final events = await recent(prefs: prefs);
      final event = TripAlertEvent(
        at: DateTime.now(),
        type: type.isEmpty ? 'unknown' : type,
        context: context,
        localNotificationShown: localNotificationShown,
        soundStarted: soundStarted,
        failure: _sanitize(failure?.toString()),
      );
      final kept = [event, ...events].take(maxEvents).toList();
      await prefs.setString(
        _storageKey,
        jsonEncode(kept.map((item) => item.toJson()).toList()),
      );
    } catch (_) {
      // Diagnostics are best-effort and must never break the alert pipeline.
    }
  }

  static Future<List<TripAlertEvent>> recent({SharedPreferences? prefs}) async {
    try {
      prefs ??= await SharedPreferences.getInstance();
      final raw = prefs.getString(_storageKey);
      if (raw == null || raw.isEmpty) return const [];
      final decoded = jsonDecode(raw);
      if (decoded is! List) return const [];
      return decoded
          .map(TripAlertEvent.fromJson)
          .whereType<TripAlertEvent>()
          .take(maxEvents)
          .toList();
    } catch (_) {
      return const [];
    }
  }

  /// Clears the history. Used by the diagnostics card's reset action.
  static Future<void> clear() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.remove(_storageKey);
    } catch (_) {
      // Nothing to clear.
    }
  }
}

/// Removes token-like strings and caps length so a platform error can never
/// leak a credential or flood the card.
String? _sanitize(String? text) {
  if (text == null) return null;
  final trimmed = text.trim();
  if (trimmed.isEmpty) return null;
  final redacted = trimmed.replaceAll(
    RegExp(r'[A-Za-z0-9_\-]{60,}'),
    '[redacted]',
  );
  return redacted.length <= 140 ? redacted : '${redacted.substring(0, 140)}…';
}
