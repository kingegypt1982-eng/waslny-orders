import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart' show debugPrint, kIsWeb;
import 'package:flutter/widgets.dart' show WidgetsFlutterBinding;

import 'app.dart';
import 'core/fcm_service.dart'
    show firebaseMessagingBackgroundHandler, initializeFcmFirebase, kFcmEnabled;
import 'core/url_strategy.dart';

/// Entry point. The binding must exist before any plugin channel is touched.
Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  // Initialize Firebase before registering the background handler. Fail-soft:
  // push is optional and must never leave a white screen on release builds.
  await initializeFcmFirebase();

  // Flutter Web defaults to the hash strategy; make it explicit so every
  // GoRoute (including /#/payment-redirect) survives a browser refresh.
  setHashUrlStrategy();

  // firebase_messaging requires this registration before runApp().
  if (kFcmEnabled && !kIsWeb) {
    try {
      FirebaseMessaging.onBackgroundMessage(firebaseMessagingBackgroundHandler);
    } catch (_) {
      debugPrint('[FCM] Background handler registration unavailable');
    }
  }

  bootstrap();
}
