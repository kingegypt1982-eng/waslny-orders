import 'dart:async';

import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart' show kIsWeb, visibleForTesting;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:latlong2/latlong.dart';
import 'package:go_router/go_router.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'core/api_client.dart';
import 'core/app_update.dart';
import 'core/app_settings_service.dart';
import 'core/captain_documents.dart';
import 'core/captain_profile.dart';
import 'core/chat_config.dart';
import 'core/fcm_service.dart';
import 'core/firebase_bootstrap.dart';
import 'core/map_diagnostics.dart';
import 'core/route_payload.dart';
import 'core/sos_service.dart';
import 'core/texts.dart';
import 'core/trip_alert_event_log.dart';
import 'core/trip_alert_feedback.dart';
import 'core/trip_local_notifications.dart';
import 'core/trip_notification_route.dart';
import 'core/trip_offer_focus.dart';
import 'screens.dart';
import 'screens/achievements_screen.dart';
import 'screens/captain_availability_screen.dart';
import 'screens/captain_my_documents_screen.dart';
import 'screens/captain_start_screen.dart';
import 'screens/captain_trip_screen.dart';
import 'screens/chat_screen.dart';
import 'screens/history_screen.dart';
import 'screens/notifications_screen.dart';
import 'screens/rating_screen.dart';
import 'screens/tracking_screen.dart';
import 'screens/order_review_screen.dart';
import 'screens/payment_redirect_screen.dart';
import 'screens/register_screen.dart';
import 'screens/route_fallback_screen.dart';
import 'screens/reset_password_screen.dart';
import 'screens/splash_screen.dart';
import 'screens/support_screen.dart';
import 'widgets/map_error_boundary.dart';

final _fcmMessengerKey = GlobalKey<ScaffoldMessengerState>();
final _rootNavigatorKey = GlobalKey<NavigatorState>();
final fcmPermissionRequest = ValueNotifier<Completer<bool>?>(null);
bool _fcmPromptShown = false;

bool _appStarted = false;
bool _fatalShown = false;

void bootstrap() {
  // A simple Arabic error screen instead of a white page only for startup
  // crashes. Once the first frame is up, a map/tile/route error must stay
  // local: replacing the whole app for every FlutterError is what surfaced
  // "حدث خطأ أثناء تشغيل التطبيق" when a map was opened.
  // Binding initialization must happen in the same zone that calls runApp.
  runZonedGuarded(
    () async {
      WidgetsFlutterBinding.ensureInitialized();
      FlutterError.onError = (details) {
        FlutterError.presentError(details);
        unawaited(
          MapDiagnostics.record(
            category: MapDiagnosticCategory.frame,
            message: 'framework_error',
            error: details.exception,
            stack: details.stack,
          ),
        );
        // A mounted map screen owns the failure and shows a retry card.
        if (MapErrorBoundary.handleFrameworkError(details)) return;
        if (_appStarted) return;
        _showFatalScreen();
      };
      // Errors outside a zone (platform channel callbacks) used to terminate the
      // process. Record them and only fail the app during startup.
      WidgetsBinding.instance.platformDispatcher.onError = (error, stack) {
        unawaited(
          MapDiagnostics.record(
            category: MapDiagnosticCategory.frame,
            message: 'uncaught_platform_error',
            error: error,
            stack: stack,
          ),
        );
        if (!_appStarted) _showFatalScreen();
        return true;
      };
      // The default red/grey error widget is replaced by a neutral Arabic card.
      // Local map boundaries provide their own retry button.
      ErrorWidget.builder = (details) => const AppErrorPlaceholder();

      final preferences = await SharedPreferences.getInstance();
      appLanguage.value = preferences.getString('app_language') == 'en'
          ? 'en'
          : 'ar';

      // The UI is drawn first; Firebase (when enabled) is initialized later,
      // off the startup path, with its own timeout.
      runApp(
        ProviderScope(
          overrides: [preferencesProvider.overrideWithValue(preferences)],
          child: const WasalnyApp(),
        ),
      );
      WidgetsBinding.instance.addPostFrameCallback((_) => _appStarted = true);

      if (kChatEnabled) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          unawaited(initializeChatFirebase());
        });
      }

      // Capture a notification tap that launched a terminated app before
      // any captain login, so the route survives until sign-in.
      if (kFcmEnabled && !kIsWeb) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          unawaited(readInitialTripMessageOnStartup());
        });
      }
    },
    (error, stack) {
      unawaited(
        MapDiagnostics.record(
          category: MapDiagnosticCategory.frame,
          message: 'uncaught_async_error',
          error: error,
          stack: stack,
        ),
      );
      if (!_appStarted) _showFatalScreen();
    },
  );
}

void _showFatalScreen() {
  if (_fatalShown) return;
  _fatalShown = true;
  runApp(
    const Directionality(
      textDirection: TextDirection.rtl,
      child: MaterialApp(
        home: Scaffold(
          body: Center(
            child: Padding(
              padding: EdgeInsets.all(24),
              child: Text(
                'حدث خطأ أثناء تشغيل التطبيق. أعد المحاولة لاحقًا.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 18),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

/// Route prefixes that require a signed-in user. Public entry points
/// (`/splash`, `/auth`, `/register`, `/reset-password`, `/captain-start`,
/// `/payment-redirect`, `/`) stay reachable for deep links and welcome pages.
const _protectedRoutePrefixes = <String>[
  '/new-order',
  '/order-review',
  '/captain/availability',
  '/captain/trip',
  '/chat',
  '/track',
  '/rate',
  '/wallet',
  '/achievements',
  '/history',
  '/notifications',
  '/map-picker',
  '/support',
];

final routerProvider = Provider<GoRouter>((ref) {
  // `redirect` runs synchronously from GoRouter's refresh listener. Calling
  // `ref.read` there is unsafe while Riverpod is still notifying a dependency
  // change (the provider is invalidated before it rebuilds). Keep a local
  // snapshot instead; `listen` does not make this provider dirty.
  Map<String, dynamic>? session;
  ref.listen(sessionProvider, (_, next) => session = next);
  session = ref.read(sessionProvider);

  final router = GoRouter(
    navigatorKey: _rootNavigatorKey,
    initialLocation: '/splash',
    refreshListenable: ref.read(authRevisionProvider),
    redirect: (context, state) {
      if (session != null) return null;
      final path = state.uri.path;
      if (_protectedRoutePrefixes.any(path.startsWith)) return '/auth';
      return null;
    },
    routes: [
      GoRoute(
        path: '/splash',
        builder: (context, state) => const SplashScreen(),
      ),
      GoRoute(
        path: '/',
        builder: (context, state) =>
            HomeGate(initialTab: state.uri.queryParameters['tab']),
      ),
      GoRoute(
        path: '/auth',
        builder: (context, state) {
          final role = state.uri.queryParameters['role']?.toUpperCase();
          return AuthScreen(
            register: state.uri.queryParameters['mode'] == 'register',
            role: role == 'CLIENT' || role == 'CAPTAIN' ? role : null,
          );
        },
      ),
      GoRoute(
        path: '/register',
        builder: (context, state) => RegisterScreen(
          initialRole: state.uri.queryParameters['role'] == 'CAPTAIN'
              ? AccountType.captain
              : AccountType.client,
        ),
      ),
      GoRoute(
        path: '/reset-password',
        builder: (context, state) => ResetPasswordScreen(
          token: state.uri.queryParameters['token'] ?? '',
        ),
      ),
      GoRoute(
        path: '/new-order',
        builder: (context, state) {
          final extra = state.extra;
          final category =
              state.uri.queryParameters['category'] ??
              (extra is Map ? extra['category'] : null);
          final pickup = extra is Map ? extra['pickup'] : null;
          final delivery = extra is Map ? extra['delivery'] : null;
          final pickupLabel = extra is Map ? extra['pickupLabel'] : null;
          final deliveryLabel = extra is Map ? extra['deliveryLabel'] : null;
          return CreateOrderScreen(
            initialCategory: category is String ? category : null,
            initialPickup: pickup is LatLng ? pickup : null,
            initialPickupLabel: pickupLabel is String ? pickupLabel : null,
            initialDelivery: delivery is LatLng ? delivery : null,
            initialDeliveryLabel: deliveryLabel is String
                ? deliveryLabel
                : null,
          );
        },
      ),
      GoRoute(
        path: '/order-review',
        builder: (context, state) {
          final extra = state.extra;
          final payload =
              decodeRoutePayload(state.uri.queryParameters['payload']) ??
              (extra is Map ? Map<String, dynamic>.from(extra) : null);
          final orderData = payload?['orderData'];
          final quote = payload?['quote'];
          if (orderData is! Map || quote is! Map) {
            return const RouteFallbackScreen(target: '/new-order');
          }
          return OrderReviewScreen(
            orderData: Map<String, dynamic>.from(orderData),
            quote: Map<String, dynamic>.from(quote),
          );
        },
      ),
      GoRoute(
        path: '/captain-start',
        builder: (context, state) => const CaptainStartScreen(),
      ),
      GoRoute(
        path: '/captain-documents',
        builder: (context, state) => const CaptainDocumentsScreen(),
      ),
      GoRoute(
        path: '/captain/documents',
        builder: (context, state) => const CaptainMyDocumentsScreen(),
      ),
      GoRoute(
        path: '/captain/availability',
        builder: (context, state) => const CaptainAvailabilityScreen(),
      ),
      GoRoute(
        path: '/captain/trip/:id',
        builder: (context, state) =>
            CaptainTripScreen(orderId: state.pathParameters['id']!),
      ),
      GoRoute(
        path: '/map-picker',
        builder: (context, state) => MapPickerScreen(
          title: state.uri.queryParameters['title'] ?? 'اختيار الموقع',
        ),
      ),
      GoRoute(
        path: '/track/:id',
        builder: (context, state) =>
            TrackingScreen(orderId: state.pathParameters['id']!),
      ),
      GoRoute(
        path: '/rate/:id',
        builder: (context, state) =>
            RatingScreen(orderId: state.pathParameters['id']!),
      ),
      if (kChatEnabled)
        GoRoute(
          path: '/chat/:orderId',
          builder: (context, state) {
            final extra = state.extra is Map ? state.extra as Map : const {};
            return ChatScreen(
              orderId: state.pathParameters['orderId']!,
              counterpartId: extra['counterpartId']?.toString() ?? '',
              counterpartRole: extra['counterpartRole']?.toString() ?? '',
              counterpartName: extra['counterpartName']?.toString() ?? '',
            );
          },
        ),
      GoRoute(
        path: '/wallet',
        builder: (context, state) => const WalletScreen(),
      ),
      GoRoute(
        path: '/achievements',
        builder: (context, state) => const AchievementsScreen(),
      ),
      GoRoute(
        path: '/history',
        builder: (context, state) => const HistoryScreen(),
      ),
      GoRoute(
        path: '/payment-redirect',
        builder: (context, state) => const PaymentRedirectScreen(),
      ),
      GoRoute(
        path: '/notifications',
        builder: (context, state) => const NotificationsScreen(),
      ),
      GoRoute(
        path: '/support',
        builder: (context, state) => const SupportScreen(),
      ),
      GoRoute(
        path: '/support/new',
        builder: (context, state) => const SupportCreateScreen(),
      ),
      GoRoute(
        path: '/support/:id',
        builder: (context, state) =>
            SupportConversationScreen(ticketId: state.pathParameters['id']!),
      ),
    ],
  );
  return router;
});

/// Explains why the user needs notifications before asking the OS permission.
/// Declining only disables chat/push; NestJS login, orders and wallet still work.
/// When the OS denies the request, a second Arabic dialog points to the app
/// settings so the permission can be re-enabled without reinstalling.
Future<void> prepareFcmForUser(WidgetRef ref, BuildContext? context) async {
  if (!kFcmEnabled || kIsWeb || _fcmPromptShown) return;
  _fcmPromptShown = true;
  final completer = Completer<bool>();
  fcmPermissionRequest.value = completer;
  final accepted = await completer.future;
  fcmPermissionRequest.value = null;
  if (!accepted) return;
  final fcm = ref.read(fcmServiceProvider);
  final granted = await fcm.initialize();
  if (!granted) {
    if (context != null && context.mounted) {
      await _showNotificationDeniedDialog(context);
    }
    return;
  }
  await fcm.registerTokenOnLogin();
}

Future<void> _showNotificationDeniedDialog(BuildContext context) async {
  final openSettings = await showDialog<bool>(
    context: context,
    builder: (dialogContext) => Directionality(
      textDirection: TextDirection.rtl,
      child: AlertDialog(
        title: Text(
          tr(ar: 'الإشعارات غير مفعّلة', en: 'Notifications are off'),
          style: const TextStyle(fontWeight: FontWeight.w800),
        ),
        content: Text(
          tr(
            ar: 'لن تصلك إشعارات الطلبات وردود الدعم حتى تفعّل الإشعارات من إعدادات التطبيق.',
            en: 'Order alerts and support replies will not arrive until you enable notifications in the app settings.',
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: Text(tr(ar: 'لاحقاً', en: 'Later')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: Text(tr(ar: 'فتح إعدادات التطبيق', en: 'Open app settings')),
          ),
        ],
      ),
    ),
  );
  if (openSettings == true) {
    await AppSettingsService.openAppSettings();
  }
}

/// Routes a tapped trip notification using its `orderId`. If no captain is
/// signed in yet, the order id stays queued until the session appears.
void _consumeTripNavigation(WidgetRef ref, GoRouter router) {
  final session = ref.read(sessionProvider);
  final fromTap = ref
      .read(fcmServiceProvider)
      .consumePendingNavigation()?['orderId']
      ?.toString();
  if (fromTap != null && fromTap.isNotEmpty) {
    initialTripOrderId.value = fromTap;
  }
  final orderId = initialTripOrderId.value;
  if (orderId == null || orderId.isEmpty) return;
  // Keep the tap until login; it is cleared only after a successful route.
  if (session == null) return;
  initialTripOrderId.value = null;
  router.go('/captain/trip/$orderId');
}

/// Routes a tapped *new-offer* notification to the captain home and asks the
/// availability view to highlight that offer card. The trip route is never
/// opened here because the order is not assigned to this captain yet.
void _consumeTripOfferNavigation(WidgetRef ref, GoRouter router) {
  final session = ref.read(sessionProvider);
  final fromTap = ref.read(fcmServiceProvider).consumePendingOfferNavigation();
  if (fromTap != null && fromTap.isNotEmpty) {
    initialTripOfferId.value = fromTap;
  }
  final orderId = initialTripOfferId.value;
  if (orderId == null || orderId.isEmpty) return;
  if (session == null) return;
  initialTripOfferId.value = null;
  ref.read(tripOfferFocusProvider.notifier).state = orderId;
  // Tapping the local notification means the captain is looking at the app:
  // stop the insistent system alert before the in-app card takes over.
  unawaited(TripLocalNotifications.cancelTripOffer(orderId));
  router.go('/');
}

/// Result of starting the app-wide offer alert for a foreground message.
class ForegroundOfferAlertResult {
  const ForegroundOfferAlertResult({
    required this.orderId,
    required this.soundStarted,
    this.failure,
  });

  final String orderId;
  final bool soundStarted;
  final String? failure;
}

/// Starts the app-wide offer alert for a foreground FCM message.
///
/// Real offers and the diagnostics test both ring here with the same player,
/// duration and `trip_alerts_v2` notification window. Returns null for a
/// payload that is not an unassigned offer.
@visibleForTesting
Future<ForegroundOfferAlertResult?> startForegroundOfferAlert(
  RemoteMessage message, {
  TripAlertLoop? loop,
}) async {
  final route = resolveTripNotification(message.data);
  if (route.target != TripNotificationTarget.offer) return null;
  final isTestAlert = message.data['test']?.toString() == 'true';
  final orderId = isTestAlert ? kTripAlertTestOrderId : route.orderId;
  if (orderId == null || orderId.isEmpty) return null;
  final seconds =
      int.tryParse(message.data['offerDurationSeconds']?.toString() ?? '') ??
      30;
  final soundStarted = await (loop ?? tripAlertLoop).start(
    orderId: orderId,
    duration: Duration(seconds: seconds.clamp(1, 300)),
  );
  return ForegroundOfferAlertResult(
    orderId: orderId,
    soundStarted: soundStarted,
    failure: soundStarted ? null : 'sound_start_failed',
  );
}

/// Opens a support ticket when the user taps a "support reply" notification.
/// The ticket id is kept until sign-in, exactly like trip taps.
void _consumeSupportNavigation(WidgetRef ref, GoRouter router) {
  final session = ref.read(sessionProvider);
  final fromTap = ref.read(fcmServiceProvider).consumePendingSupportTicket();
  if (fromTap != null && fromTap.isNotEmpty) {
    initialSupportTicketId.value = fromTap;
  }
  final ticketId = initialSupportTicketId.value;
  if (ticketId == null || ticketId.isEmpty) return;
  if (session == null) return;
  initialSupportTicketId.value = null;
  router.go('/support/$ticketId');
}

/// Opens the live "my documents" screen when a captain taps an admin re-upload
/// push. The request is kept until a captain is signed in, exactly like a
/// queued trip tap, and is cleared for any non-captain session.
void _consumeCaptainDocumentsNavigation(WidgetRef ref, GoRouter router) {
  if (!initialCaptainDocumentsTap.value) return;
  final session = ref.read(sessionProvider);
  if (session == null) return;
  final isCaptain = session['role']?.toString().toUpperCase() == 'CAPTAIN';
  initialCaptainDocumentsTap.value = false;
  if (!isCaptain) return;
  router.go(captainDocumentsRoute);
}

class WasalnyApp extends ConsumerStatefulWidget {
  const WasalnyApp({super.key});

  @override
  ConsumerState<WasalnyApp> createState() => _WasalnyAppState();
}

class _WasalnyAppState extends ConsumerState<WasalnyApp>
    with WidgetsBindingObserver {
  bool _startupUpdateChecked = false;

  /// Dialogs need a context below MaterialApp. WasalnyApp itself sits above
  /// the navigator, so use the root navigator's context once it exists.
  BuildContext? get _dialogContext => _rootNavigatorKey.currentContext;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    initialSupportTicketId.addListener(_onSupportTicketQueued);
    initialCaptainDocumentsTap.addListener(_onCaptainDocumentsQueued);
  }

  /// A support reply can be tapped while the app is already running; the
  /// notifier listener opens the conversation without waiting for a rebuild.
  void _onSupportTicketQueued() {
    if (!mounted) return;
    final ticketId = initialSupportTicketId.value;
    if (ticketId == null || ticketId.isEmpty) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      _consumeSupportNavigation(ref, ref.read(routerProvider));
    });
  }

  /// A re-upload push tapped while the app is running must navigate at once;
  /// waiting for the next rebuild would drop the tap.
  void _onCaptainDocumentsQueued() {
    if (!mounted || !initialCaptainDocumentsTap.value) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      _consumeCaptainDocumentsNavigation(ref, ref.read(routerProvider));
    });
  }

  @override
  void dispose() {
    unawaited(tripAlertLoop.stopAll(reason: TripAlertStopReason.leftScreen));
    initialSupportTicketId.removeListener(_onSupportTicketQueued);
    initialCaptainDocumentsTap.removeListener(_onCaptainDocumentsQueued);
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) {
      // Never keep the in-app loop ringing behind the system UI or while the
      // app is in the background; the OS notification owns that case.
      unawaited(tripAlertLoop.stopAll(reason: TripAlertStopReason.background));
      return;
    }
    // A notification tapped to open the app has served its purpose.
    unawaited(TripLocalNotifications.cancelAllTripAlerts());
    // Best-effort only: a failed check never blocks the app.
    unawaited(
      ref.read(appUpdateServiceProvider).checkAndPrompt(_dialogContext),
    );
    unawaited(ref.read(fcmServiceProvider).registerTokenOnAppOpen());
    // An admin may have approved, suspended or rejected the account while the
    // app was in the background; re-read it so the home screen switches
    // between the approval panel and the offer feed without a restart.
    unawaited(ref.read(captainProfileProvider.notifier).refresh());
    // A queued SOS may have been waiting for connectivity; retry quietly.
    unawaited(ref.read(sosServiceProvider).retryPending());
  }

  /// Runs once after the first frame: check for an update and refresh the
  /// device token when a persisted session already exists.
  void _runStartupTasks() {
    if (_startupUpdateChecked) return;
    _startupUpdateChecked = true;
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      if (!mounted) return;
      await ref.read(appUpdateServiceProvider).checkAndPrompt(_dialogContext);
      if (!mounted) return;
      await ref.read(fcmServiceProvider).registerTokenOnAppOpen();
      if (!mounted) return;
      await ref.read(sosServiceProvider).retryPending();
    });
  }

  /// Consumes update prompts triggered by a notification tap or a foreground
  /// message. An explicit tap ignores the "later" preference for that version
  /// and prefers the download URL carried by the notification payload.
  void _consumeAppUpdatePrompt() {
    if (!mounted) return;
    final fromTap = initialAppUpdateTap.value;
    if (!fromTap) return;
    initialAppUpdateTap.value = false;
    final payload = ref.read(fcmServiceProvider).consumePendingAppUpdate();
    final downloadUrl = payload?['downloadUrl'];
    if (downloadUrl != null && downloadUrl.isNotEmpty) {
      unawaited(
        ref
            .read(appUpdateServiceProvider)
            .showFromNotification(
              _dialogContext,
              version: payload?['version'],
              downloadUrl: downloadUrl,
            ),
      );
      return;
    }
    unawaited(
      ref
          .read(appUpdateServiceProvider)
          .checkAndPrompt(_dialogContext, ignoreDismissed: true),
    );
  }

  /// firebase_messaging does not display a system notification while the app
  /// is foregrounded. New offers deliberately show no SnackBar: the app-wide
  /// sound plus the highlighted offer card (with its countdown) are the alert.
  /// Other notification types keep their tappable Arabic banner.
  Future<void> _showForegroundBanner(RemoteMessage message) async {
    final type = message.data['type']?.toString() ?? '';
    if (type == 'app_update') return; // handled by the update dialog
    if (type == 'captain_status') {
      // Account approval/suspension push: re-read the profile immediately so
      // the home screen swaps without waiting for the next poll.
      unawaited(ref.read(captainProfileProvider.notifier).refresh());
    }
    final tripRoute = resolveTripNotification(message.data);

    if (tripRoute.target == TripNotificationTarget.offer) {
      // Ring for every foreground offer, test or real, so the diagnostics
      // action and a live order use the same player and offer window. The
      // availability card starts the same loop when polling discovers the
      // order; TripAlertLoop ignores a duplicate start for the same order.
      final alert = await startForegroundOfferAlert(message);
      await TripAlertEventLog.record(
        type: type.isEmpty ? 'trip_alert' : type,
        context: 'foreground',
        localNotificationShown: false,
        soundStarted: alert?.soundStarted ?? false,
        failure: alert?.failure ?? 'offer_alert_not_started',
      );
      return;
    }

    final title =
        message.notification?.title ??
        message.data['title']?.toString() ??
        _foregroundTitle(type);
    final body =
        message.notification?.body ?? message.data['body']?.toString() ?? '';
    unawaited(
      TripAlertEventLog.record(
        type: type.isEmpty ? 'unknown' : type,
        context: 'foreground',
        localNotificationShown: false,
      ),
    );
    final messenger = _fcmMessengerKey.currentState;
    if (messenger == null) return;

    SnackBarAction? action;
    if (tripRoute.target == TripNotificationTarget.trip) {
      final orderId = tripRoute.orderId;
      if (orderId != null && orderId.isNotEmpty) {
        action = SnackBarAction(
          label: tr(ar: 'عرض الرحلة', en: 'View trip'),
          onPressed: () => initialTripOrderId.value = orderId,
        );
      }
    } else if (type == 'support_reply') {
      final ticketId = message.data['ticketId']?.toString();
      if (ticketId != null && ticketId.isNotEmpty) {
        action = SnackBarAction(
          label: tr(ar: 'فتح المحادثة', en: 'Open chat'),
          onPressed: () => initialSupportTicketId.value = ticketId,
        );
      }
    }

    messenger.hideCurrentSnackBar();
    messenger.showSnackBar(
      SnackBar(
        content: Text('$title\n$body'),
        duration: const Duration(seconds: 6),
        action: action,
      ),
    );
  }

  String _foregroundTitle(String type) => switch (type) {
    'trip_alert' => tr(ar: 'طلب جديد متاح', en: 'New trip available'),
    'trip_cancel' => tr(ar: 'تم إلغاء الطلب', en: 'Trip cancelled'),
    'support_reply' => tr(ar: 'رد جديد من الدعم', en: 'New support reply'),
    _ => tr(ar: 'إشعار جديد', en: 'New notification'),
  };

  @override
  Widget build(BuildContext context) {
    _runStartupTasks();
    final router = ref.watch(routerProvider);
    ref.listen(sessionProvider, (previous, next) {
      ref.read(authRevisionProvider).bump();
      if (!kFcmEnabled) return;
      if (previous == null && next != null) {
        final role = next['role']?.toString().toUpperCase();
        if (role == 'CAPTAIN' || role == 'CLIENT') {
          // NestJS login just completed: explain, then register the device
          // token so support replies can reach this device.
          unawaited(prepareFcmForUser(ref, _dialogContext));
        }
      } else if (previous != null && next == null) {
        // A future login should be able to ask/register again.
        _fcmPromptShown = false;
        unawaited(ref.read(fcmServiceProvider).clearTokenOnLogout());
      }
    });
    ref.listen(unauthorizedProvider, (_, _) {
      ref.read(apiClientProvider).clearSession();
      ref.read(sessionProvider.notifier).state = null;
      if (router.routeInformationProvider.value.uri.path != '/auth') {
        router.go('/auth');
      }
    });

    // Handle FCM notification navigation - must be inside build but after router is ready
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!kFcmEnabled) return;
      _consumeTripNavigation(ref, router);
      _consumeTripOfferNavigation(ref, router);
      _consumeSupportNavigation(ref, router);
      _consumeCaptainDocumentsNavigation(ref, router);
      _consumeAppUpdatePrompt();
    });

    // firebase_messaging does not raise a system notification while the app is
    // in the foreground, so surface the message as an in-app banner.
    return ValueListenableBuilder<String?>(
      valueListenable: initialTripOrderId,
      builder: (context, _, child) {
        // Re-check when a queued tap appears (startup or later login).
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (!kFcmEnabled) return;
          _consumeTripNavigation(ref, router);
          _consumeTripOfferNavigation(ref, router);
          _consumeSupportNavigation(ref, router);
          _consumeCaptainDocumentsNavigation(ref, router);
        });
        return child!;
      },
      child: ValueListenableBuilder<String?>(
        valueListenable: initialTripOfferId,
        builder: (context, _, child) {
          // A new-offer tap is queued separately and must never open the trip.
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (!kFcmEnabled) return;
            _consumeTripOfferNavigation(ref, router);
          });
          return child!;
        },
        child: ValueListenableBuilder<bool>(
          valueListenable: initialAppUpdateTap,
          builder: (context, tapped, child) {
            if (tapped) {
              WidgetsBinding.instance.addPostFrameCallback((_) {
                if (!kFcmEnabled) return;
                _consumeAppUpdatePrompt();
              });
            }
            return child!;
          },
          child: ValueListenableBuilder<Completer<bool>?>(
            valueListenable: fcmPermissionRequest,
            builder: (context, request, child) {
              if (request == null) return child!;
              return _FcmPermissionPrompt(request: request, child: child!);
            },
            child: ValueListenableBuilder<RemoteMessage?>(
              valueListenable: ref.read(fcmServiceProvider).foregroundMessage,
              builder: (context, message, child) {
                if (kFcmEnabled && message != null) {
                  WidgetsBinding.instance.addPostFrameCallback((_) {
                    unawaited(_showForegroundBanner(message));
                    // Clear so a later rebuild cannot reshow the same alert.
                    ref.read(fcmServiceProvider).foregroundMessage.value = null;
                  });
                }
                return child!;
              },
              child: ValueListenableBuilder<String>(
                valueListenable: appLanguage,
                builder: (context, language, _) => MaterialApp.router(
                  title: 'Wasalny Orders',
                  debugShowCheckedModeBanner: false,
                  scaffoldMessengerKey: _fcmMessengerKey,
                  builder: (context, child) => Directionality(
                    textDirection: language == 'ar'
                        ? TextDirection.rtl
                        : TextDirection.ltr,
                    child: child ?? const SizedBox.shrink(),
                  ),
                  theme: ThemeData(
                    useMaterial3: true,
                    colorScheme: ColorScheme.fromSeed(
                      seedColor: const Color(0xFF19785F),
                      surface: const Color(0xFFF7F8F5),
                    ),
                    scaffoldBackgroundColor: const Color(0xFFF7F8F5),
                    appBarTheme: const AppBarTheme(
                      backgroundColor: Color(0xFFF7F8F5),
                      foregroundColor: Color(0xFF22342B),
                      elevation: 0,
                    ),
                    inputDecorationTheme: InputDecorationTheme(
                      filled: true,
                      fillColor: Colors.white,
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(9),
                        borderSide: const BorderSide(color: Color(0xFFE6EBE6)),
                      ),
                      enabledBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(9),
                        borderSide: const BorderSide(color: Color(0xFFE6EBE6)),
                      ),
                      contentPadding: const EdgeInsets.symmetric(
                        horizontal: 14,
                        vertical: 13,
                      ),
                    ),
                  ),
                  routerConfig: router,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Shows a short Arabic explanation, then asks the OS for notification access.
/// Declining only disables chat/push; the rest of the app keeps working.
class _FcmPermissionPrompt extends StatefulWidget {
  const _FcmPermissionPrompt({required this.request, required this.child});
  final Completer<bool> request;
  final Widget child;

  @override
  State<_FcmPermissionPrompt> createState() => _FcmPermissionPromptState();
}

class _FcmPermissionPromptState extends State<_FcmPermissionPrompt> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      final accepted = await showDialog<bool>(
        context: context,
        builder: (dialogContext) => Directionality(
          textDirection: TextDirection.rtl,
          child: AlertDialog(
            title: const Text('إشعارات الطلبات'),
            content: const Text(
              'نحتاج إذن الإشعارات لإعلامك بالطلبات الجديدة وتحديثات الرحلات. يمكنك الرفض وسيستمر التطبيق في العمل دون إشعارات.',
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(dialogContext, false),
                child: const Text('لاحقاً'),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(dialogContext, true),
                child: const Text('سماح'),
              ),
            ],
          ),
        ),
      );
      if (!widget.request.isCompleted) {
        widget.request.complete(accepted == true);
      }
    });
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
