import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:package_info_plus/package_info_plus.dart';

import 'package:wasalny_orders/app.dart';
import 'package:wasalny_orders/core/api_client.dart';
import 'package:wasalny_orders/core/fcm_service.dart';
import 'package:wasalny_orders/core/post_login_route.dart';
import 'package:wasalny_orders/core/texts.dart';
import 'package:wasalny_orders/core/trip_offer_focus.dart';
import 'package:wasalny_orders/screens.dart';
import 'package:wasalny_orders/screens/achievements_screen.dart';
import 'package:wasalny_orders/screens/captain_trip_screen.dart';
import 'package:wasalny_orders/screens/history_screen.dart';
import 'package:wasalny_orders/screens/profile_screen.dart';

/// Step 2: the captain's second tab is Achievements instead of the order
/// history, the profile gains a Trip history tile on `/history`, and neither
/// change may disturb active-trip restore or notification navigation.
void main() {
  // AppUpdateService asks the platform for the version on startup; without a
  // mock the test channel never answers and leaves its 3s timeout pending.
  PackageInfo.setMockInitialValues(
    appName: 'Wasalny Orders',
    packageName: 'com.wasalny.orders',
    version: '1.0.5',
    buildNumber: '7',
    buildSignature: '',
  );
  setUp(() => appLanguage.value = 'ar');

  testWidgets('captain bottom nav replaces Trips with Achievements', (
    tester,
  ) async {
    final api = _Step2Api(await _preferences(role: 'CAPTAIN'));
    final router = _shellRouter();
    addTearDown(router.dispose);
    await _pumpShell(tester, api, router);

    expect(_tabLabels(tester), ['الرئيسية', 'إنجازاتي', 'المحفظة', 'الملف']);
    expect(find.byType(AchievementsScreen), findsNothing);
    expect(find.byType(HistoryScreen), findsNothing);

    await tester.tap(
      find.descendant(
        of: find.byType(NavigationBar),
        matching: find.text('إنجازاتي'),
      ),
    );
    await tester.pumpAndSettle();

    expect(
      tester.widget<NavigationBar>(find.byType(NavigationBar)).selectedIndex,
      1,
    );
    expect(find.byType(AchievementsScreen), findsOneWidget);
    expect(find.byType(HistoryScreen), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('client bottom nav keeps its three tabs', (tester) async {
    final api = _Step2Api(await _preferences(role: 'CLIENT'));
    final router = _shellRouter(
      user: {'id': 'u1', 'name': 'Karim', 'role': 'CLIENT'},
    );
    addTearDown(router.dispose);
    await _pumpShell(tester, api, router);

    expect(_tabLabels(tester), ['الرئيسية', 'طلباتي', 'الملف']);
    expect(tester.takeException(), isNull);
  });

  test('relaunch restore still lands on the active trip', () async {
    final api = _Step2Api(
      await _preferences(role: 'CAPTAIN'),
      profile: {'status': 'ACTIVE'},
      orders: [
        {'id': 'done-1', 'status': 'COMPLETED'},
        {'id': 'live-9', 'status': 'ON_THE_WAY'},
      ],
    );
    expect(
      await resolveLandingRoute(api, {'role': 'CAPTAIN'}),
      '/captain/trip/live-9',
    );
  });

  testWidgets('a queued trip-notification tap still opens the trip screen', (
    tester,
  ) async {
    final preferences = await _preferences(role: 'CAPTAIN');
    final api = _Step2Api(
      preferences,
      profile: {'status': 'PENDING'},
      tripOrder: _tripOrder(),
    );
    final container = ProviderContainer(
      overrides: [
        preferencesProvider.overrideWithValue(preferences),
        apiClientProvider.overrideWithValue(api),
      ],
    );
    var disposed = false;
    void disposeContainer() {
      if (disposed) return;
      disposed = true;
      container.dispose();
    }

    addTearDown(disposeContainer);
    final router = container.read(routerProvider);
    router.go('/');
    // Simulates FCM's `onMessageOpenedApp` queueing an order id while the
    // captain sits on the (new) home shell.
    initialTripOrderId.value = 'live-9';
    addTearDown(() => initialTripOrderId.value = null);

    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: const WasalnyApp(),
      ),
    );
    // Frame 1 builds HomeShell; its post-frame hook consumes the queued
    // notification and routes to the trip.
    await tester.pump();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(
      router.routeInformationProvider.value.uri.path,
      '/captain/trip/live-9',
    );
    expect(find.byType(CaptainTripScreen), findsOneWidget);
    expect(tester.takeException(), isNull);
    // Cancel CaptainHome's profile poll before the binding checks timers.
    await tester.pumpWidget(const SizedBox());
    // Let the in-flight location lookup finish: it first waits 20s for a fix,
    // then 5s for the last known position. Both timers outlive the screen
    // because the platform call itself is not cancellable.
    await tester.pump(const Duration(seconds: 30));
    disposeContainer();
  });

  testWidgets('a queued new-offer alert opens home with the offer focused', (
    tester,
  ) async {
    final preferences = await _preferences(role: 'CAPTAIN');
    final api = _Step2Api(
      preferences,
      profile: {'status': 'PENDING'},
      tripOrder: _tripOrder(),
    );
    final container = ProviderContainer(
      overrides: [
        preferencesProvider.overrideWithValue(preferences),
        apiClientProvider.overrideWithValue(api),
        // `unauthorizedProvider` returns a global singleton; give this test its
        // own bus so disposing the container cannot hit an already-disposed one.
        unauthorizedProvider.overrideWith((ref) => UnauthorizedBus()),
      ],
    );
    var disposed = false;
    void disposeContainer() {
      if (disposed) return;
      disposed = true;
      container.dispose();
    }

    addTearDown(disposeContainer);
    final router = container.read(routerProvider);
    router.go('/');
    // A new offer is not assigned to this captain: it must never open
    // /captain/trip/<id> (which the API would answer with 403).
    initialTripOfferId.value = 'offer-1';
    addTearDown(() => initialTripOfferId.value = null);

    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: const WasalnyApp(),
      ),
    );
    await tester.pump();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(router.routeInformationProvider.value.uri.path, '/');
    expect(container.read(tripOfferFocusProvider), 'offer-1');
    expect(tester.takeException(), isNull);
    // Unmount before disposing: CaptainHome owns the 30s profile poll, and a
    // pending timer fails the widget test even if the container is disposed in
    // a tear-down callback.
    await tester.pumpWidget(const SizedBox());
    disposeContainer();
  });

  testWidgets('captain profile opens the trip history from the new tile', (
    tester,
  ) async {
    final api = _Step2Api(await _preferences(role: 'CAPTAIN'));
    final router = _shellRouter(initialLocation: '/profile');
    addTearDown(router.dispose);
    await _pumpShell(tester, api, router);

    // The achievements tile moved into the bottom nav; the profile now links
    // the full order history instead.
    expect(find.text('إنجازاتي'), findsNothing);
    expect(find.text('سجل الرحلات'), findsOneWidget);

    await tester.tap(find.text('سجل الرحلات'));
    await tester.pumpAndSettle();

    // An imperative push is intentionally not reflected in
    // `routeInformationProvider.value.uri` (go_router's default), so assert on
    // the route that actually rendered.
    expect(find.byType(HistoryScreen), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}

List<String?> _tabLabels(WidgetTester tester) => tester
    .widget<NavigationBar>(find.byType(NavigationBar))
    .destinations
    .cast<NavigationDestination>()
    .map((destination) => destination.label)
    .toList();

GoRouter _shellRouter({
  String initialLocation = '/',
  Map<String, dynamic>? user,
}) => GoRouter(
  initialLocation: initialLocation,
  routes: [
    GoRoute(
      path: '/',
      builder: (_, _) => HomeShell(
        user: user ?? {'id': 'c1', 'name': 'Captain', 'role': 'CAPTAIN'},
      ),
    ),
    GoRoute(path: '/profile', builder: (_, _) => const ProfileScreen()),
    GoRoute(path: '/history', builder: (_, _) => const HistoryScreen()),
    GoRoute(
      path: '/achievements',
      builder: (_, _) => const AchievementsScreen(),
    ),
    GoRoute(
      path: '/auth',
      builder: (_, _) => const Scaffold(body: Text('login screen')),
    ),
  ],
);

Future<void> _pumpShell(
  WidgetTester tester,
  _Step2Api api,
  GoRouter router,
) async {
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        apiClientProvider.overrideWithValue(api),
        preferencesProvider.overrideWithValue(api.preferences),
      ],
      child: MaterialApp.router(routerConfig: router),
    ),
  );
  await tester.pumpAndSettle();
}

Future<SharedPreferences> _preferences({required String role}) async {
  SharedPreferences.setMockInitialValues({
    'session_user': jsonEncode({
      'id': role == 'CAPTAIN' ? 'c1' : 'u1',
      'name': role == 'CAPTAIN' ? 'Captain' : 'Karim',
      'email': role == 'CAPTAIN' ? 'c@x.com' : 'k@x.com',
      'role': role,
    }),
  });
  return SharedPreferences.getInstance();
}

Map<String, dynamic> _tripOrder() => {
  'id': 'live-9',
  'reference': 'REF-LIVE',
  'status': 'ACCEPTED',
  'category': 'PACKAGE',
  // Prisma Decimal columns arrive as JSON strings.
  'price': '39.44',
  'commission': '3.94',
  'distanceKm': '3.4',
  'pickupLatitude': 30.0,
  'pickupLongitude': 31.0,
  'deliveryLatitude': 30.1,
  'deliveryLongitude': 31.1,
  'pickupLabel': 'نقطة الاستلام',
  'deliveryLabel': 'نقطة التسليم',
  'recipientName': 'أحمد',
  'recipientPhone': '01000000000',
};

class _Step2Api extends ApiClient {
  _Step2Api(
    super.preferences, {
    this.profile = const {'status': 'PENDING'},
    this.orders = const [],
    this.tripOrder,
  });

  final Map<String, dynamic> profile;
  final List<dynamic> orders;
  final Map<String, dynamic>? tripOrder;

  @override
  Future<Map<String, dynamic>> getMap(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    if (path == '/captains/me') return profile;
    if (path == '/orders/live-9') return tripOrder ?? const {};
    return const {};
  }

  @override
  Future<List<dynamic>> getList(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    if (path == '/orders') return orders;
    return const [];
  }
}
