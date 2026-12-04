import 'dart:convert';
import 'dart:typed_data';

import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart' show debugPrint, kIsWeb;
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'trip_notification_route.dart';
import 'trip_offer_focus.dart';

/// Must match `channel_id_trip_alerts` in
/// `android/app/src/main/res/values/notification_channels.xml` and the channel
/// created by `MainActivity` (MAX importance, bundled sound, vibration).
const tripAlertChannelId = 'trip_alerts_v2';
const _tripAlertChannelName = 'تنبيهات الرحلات';
const _tripAlertChannelDescription = 'إشعارات الطلبات الجديدة للمندوبين';

/// Default window when an older API payload does not carry the duration.
const _defaultOfferDurationSeconds = 30;

const _shownKeyPrefix = 'trip_alert_shown_';

/// Stable 31-bit notification id derived from the order id. It must be the
/// same in the background isolate (show) and the main isolate (cancel), so a
/// hand-written FNV-1a hash is used instead of `String.hashCode`.
int tripAlertNotificationId(String orderId) {
  var hash = 0x811c9dc5;
  for (final codeUnit in orderId.codeUnits) {
    hash ^= codeUnit;
    hash = (hash * 0x01000193) & 0x7fffffff;
  }
  return hash == 0 ? 1 : hash;
}

/// Local notification bridge for data-only trip offers.
///
/// The API sends offers without a `notification` block, so `onBackgroundMessage`
/// builds this notification itself. Tapping it publishes the order id through
/// [initialTripOfferId], which routes to the captain home and highlights the
/// offer card.
class TripLocalNotifications {
  static final FlutterLocalNotificationsPlugin _plugin =
      FlutterLocalNotificationsPlugin();
  static bool _initialized = false;

  static Future<void> initialize() async {
    if (kIsWeb || _initialized) return;
    const android = AndroidInitializationSettings('@mipmap/ic_launcher');
    const darwin = DarwinInitializationSettings(
      requestAlertPermission: false,
      requestBadgePermission: false,
      requestSoundPermission: false,
    );
    try {
      await _plugin.initialize(
        settings: const InitializationSettings(
          android: android,
          iOS: darwin,
          macOS: darwin,
        ),
        onDidReceiveNotificationResponse: _onResponse,
      );
      _initialized = true;
    } catch (error) {
      debugPrint('[TripAlert] Local notifications unavailable: $error');
    }
  }

  /// Reads a tap that launched a terminated app.
  static Future<void> handleLaunchDetails() async {
    if (kIsWeb) return;
    await initialize();
    try {
      final details = await _plugin.getNotificationAppLaunchDetails();
      if (details?.didNotificationLaunchApp != true) return;
      _publishOfferTap(details?.notificationResponse?.payload);
    } catch (error) {
      debugPrint('[TripAlert] Launch details unavailable: $error');
    }
  }

  /// Shows the repeating offer notification for a data-only FCM message.
  /// Returns true only when a new notification was shown (false for a
  /// duplicate or a non-offer payload).
  static Future<bool> showTripOffer(RemoteMessage message) async {
    if (kIsWeb) return false;
    final route = resolveTripNotification(message.data);
    final orderId = route.orderId;
    if (route.target != TripNotificationTarget.offer || orderId == null) {
      return false;
    }

    await initialize();
    final durationSeconds = _durationSeconds(message.data);
    if (await _wasShown(orderId, durationSeconds)) {
      // A duplicate push for the same offer must not restart the insistent
      // alert; the first notification is still within its window.
      return false;
    }

    final data = message.data;
    final title = data['title']?.toString() ?? 'طلب جديد متاح';
    final body = data['body']?.toString() ?? 'لديك طلب جديد قريب منك.';
    final id = tripAlertNotificationId(orderId);

    final details = NotificationDetails(
      android: AndroidNotificationDetails(
        tripAlertChannelId,
        _tripAlertChannelName,
        channelDescription: _tripAlertChannelDescription,
        importance: Importance.max,
        priority: Priority.max,
        playSound: true,
        sound: const RawResourceAndroidNotificationSound('trip_alert_sound'),
        enableVibration: true,
        vibrationPattern: Int64List.fromList([0, 500, 200, 500]),
        // FLAG_INSISTENT: repeat the channel sound until the notification is
        // cancelled or `timeoutAfter` elapses (the offer window).
        additionalFlags: Int32List.fromList([4]),
        timeoutAfter: durationSeconds * 1000,
        autoCancel: true,
        onlyAlertOnce: true,
        ongoing: false,
        category: AndroidNotificationCategory.alarm,
        visibility: NotificationVisibility.public,
        // Full-screen intents are restricted to calling/alarm apps on
        // Android 14+ and Play policy. This app intentionally does not use
        // one; the MAX channel plus FLAG_INSISTENT is the compliant path.
        fullScreenIntent: false,
      ),
      iOS: const DarwinNotificationDetails(
        presentAlert: true,
        presentBadge: true,
        presentSound: true,
        interruptionLevel: InterruptionLevel.timeSensitive,
      ),
    );

    try {
      await _plugin.show(
        id: id,
        title: title,
        body: body,
        notificationDetails: details,
        payload: jsonEncode(data),
      );
      await _markShown(orderId);
      return true;
    } catch (error) {
      debugPrint('[TripAlert] Could not show local notification: $error');
      return false;
    }
  }

  /// Removes the local notification for an order (accepted, skipped, expired,
  /// cancelled, or after the app opened).
  static Future<void> cancelTripOffer(String orderId) async {
    if (kIsWeb) return;
    await initialize();
    try {
      await _plugin.cancel(id: tripAlertNotificationId(orderId));
    } catch (error) {
      debugPrint('[TripAlert] Could not cancel local notification: $error');
    }
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.remove('$_shownKeyPrefix$orderId');
    } catch (_) {
      // Dedupe state is an optimisation; a stale key expires by time anyway.
    }
  }

  /// Clears every offer notification left from a previous session. Called when
  /// the app opens/resumes: the in-app UI takes over the alert from there.
  static Future<void> cancelAllTripAlerts() async {
    if (kIsWeb) return;
    await initialize();
    try {
      final prefs = await SharedPreferences.getInstance();
      final keys = prefs
          .getKeys()
          .where((key) => key.startsWith(_shownKeyPrefix))
          .toList();
      for (final key in keys) {
        final orderId = key.substring(_shownKeyPrefix.length);
        if (orderId.isEmpty) continue;
        await _plugin.cancel(id: tripAlertNotificationId(orderId));
        await prefs.remove(key);
      }
    } catch (error) {
      debugPrint('[TripAlert] Could not clear old notifications: $error');
    }
  }

  static void _onResponse(NotificationResponse response) {
    _publishOfferTap(response.payload);
  }

  static void _publishOfferTap(String? payload) {
    final data = _decodePayload(payload);
    if (data == null) return;
    final orderId = data['orderId']?.toString();
    if (data['type'] == 'trip_alert' && orderId != null && orderId.isNotEmpty) {
      initialTripOfferId.value = orderId;
    }
  }

  static Map<String, dynamic>? _decodePayload(String? payload) {
    if (payload == null || payload.isEmpty) return null;
    try {
      final decoded = jsonDecode(payload);
      return decoded is Map ? Map<String, dynamic>.from(decoded) : null;
    } catch (_) {
      return null;
    }
  }

  static int _durationSeconds(Map<String, dynamic> data) {
    final parsed = int.tryParse(data['offerDurationSeconds']?.toString() ?? '');
    if (parsed == null) return _defaultOfferDurationSeconds;
    return parsed.clamp(1, 300);
  }

  static Future<bool> _wasShown(String orderId, int durationSeconds) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final shownAt = prefs.getInt('$_shownKeyPrefix$orderId');
      if (shownAt == null) return false;
      final age = DateTime.now().millisecondsSinceEpoch - shownAt;
      return age >= 0 && age < durationSeconds * 1000;
    } catch (_) {
      return false;
    }
  }

  static Future<void> _markShown(String orderId) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setInt(
        '$_shownKeyPrefix$orderId',
        DateTime.now().millisecondsSinceEpoch,
      );
    } catch (_) {
      // Without the marker a duplicate push may re-alert once; the
      // notification id still prevents a second visible entry.
    }
  }
}
