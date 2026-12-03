import 'package:flutter/services.dart';

class AppSettingsService {
  static const _channel = MethodChannel('com.waslny.mobile/settings');

  static Future<bool> openAppSettings() => _invoke('openAppSettings');

  static Future<bool> openNotificationSettings() =>
      _invoke('openNotificationSettings');

  /// Plays the bundled ride-alert tone on Android while the app is foregrounded
  /// (firebase_messaging shows no system notification there).
  static Future<bool> playTripAlertSound() => _invoke('playTripAlertSound');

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
