import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// Source-level guards for the release white-screen regression: plugin
/// channels (FCM included) crash when used before the binding is ready.
void main() {
  final mainSource = File('lib/main.dart').readAsStringSync();
  final appSource = File('lib/app.dart').readAsStringSync();
  final fcmSource = File('lib/core/fcm_service.dart').readAsStringSync();

  test('main initializes the binding before any plugin call', () {
    const marker = 'Future<void> main()';
    final start = mainSource.indexOf(marker);
    expect(start, greaterThanOrEqualTo(0), reason: 'main() must exist');

    final body = mainSource.substring(start + marker.length);
    final openBrace = body.indexOf('{');
    expect(openBrace, greaterThanOrEqualTo(0));
    expect(
      body.substring(openBrace + 1).trimLeft().startsWith(
            'WidgetsFlutterBinding.ensureInitialized()',
          ),
      isTrue,
      reason: 'ensureInitialized() must be the first statement in main()',
    );

    final bindingAt = mainSource.indexOf('WidgetsFlutterBinding.ensureInitialized()');
    for (final call in [
      'initializeFcmFirebase()',
      'FirebaseMessaging.onBackgroundMessage',
      'bootstrap()',
    ]) {
      final at = mainSource.indexOf(call);
      expect(at, greaterThan(bindingAt), reason: '$call must follow the binding');
    }
  });

  test('FCM handler is registered before runApp', () {
    final registration = mainSource.indexOf('FirebaseMessaging.onBackgroundMessage');
    final bootstrapCall = mainSource.indexOf('bootstrap()');
    expect(registration, greaterThanOrEqualTo(0));
    expect(bootstrapCall, greaterThan(registration),
        reason: 'bootstrap() owns runApp(), so register FCM first');

    final appBinding = appSource.indexOf('WidgetsFlutterBinding.ensureInitialized()');
    final runApp = appSource.indexOf('runApp(');
    expect(appBinding, greaterThanOrEqualTo(0));
    expect(runApp, greaterThan(appBinding));
  });

  test('background handler is a top-level entry point', () {
    final pragma = fcmSource.indexOf("@pragma('vm:entry-point')");
    final handler = fcmSource.indexOf(
      'Future<void> firebaseMessagingBackgroundHandler(',
    );
    expect(pragma, greaterThanOrEqualTo(0));
    expect(handler, greaterThan(pragma), reason: 'pragma must decorate the handler');
    expect(
      fcmSource.substring(pragma, handler).contains('class '),
      isFalse,
      reason: 'handler must stay top-level, not inside a class',
    );

    final body = fcmSource.substring(fcmSource.indexOf('{', handler) + 1);
    final binding = body.indexOf('WidgetsFlutterBinding.ensureInitialized()');
    final firebase = body.indexOf('Firebase.initializeApp');
    expect(binding, greaterThanOrEqualTo(0));
    expect(firebase, greaterThan(binding), reason: 'no plugin before the binding');
  });
}
