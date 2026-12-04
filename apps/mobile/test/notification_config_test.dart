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
      contains('<string name="channel_id_trip_alerts">trip_alerts_v2</string>'),
    );
    expect(
      xml,
      contains('<string name="channel_id_app_updates">app_updates</string>'),
    );
  });

  test('trip alerts use a MAX-importance channel with the bundled sound', () {
    final activity = File(
      'android/app/src/main/kotlin/com/waslny/mobile/MainActivity.kt',
    ).readAsStringSync();

    expect(activity, contains('NotificationManager.IMPORTANCE_MAX'));
    expect(activity, contains('R.raw.trip_alert_sound'));
    expect(activity, contains('enableVibration(true)'));
  });

  test('the in-app alert uses notification/ringtone audio attributes', () {
    final activity = File(
      'android/app/src/main/kotlin/com/waslny/mobile/MainActivity.kt',
    ).readAsStringSync();

    expect(
      activity,
      contains('AudioAttributes.USAGE_NOTIFICATION_RINGTONE'),
      reason: 'USAGE_MEDIA is silenced by silent/ringer mode.',
    );
    expect(activity, contains('AudioAttributes.CONTENT_TYPE_SONIFICATION'));
    expect(activity, contains('player.setAudioAttributes(attributes)'));
  });

  test('the diagnostics probe reports channel, DND and battery state', () {
    final activity = File(
      'android/app/src/main/kotlin/com/waslny/mobile/MainActivity.kt',
    ).readAsStringSync();

    expect(activity, contains('"notificationHealth"'));
    expect(activity, contains('areNotificationsEnabled()'));
    expect(activity, contains('getNotificationChannel(channelId)'));
    expect(activity, contains('currentInterruptionFilter'));
    expect(activity, contains('isIgnoringBatteryOptimizations'));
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
