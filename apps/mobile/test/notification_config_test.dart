import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:wasalny_orders/core/firebase_options.dart';

/// Guards the Android Firebase/notification setup that is easy to drift from
/// the files shipped in `android/app` (app id, API key, channel ids).
void main() {
  tearDown(() {
    debugDefaultTargetPlatformOverride = null;
  });

  test('Android Firebase options match google-services.json', () {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    final options = DefaultFirebaseOptions.currentPlatform;

    expect(options.appId, '1:999658624457:android:651e86de6918fd971bc418');
    expect(options.projectId, 'waslny-c6ffb');
    expect(options.apiKey, 'AIzaSyDmkL6OBqnvbHOAmSiSyp9k9eF1h5aJUdE');
    expect(options.messagingSenderId, '999658624457');
  });

  test('Android channel ids match the API payloads', () {
    final xml = File(
      'android/app/src/main/res/values/notification_channels.xml',
    ).readAsStringSync();

    expect(
      xml,
      contains('<string name="channel_id_trip_alerts">trip_alerts</string>'),
    );
    expect(
      xml,
      contains('<string name="channel_id_app_updates">app_updates</string>'),
    );
  });

  test('channels are created once and never reset user preferences', () {
    final activity = File(
      'android/app/src/main/kotlin/com/waslny/mobile/MainActivity.kt',
    ).readAsStringSync();

    expect(activity, contains('getNotificationChannel(channelId)'));
    expect(activity, contains('getNotificationChannel(appUpdatesId)'));
    expect(
      activity,
      isNot(contains('deleteNotificationChannel')),
      reason:
          'Deleting a channel resets the sound/importance chosen by the user.',
    );
  });
}
