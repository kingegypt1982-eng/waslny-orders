import 'package:flutter/services.dart';

class AppSettingsService {
  static const _channel = MethodChannel('com.waslny.mobile/settings');

  static Future<bool> openAppSettings() => _invoke('openAppSettings');

  static Future<bool> openNotificationSettings() =>
      _invoke('openNotificationSettings');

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
