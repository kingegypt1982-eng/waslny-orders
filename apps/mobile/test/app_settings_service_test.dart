import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:wasalny_orders/core/app_settings_service.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('com.waslny.mobile/settings');

  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null);
  });

  test('opens app settings through the native channel', () async {
    String? method;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          method = call.method;
          return true;
        });

    expect(await AppSettingsService.openAppSettings(), isTrue);
    expect(method, 'openAppSettings');
  });

  test('returns false when the native channel fails', () async {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (_) async {
          throw PlatformException(code: 'settings_unavailable');
        });

    expect(await AppSettingsService.openAppSettings(), isFalse);
  });
}
