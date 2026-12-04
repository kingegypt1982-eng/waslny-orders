import 'package:flutter/services.dart';

/// OS-level notification state read natively for the diagnostics card.
class NotificationHealth {
  const NotificationHealth({
    required this.notificationsEnabled,
    required this.channelExists,
    required this.channelImportance,
    required this.channelSound,
    required this.dnd,
    required this.batteryOptimizationsIgnored,
  });

  /// Whether the OS still shows notifications for this app at all.
  final bool notificationsEnabled;

  /// Whether the `trip_alerts_v2` channel has been created.
  final bool channelExists;

  /// Android importance (`0` = none/blocked, `4` = max). `-1` when unknown.
  final int channelImportance;

  /// Whether the trip-alert channel has a sound configured.
  final bool channelSound;

  /// Whether Do Not Disturb is silencing notifications right now.
  final bool dnd;

  /// Whether the app is exempt from battery optimization. False means the OS
  /// may kill background delivery (common on Xiaomi/Huawei/Samsung).
  final bool batteryOptimizationsIgnored;

  /// True when nothing is known to block the trip alert. Do Not Disturb only
  /// silences the ring, it does not stop a heads-up notification, but it is
  /// still surfaced as a problem because captains rely on the sound.
  bool get isHealthy =>
      notificationsEnabled &&
      channelExists &&
      channelImportance > 0 &&
      channelSound &&
      !dnd &&
      batteryOptimizationsIgnored;

  /// First blocking reason, most severe first, or null when healthy.
  String? get blockingReason {
    if (!notificationsEnabled) return 'notifications_disabled';
    if (!channelExists) return 'channel_missing';
    if (channelImportance <= 0) return 'channel_blocked';
    if (!channelSound) return 'channel_sound_off';
    if (dnd) return 'dnd_on';
    if (!batteryOptimizationsIgnored) return 'battery_optimization';
    return null;
  }

  static NotificationHealth fromMap(Map<Object?, Object?> map) {
    return NotificationHealth(
      notificationsEnabled: map['notificationsEnabled'] == true,
      channelExists: map['channelExists'] == true,
      channelImportance: _int(map['channelImportance'], -1),
      channelSound: map['channelSound'] == true,
      dnd: map['dnd'] == true,
      batteryOptimizationsIgnored: map['batteryOptimizationsIgnored'] == true,
    );
  }

  static int _int(Object? value, int fallback) {
    if (value is int) return value;
    if (value is num) return value.toInt();
    return fallback;
  }
}

class AppSettingsService {
  static const _channel = MethodChannel('com.waslny.mobile/settings');

  static Future<bool> openAppSettings() => _invoke('openAppSettings');

  static Future<bool> openNotificationSettings() =>
      _invoke('openNotificationSettings');

  /// Plays the bundled ride-alert tone on Android while the app is foregrounded
  /// (firebase_messaging shows no system notification there).
  static Future<bool> playTripAlertSound() => _invoke('playTripAlertSound');

  /// Starts the bundled ride-alert tone in a loop. Returns false on platforms
  /// without the native loop so the caller can fall back to system pulses.
  static Future<bool> startTripAlertLoop() => _invoke('startTripAlertLoop');

  /// Stops and releases the looping ride-alert player.
  static Future<bool> stopTripAlertSound() => _invoke('stopTripAlertSound');

  /// Reads the OS notification state. Returns null when the platform does not
  /// expose the probe (iOS/web or an old build).
  static Future<NotificationHealth?> notificationHealth() async {
    try {
      final result = await _channel.invokeMethod<Map<Object?, Object?>>(
        'notificationHealth',
      );
      if (result == null) return null;
      return NotificationHealth.fromMap(result);
    } on MissingPluginException {
      return null;
    } on PlatformException {
      return null;
    }
  }

  static Future<bool> _invoke(String method) async {
    try {
      return await _channel.invokeMethod<bool>(method) ?? false;
    } on MissingPluginException {
      return false;
    } on PlatformException {
      return false;
    }
  }
}
