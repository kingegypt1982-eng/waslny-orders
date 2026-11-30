import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart' show kIsWeb;

import 'app.dart';
import 'core/fcm_service.dart' show firebaseMessagingBackgroundHandler, kFcmEnabled;
import 'core/url_strategy.dart';

void main() {
  // Flutter Web defaults to the hash strategy; make it explicit so every
  // GoRoute (including /#/payment-redirect) survives a browser refresh.
  setHashUrlStrategy();

  // firebase_messaging requires this registration before runApp().
  if (kFcmEnabled && !kIsWeb) {
    FirebaseMessaging.onBackgroundMessage(firebaseMessagingBackgroundHandler);
  }

  bootstrap();
}
