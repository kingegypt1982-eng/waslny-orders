import 'dart:async';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart'
    show ValueNotifier, defaultTargetPlatform, kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api_client.dart';
import 'captain_documents.dart';
import 'firebase_options.dart';
import 'trip_alert_event_log.dart';
import 'trip_alert_feedback.dart';
import 'trip_local_notifications.dart';
import 'trip_notification_route.dart';
import 'trip_offer_focus.dart';

export 'trip_offer_focus.dart' show initialTripOfferId;

final fcmServiceProvider = Provider<FcmService>((ref) => FcmService(ref));

/// Initializes Firebase on the main isolate before the FCM handler is
/// registered. Fail-soft: a missing/broken config must not block the UI.
Future<bool> initializeFcmFirebase() async {
  if (kIsWeb || !kFcmEnabled) return false;
  if (Firebase.apps.isNotEmpty) return true;
  try {
    await Firebase.initializeApp(
      options: DefaultFirebaseOptions.currentPlatform,
    ).timeout(const Duration(seconds: 5));
    return true;
  } catch (_) {
    debugPrint('[FCM] Firebase init failed; continuing without push');
    return false;
  }
}

/// Background message handler for FCM.
/// Must be a top-level function (not a class method).
@pragma('vm:entry-point')
Future<void> firebaseMessagingBackgroundHandler(RemoteMessage message) async {
  // Even in the background isolate a binding is required before any plugin.
  WidgetsFlutterBinding.ensureInitialized();
  // The background isolate has no running app instance, so Firebase must be
  // initialized here with the same options used everywhere else.
  if (Firebase.apps.isEmpty) {
    await Firebase.initializeApp(
      options: DefaultFirebaseOptions.currentPlatform,
    );
  }
  debugPrint('[FCM] Background message received: ${message.messageId}');
  // Data-only trip offers do not produce a system notification, so build one
  // here. Cancels remove the matching offer notification. Other message types
  // keep their `notification+data` payload and are shown by the OS.
  final type = message.data['type']?.toString() ?? 'unknown';
  var localNotificationShown = false;
  Object? failure;
  try {
    if (type == 'trip_alert') {
      localNotificationShown = await TripLocalNotifications.showTripOffer(
        message,
      );
    } else if (type == 'trip_cancel') {
      final orderId = message.data['orderId']?.toString();
      if (orderId != null && orderId.isNotEmpty) {
        await TripLocalNotifications.cancelTripOffer(orderId);
      }
    }
  } catch (error) {
    failure = error;
    debugPrint('[FCM] Background local notification failed: $error');
  }
  await TripAlertEventLog.record(
    type: type,
    context: 'background',
    localNotificationShown: type == 'trip_alert'
        ? localNotificationShown
        : null,
    // The background alert sound is produced by the notification channel; it
    // starts exactly when the local notification is shown.
    soundStarted: type == 'trip_alert' ? localNotificationShown : null,
    failure: failure,
  );
}

/// Order id from a notification tapped while the app was terminated. It is
/// retained until a captain is signed in, then consumed exactly once.
final ValueNotifier<String?> initialTripOrderId = ValueNotifier<String?>(null);

/// Support ticket id from a support-reply tap that launched a terminated app.
final ValueNotifier<String?> initialSupportTicketId = ValueNotifier<String?>(
  null,
);

/// Set when a captain taps an admin re-upload push. The captain is sent to the
/// live "my documents" screen instead of the registration wizard. Like other
/// queued deep links, it waits for a signed-in captain before being consumed.
final ValueNotifier<bool> initialCaptainDocumentsTap = ValueNotifier<bool>(
  false,
);

/// Set when an app-update notification launched a terminated app. The UI
/// consumes it after the first frame and shows the update dialog.
final ValueNotifier<bool> initialAppUpdateTap = ValueNotifier<bool>(false);

/// Version and download URL carried by the app-update notification. The dialog
/// prefers this over a fresh GET /app/version so the link the admin broadcast
/// is the one the user opens, even when the settings changed afterwards.
final ValueNotifier<Map<String, String>?> initialAppUpdatePayload =
    ValueNotifier<Map<String, String>?>(null);

Map<String, String> _appUpdatePayloadFrom(Map<String, dynamic> data) {
  final payload = <String, String>{};
  final version = data['version']?.toString().trim();
  final downloadUrl = data['downloadUrl']?.toString().trim();
  if (version != null && version.isNotEmpty) payload['version'] = version;
  if (downloadUrl != null && downloadUrl.isNotEmpty) {
    payload['downloadUrl'] = downloadUrl;
  }
  return payload;
}

/// Reads the tap that launched a terminated app. Called at startup, before
/// login, so the destination is not lost silently.
Future<void> readInitialTripMessageOnStartup() async {
  if (kIsWeb || !kFcmEnabled) return;
  try {
    if (Firebase.apps.isEmpty) {
      await Firebase.initializeApp(
        options: DefaultFirebaseOptions.currentPlatform,
      );
    }
    // Data-only offers are shown by our own local notification. Read a tap
    // that launched the app before clearing the stale alerts.
    await TripLocalNotifications.initialize();
    await TripLocalNotifications.handleLaunchDetails();
    await TripLocalNotifications.cancelAllTripAlerts();
    final message = await FirebaseMessaging.instance.getInitialMessage();
    final type = message?.data['type']?.toString();
    if (message != null && type != null && type.isNotEmpty) {
      await TripAlertEventLog.record(
        type: type,
        context: 'terminated',
        // A tap that launched the app means the OS rendered this message.
        localNotificationShown: type == 'trip_alert' ? true : null,
        soundStarted: type == 'trip_alert' ? true : null,
      );
    }
    if (type == 'app_update') {
      initialAppUpdatePayload.value = _appUpdatePayloadFrom(message!.data);
      initialAppUpdateTap.value = true;
      return;
    }
    if (type == 'support_reply') {
      final ticketId = message!.data['ticketId']?.toString();
      if (ticketId != null && ticketId.isNotEmpty) {
        initialSupportTicketId.value = ticketId;
      }
      return;
    }
    if (isCaptainDocumentsNotification(message!.data)) {
      initialCaptainDocumentsTap.value = true;
      return;
    }
    if (type != 'trip_alert' &&
        type != 'trip_cancel' &&
        type != 'trip_update') {
      return;
    }
    final route = resolveTripNotification(message.data);
    if (route.target == TripNotificationTarget.offer) {
      initialTripOfferId.value = route.orderId;
    } else if (route.target == TripNotificationTarget.trip) {
      initialTripOrderId.value = route.orderId;
    }
  } catch (_) {
    // A notification must never break startup; keep state unchanged.
  }
}

class FcmService {
  final Ref _ref;
  StreamSubscription<RemoteMessage>? _foregroundSubscription;
  StreamSubscription<RemoteMessage>? _backgroundSubscription;
  StreamSubscription<String>? _tokenRefreshSubscription;

  /// Pending navigation data from notification tap (for terminated state)
  Map<String, dynamic>? _pendingNavigation;

  /// Pending *new-offer* order id from a notification tap. It is kept separate
  /// from [_pendingNavigation] because it opens the home feed, not the trip.
  String? _pendingOfferOrderId;

  /// Pending support ticket from a tapped support-reply notification.
  String? _pendingSupportTicket;

  /// Latest foreground message, surfaced as an in-app banner by WasalnyApp
  /// because firebase_messaging does not show a system notification while the
  /// app is in the foreground.
  final ValueNotifier<RemoteMessage?> foregroundMessage = ValueNotifier(null);

  bool _handlersReady = false;
  bool _permissionRequested = false;
  bool _authorized = false;

  FcmService(this._ref);

  /// Initializes Firebase and installs the FCM handlers.
  ///
  /// Returns true when notifications are authorized, false otherwise (web,
  /// disabled, denied, or error). Pass [askPermission] as false on an ordinary
  /// app open so the OS prompt is only shown after the in-app rationale.
  Future<bool> initialize({bool askPermission = true}) async {
    if (kIsWeb || !kFcmEnabled) return false;

    try {
      // Ensure Firebase is initialized first
      if (Firebase.apps.isEmpty) {
        await Firebase.initializeApp(
          options: DefaultFirebaseOptions.currentPlatform,
        );
      }

      final messaging = FirebaseMessaging.instance;

      // Install message/token-refresh handlers before asking for permission.
      // A persisted session skips the login prompt, and without this the app
      // would never hear `onTokenRefresh` after a cold start.
      await _setupMessageHandlers();

      // Request permissions (iOS/Android 13+). Ask only once per process so a
      // resumed app does not repeatedly trigger the OS prompt.
      if (askPermission && !_permissionRequested) {
        _permissionRequested = true;
        final settings = await messaging.requestPermission(
          alert: true,
          badge: true,
          sound: true,
          provisional: false,
        );
        _authorized = _isAuthorized(settings.authorizationStatus);
      }

      if (!askPermission) {
        // Read the current OS state instead of assuming "not authorized":
        // a persisted session opens without the prompt, but the permission
        // may already have been granted on a previous run.
        final settings = await messaging.getNotificationSettings();
        _authorized = _isAuthorized(settings.authorizationStatus);
        return _authorized;
      }
      if (!_authorized) {
        debugPrint('[FCM] Notification permission not granted');
        return false;
      }
      debugPrint('[FCM] Initialized successfully');
      return true;
    } catch (error, stack) {
      debugPrint('[FCM] Initialization failed: $error');
      debugPrint('[FCM] Stack: $stack');
      return false;
    }
  }

  bool _isAuthorized(AuthorizationStatus status) =>
      status == AuthorizationStatus.authorized ||
      status == AuthorizationStatus.provisional;

  /// Current OS notification permission. Null on web, when FCM is disabled, or
  /// before Firebase is initialized (the app initializes it at startup/login).
  Future<AuthorizationStatus?> notificationPermissionStatus() async {
    if (kIsWeb || !kFcmEnabled || Firebase.apps.isEmpty) return null;
    try {
      final settings = await FirebaseMessaging.instance
          .getNotificationSettings();
      return settings.authorizationStatus;
    } catch (_) {
      return null;
    }
  }

  Future<void> _setupMessageHandlers() async {
    if (_handlersReady) return;

    // Foreground messages
    _foregroundSubscription = FirebaseMessaging.onMessage.listen((message) {
      debugPrint('[FCM] Foreground message: ${message.messageId}');
      // firebase_messaging does not display a system notification for
      // foreground messages; expose it so the UI can show a banner.
      // App-update messages use the update dialog instead of a banner.
      if (message.data['type'] != 'app_update') {
        foregroundMessage.value = message;
      }
      _handleMessage(message, foreground: true);
    });

    // Background messages (app in background, user taps notification)
    _backgroundSubscription = FirebaseMessaging.onMessageOpenedApp.listen((
      message,
    ) {
      debugPrint('[FCM] Background message tapped: ${message.messageId}');
      _handleMessage(message);
    });

    // Terminated taps are handled at startup by readInitialTripMessageOnStartup().
    // Token refresh handling - automatically re-register when token changes
    _tokenRefreshSubscription = FirebaseMessaging.instance.onTokenRefresh
        .listen((token) {
          // Never log the token itself; it is a credential for this device.
          debugPrint('[FCM] Token refreshed, re-registering');
          _registerTokenWithServer(token);
        });
    _handlersReady = true;
  }

  /// Handle navigation when a notification is received.
  ///
  /// [foreground] is true for `onMessage` (the app is visible), where nothing
  /// should navigate until the user taps the in-app banner. Background and
  /// terminated taps use the default and queue their destination immediately.
  void _handleMessage(RemoteMessage message, {bool foreground = false}) {
    final data = message.data;
    final tripRoute = resolveTripNotification(data);

    if (tripRoute.target != TripNotificationTarget.none) {
      final orderId = tripRoute.orderId;
      final reference = data['reference']?.toString();

      debugPrint(
        '[FCM] Trip notification type=${data['type']} target=${tripRoute.target.name} '
        'order=$orderId ($reference)',
      );

      if (!foreground) {
        if (tripRoute.target == TripNotificationTarget.offer) {
          // A new offer is not assigned to this captain yet; opening the trip
          // route would answer 403. Queue the home feed instead.
          _pendingOfferOrderId = orderId;
          if (orderId != null && orderId.isNotEmpty) {
            initialTripOfferId.value = orderId;
          }
        } else {
          // An accepted/active trip or a cancel/update for it: the trip screen
          // shows the live state and handles the cancelled state.
          _pendingNavigation = {'orderId': orderId, 'reference': reference};
          if (orderId != null && orderId.isNotEmpty) {
            initialTripOrderId.value = orderId;
          }
        }
      }
    }

    // A cancel (or a status update that cancels) must silence any offer alert
    // immediately, even before the next feed poll removes the card.
    if (data['type'] == 'trip_cancel' ||
        (data['type'] == 'trip_update' &&
            data['status']?.toString().toUpperCase() == 'CANCELLED')) {
      final orderId = data['orderId']?.toString();
      if (orderId != null && orderId.isNotEmpty) {
        tripAlertStopEvent.value = TripAlertStopEvent(
          orderId,
          TripAlertStopReason.cancelled,
        );
        unawaited(TripLocalNotifications.cancelTripOffer(orderId));
      }
    }

    // An admin app-update broadcast opens the same update dialog as the
    // startup check. The ValueNotifier lets the app react even when this tap
    // arrives while the app is already running.
    if (data['type'] == 'app_update') {
      debugPrint('[FCM] App update notification tapped');
      initialAppUpdatePayload.value = _appUpdatePayloadFrom(data);
      initialAppUpdateTap.value = true;
    }

    // A support reply deep-links straight into that ticket's conversation.
    if (data['type'] == 'support_reply') {
      final ticketId = data['ticketId']?.toString();
      if (ticketId != null && ticketId.isNotEmpty) {
        debugPrint('[FCM] Support reply for ticket: $ticketId');
        if (!foreground) {
          _pendingSupportTicket = ticketId;
          // Wake the app immediately; the listener in WasalnyApp opens the
          // conversation even when the tap arrives while the app is running.
          initialSupportTicketId.value = ticketId;
        }
      }
    }

    // A re-upload request is tapped from the system notification; send the
    // captain to the live documents screen, not the registration wizard.
    if (!foreground && isCaptainDocumentsNotification(data)) {
      debugPrint('[FCM] Captain document re-upload tap');
      initialCaptainDocumentsTap.value = true;
    }
  }

  /// Returns the pending navigation data and clears it
  Map<String, dynamic>? consumePendingNavigation() {
    final data = _pendingNavigation;
    _pendingNavigation = null;
    return data;
  }

  /// Returns the pending new-offer order id and clears it.
  String? consumePendingOfferNavigation() {
    final orderId = _pendingOfferOrderId;
    _pendingOfferOrderId = null;
    return orderId;
  }

  /// Returns the ticket id from a tapped support-reply notification.
  String? consumePendingSupportTicket() {
    final ticketId = _pendingSupportTicket;
    _pendingSupportTicket = null;
    return ticketId;
  }

  /// Version/download URL from a tapped app-update notification, if any.
  Map<String, String>? consumePendingAppUpdate() {
    final payload = initialAppUpdatePayload.value;
    initialAppUpdatePayload.value = null;
    return payload;
  }

  /// Registers a new FCM token with the backend
  Future<void> _registerTokenWithServer(String token) async {
    // A refresh can fire while the user is signed out; posting without a
    // session would only produce a 401 and clear an unrelated stored session.
    if (_ref.read(sessionProvider) == null) return;
    try {
      final apiClient = _ref.read(apiClientProvider);
      await apiClient.post(
        '/notifications/device-token',
        data: {'token': token, 'platform': _platformName},
      );
      debugPrint('[FCM] Token registered with backend');
    } catch (error) {
      debugPrint('[FCM] Failed to register new token: $error');
    }
  }

  String get _platformName =>
      kIsWeb ? 'web' : defaultTargetPlatform.name.toLowerCase();

  Future<void> _registerToken() async {
    try {
      // App-open registration can run before the deferred Firebase bootstrap;
      // initialize here so a persisted session still refreshes its token.
      if (Firebase.apps.isEmpty) {
        await Firebase.initializeApp(
          options: DefaultFirebaseOptions.currentPlatform,
        );
      }
      final token = await FirebaseMessaging.instance.getToken();
      if (token == null) return;

      // Send token to backend
      final apiClient = _ref.read(apiClientProvider);
      await apiClient.post(
        '/notifications/device-token',
        data: {'token': token, 'platform': _platformName},
      );
      debugPrint('[FCM] Token registered with backend');
    } catch (error) {
      debugPrint('[FCM] Failed to register token with backend: $error');
    }
  }

  /// True when this device's current token is stored for the signed-in user.
  /// Null means the check itself failed (offline, no session, web, FCM off).
  Future<bool?> isTokenRegisteredOnServer() async {
    if (kIsWeb || !kFcmEnabled) return null;
    if (_ref.read(sessionProvider) == null) return null;
    // Do not initialize Firebase from a diagnostic read: in widget tests and
    // before the startup bootstrap this would block on a platform channel.
    if (Firebase.apps.isEmpty) return null;
    try {
      final token = await FirebaseMessaging.instance.getToken();
      if (token == null || token.isEmpty) return false;
      final data = await _ref
          .read(apiClientProvider)
          .post('/notifications/device-token/status', data: {'token': token});
      return data['registered'] == true;
    } catch (error) {
      debugPrint('[FCM] Could not verify token registration: $error');
      return null;
    }
  }

  /// Call this when the captain logs in to register their token.
  Future<void> registerTokenOnLogin() async {
    await _registerToken();
  }

  /// Called when the app opens with a persisted session. Re-registering keeps
  /// `lastSeenAt` fresh and recovers a token that was deleted server-side (for
  /// example because a previous push reported it as unregistered).
  Future<void> registerTokenOnAppOpen() async {
    if (kIsWeb || !kFcmEnabled) return;
    final session = _ref.read(sessionProvider);
    if (session == null) return;
    final role = session['role']?.toString().toUpperCase();
    if (role != 'CAPTAIN' && role != 'CLIENT') return;
    // A cold start with a persisted session never goes through
    // prepareFcmForUser(), so initialize here as well: it installs the
    // onTokenRefresh listener. Do not ask for OS permission here; that stays
    // behind the in-app rationale shown after a successful login.
    await initialize(askPermission: false);
    await _registerToken();
  }

  /// Call this when the captain logs out to clear their token. The current
  /// token is sent so only this device is removed; other devices stay signed in
  /// with their own tokens.
  Future<void> clearTokenOnLogout() async {
    if (kIsWeb || !kFcmEnabled) return;

    try {
      String? token;
      try {
        token = await FirebaseMessaging.instance.getToken();
      } catch (_) {
        token = null;
      }
      final apiClient = _ref.read(apiClientProvider);
      await apiClient.post(
        '/notifications/device-token/clear',
        data: token == null ? {} : {'token': token},
      );
      debugPrint('[FCM] Token cleared on backend');
    } catch (error) {
      debugPrint('[FCM] Failed to clear token on backend: $error');
    }
  }

  void dispose() {
    _foregroundSubscription?.cancel();
    _backgroundSubscription?.cancel();
    _tokenRefreshSubscription?.cancel();
    foregroundMessage.dispose();
  }
}

/// Configuration flag for FCM. Enabled by default on native builds; pass
/// `--dart-define=FCM_ENABLED=false` to opt out (e.g. web/CI).
const bool kFcmEnabled = bool.fromEnvironment(
  'FCM_ENABLED',
  defaultValue: true,
);
