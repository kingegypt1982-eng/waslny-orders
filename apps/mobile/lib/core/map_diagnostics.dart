import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

/// The part of the map pipeline an event came from.
enum MapDiagnosticCategory { map, tiles, route, location, frame }

/// One locally stored map event, shown by the general diagnostics card.
///
/// Deliberately stores no order id, user id, coordinates or URLs: only the
/// category, a short reason and an optional short error. That is enough to
/// tell a tile failure from a route failure without leaking user data.
class MapDiagnosticEvent {
  const MapDiagnosticEvent({
    required this.at,
    required this.category,
    required this.message,
    this.error,
  });

  final DateTime at;
  final MapDiagnosticCategory category;
  final String message;
  final String? error;

  Map<String, dynamic> toJson() => {
    'at': at.toIso8601String(),
    'category': category.name,
    'message': message,
    if (error != null) 'error': error,
  };

  static MapDiagnosticEvent? fromJson(Object? value) {
    if (value is! Map) return null;
    final at = DateTime.tryParse(value['at']?.toString() ?? '');
    MapDiagnosticCategory? category;
    final rawCategory = value['category']?.toString();
    for (final item in MapDiagnosticCategory.values) {
      if (item.name == rawCategory) {
        category = item;
        break;
      }
    }
    final message = _sanitize(value['message']?.toString());
    if (at == null || category == null || message == null) return null;
    return MapDiagnosticEvent(
      at: at,
      category: category,
      message: message,
      error: _sanitize(value['error']?.toString()),
    );
  }
}

/// Keeps the last [maxEvents] map events on the device.
///
/// Map errors used to be invisible: a tile or parser failure either vanished
/// or closed the whole app. Recording a small breadcrumb trail makes the next
/// report diagnosable from the account screen without any server support.
class MapDiagnostics {
  static const maxEvents = 20;
  static const _storageKey = 'map_diagnostics_v1';

  /// In-memory fallback for platforms/tests where preferences are unavailable.
  /// Also keeps the newest events available before the first disk read.
  static final List<MapDiagnosticEvent> _memory = <MapDiagnosticEvent>[];

  static Future<void> record({
    required MapDiagnosticCategory category,
    required String message,
    Object? error,
  }) async {
    final event = MapDiagnosticEvent(
      at: DateTime.now(),
      category: category,
      message: _sanitize(message) ?? category.name,
      error: _sanitize(error?.toString()),
    );
    _memory.insert(0, event);
    if (_memory.length > maxEvents) {
      _memory.removeRange(maxEvents, _memory.length);
    }
    try {
      final prefs = await SharedPreferences.getInstance();
      final events = await recent(prefs: prefs);
      final kept = [event, ...events].take(maxEvents).toList();
      await prefs.setString(
        _storageKey,
        jsonEncode(kept.map((item) => item.toJson()).toList()),
      );
    } catch (_) {
      // Diagnostics are best-effort and must never break the map.
    }
  }

  static Future<List<MapDiagnosticEvent>> recent({
    SharedPreferences? prefs,
  }) async {
    try {
      prefs ??= await SharedPreferences.getInstance();
      final raw = prefs.getString(_storageKey);
      if (raw == null || raw.isEmpty) return List.unmodifiable(_memory);
      final decoded = jsonDecode(raw);
      if (decoded is! List) return List.unmodifiable(_memory);
      return decoded
          .map(MapDiagnosticEvent.fromJson)
          .whereType<MapDiagnosticEvent>()
          .take(maxEvents)
          .toList();
    } catch (_) {
      return List.unmodifiable(_memory);
    }
  }

  /// Clears the history. Used by the diagnostics card's reset action.
  static Future<void> clear() async {
    _memory.clear();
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
  final trimmed = text.trim().replaceAll(RegExp(r'\s+'), ' ');
  if (trimmed.isEmpty) return null;
  final redacted = trimmed.replaceAll(
    RegExp(r'[A-Za-z0-9_\-]{60,}'),
    '[redacted]',
  );
  return redacted.length <= 140 ? redacted : '${redacted.substring(0, 140)}…';
}
