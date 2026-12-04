import 'package:flutter/services.dart';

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
