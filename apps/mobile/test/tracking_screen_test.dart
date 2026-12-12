import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:wasalny_orders/core/api_client.dart';
import 'package:wasalny_orders/core/routing_service.dart';
import 'package:wasalny_orders/screens/tracking_screen.dart';

void main() {
  testWidgets('search tracking fits both pins and keeps cancel fixed', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final api = _TrackingApiClient(await _preferences());
    await _pumpTracking(tester, api);

    expect(find.text('جاري البحث عن مندوب قريب'), findsOneWidget);
    expect(find.byKey(const ValueKey('cancel-order-button')), findsOneWidget);

    final map = tester.widget<FlutterMap>(find.byType(FlutterMap));
    final cameraFit = map.options.initialCameraFit! as FitBounds;
    expect(cameraFit.bounds.south, 30.0);
    expect(cameraFit.bounds.north, 30.1);
    expect(cameraFit.bounds.west, 31.0);
    expect(cameraFit.bounds.east, 31.1);
    expect(cameraFit.padding, const EdgeInsets.all(32));
    expect(
      tester.widget<MarkerLayer>(find.byType(MarkerLayer)).markers,
      hasLength(2),
    );
    final mapHeight = tester.getSize(find.byType(FlutterMap)).height;
    expect(mapHeight, greaterThan(150));
    expect(mapHeight, lessThan(500));
    expect(
      tester.getRect(find.byKey(const ValueKey('cancel-order-button'))).bottom,
      lessThanOrEqualTo(tester.view.physicalSize.height),
    );
  });

  testWidgets('chat action is inert while the order is still loading', (
    tester,
  ) async {
    final api = _TrackingApiClient(await _preferences())
      ..orderCompleter = Completer<Map<String, dynamic>>();
    await _pumpTracking(tester, api);

    final header = tester.widget(
      find.byWidgetPredicate(
        (widget) => widget.runtimeType.toString() == '_THeader',
      ),
    );
    // kChatEnabled is off, so the chat button is not built; invoking the
    // header action directly must not dereference a missing order.
    (header as dynamic).onOpenChat();
    expect(tester.takeException(), isNull);

    api.orderCompleter!.complete(Map<String, dynamic>.from(api.order));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(find.byKey(const ValueKey('captain-search-card')), findsOneWidget);
  });

  testWidgets('client sees and opens the captain invoice for purchase orders', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final api = _TrackingApiClient(await _preferences())
      ..order['status'] = 'PICKED_UP'
      ..order['category'] = 'PURCHASES'
      ..pickupProof = {
        'id': 'proof-1',
        'type': 'PICKUP',
        'hasPhoto': true,
      };
    await _pumpTracking(tester, api);
    await tester.pump(const Duration(milliseconds: 50));

    expect(api.getPaths, contains('/orders/order-1/proof/pickup'));
    expect(find.byKey(const ValueKey('pickup-invoice-card')), findsOneWidget);
    expect(find.text('فاتورة المندوب'), findsOneWidget);

    final thumbnail = find.byKey(const ValueKey('pickup-invoice-thumbnail'));
    await tester.ensureVisible(thumbnail);
    await tester.pump();
    await tester.tap(thumbnail);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(
      find.byKey(const ValueKey('pickup-invoice-fullscreen-image')),
      findsOneWidget,
    );
    expect(find.text('فاتورة المندوب'), findsNWidgets(2));

    await tester.tap(find.byKey(const ValueKey('pickup-invoice-close')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(
      find.byKey(const ValueKey('pickup-invoice-fullscreen-image')),
      findsNothing,
    );
  });

  testWidgets('non-purchase orders never label the pickup photo as invoice', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final api = _TrackingApiClient(await _preferences())
      ..order['status'] = 'PICKED_UP'
      ..order['category'] = 'PACKAGE'
      ..pickupProof = {
        'id': 'proof-1',
        'type': 'PICKUP',
        'hasPhoto': true,
      };
    await _pumpTracking(tester, api);
    await tester.pump(const Duration(milliseconds: 50));

    expect(
      api.getPaths.where((path) => path.endsWith('/proof/pickup')),
      isEmpty,
    );
    expect(find.byKey(const ValueKey('pickup-invoice-card')), findsNothing);
    expect(find.text('فاتورة المندوب'), findsNothing);
  });

  testWidgets('accepted order shows real captain data and contact action', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final api = _TrackingApiClient(await _preferences())
      ..order['status'] = 'ACCEPTED'
      ..order['captainId'] = 'captain-1'
      ..order['captain'] = {
        'id': 'captain-1',
        'name': 'أحمد مندوب',
        'phone': '+201001112222',
        'rating': 4.8,
        'vehicleType': 'دراجة نارية',
        'vehicleMake': 'Honda',
        'vehicleModel': 'CG125',
      };
    await _pumpTracking(tester, api);

    expect(find.byKey(const ValueKey('captain-accepted-card')), findsOneWidget);
    expect(find.text('تم قبول طلبك'), findsOneWidget);
    expect(find.text('أحمد مندوب'), findsOneWidget);
    expect(find.text('دراجة نارية • Honda • CG125'), findsOneWidget);
    expect(find.byKey(const ValueKey('call-captain-button')), findsOneWidget);
  });

  testWidgets('search automatically switches to accepted after polling', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final api = _TrackingApiClient(await _preferences());
    await _pumpTracking(tester, api);
    expect(find.byKey(const ValueKey('captain-search-card')), findsOneWidget);

    api.order['status'] = 'ACCEPTED';
    api.order['captainId'] = 'captain-1';
    api.order['captain'] = {
      'id': 'captain-1',
      'name': 'م/ خالد',
      'phone': '+201009998888',
    };

    await tester.pump(const Duration(seconds: 15));
    await tester.pump(const Duration(milliseconds: 50));

    expect(find.byKey(const ValueKey('captain-search-card')), findsNothing);
    expect(find.byKey(const ValueKey('captain-accepted-card')), findsOneWidget);
    expect(find.text('م/ خالد'), findsOneWidget);
  });

  testWidgets('live captain marker is added to the tracking map', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final api = _TrackingApiClient(await _preferences())
      ..order['status'] = 'ON_THE_WAY'
      ..order['captainId'] = 'captain-1'
      ..liveLocation = {
        'latitude': 30.05,
        'longitude': 31.05,
        'seenAt': '2026-11-20T10:30:00.000Z',
      };
    await _pumpTracking(tester, api);

    final markers = tester
        .widget<MarkerLayer>(find.byType(MarkerLayer))
        .markers;
    expect(markers, hasLength(3));
    expect(
      markers.any(
        (marker) => marker.key == const ValueKey('live-captain-marker'),
      ),
      isTrue,
    );
    expect(find.textContaining('آخر تحديث للموقع'), findsOneWidget);
    expect(api.getPaths, contains('/orders/order-1/location'));
  });

  testWidgets('client rates a completed order once', (tester) async {
    tester.view.physicalSize = const Size(800, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final api = _TrackingApiClient(await _preferences())
      ..order['status'] = 'COMPLETED'
      ..order['captainId'] = 'captain-1';
    await _pumpTracking(tester, api);

    expect(find.byKey(const ValueKey('submit-rating-button')), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('rating-star-4')));
    await tester.enterText(
      find.byKey(const ValueKey('rating-comment-field')),
      'ممتاز',
    );
    await tester.tap(find.byKey(const ValueKey('submit-rating-button')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(api.postPaths, ['/orders/order-1/rating']);
    expect(api.ratingPosts.single, {'stars': 4, 'comment': 'ممتاز'});
    expect(find.text('تقييمك لهذه الرحلة'), findsOneWidget);
    expect(find.text('4 من 5'), findsOneWidget);
    expect(find.byKey(const ValueKey('submit-rating-button')), findsNothing);
  });

  testWidgets('client can rate as soon as the order is delivered', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final api = _TrackingApiClient(await _preferences())
      ..order['status'] = 'DELIVERED'
      ..order['captainId'] = 'captain-1';
    await _pumpTracking(tester, api);

    expect(find.text('تم توصيل الشحنة'), findsOneWidget);
    expect(find.text('تأكيد استلام الشحنة'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('confirm-delivery-button')),
      findsOneWidget,
    );
    expect(find.text('قيّم رحلتك'), findsOneWidget);
    expect(find.byKey(const ValueKey('submit-rating-button')), findsOneWidget);
  });

  testWidgets(
    'client rating button is disabled while the request is in flight',
    (tester) async {
      tester.view.physicalSize = const Size(800, 1600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final api = _TrackingApiClient(await _preferences())
        ..order['status'] = 'COMPLETED'
        ..order['captainId'] = 'captain-1'
        ..ratingCompleter = Completer<Map<String, dynamic>>();
      await _pumpTracking(tester, api);

      await tester.tap(find.byKey(const ValueKey('rating-star-3')));
      await tester.tap(find.byKey(const ValueKey('submit-rating-button')));
      await tester.pump();

      expect(api.ratingPosts, hasLength(1));
      expect(
        tester
            .widget<ElevatedButton>(
              find.byKey(const ValueKey('submit-rating-button')),
            )
            .onPressed,
        isNull,
      );
      await tester.tap(
        find.byKey(const ValueKey('submit-rating-button')),
        warnIfMissed: false,
      );
      await tester.pump();
      expect(api.ratingPosts, hasLength(1));

      api.savedRating = {'stars': 3};
      api.ratingCompleter!.complete({});
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));
      expect(find.text('3 من 5'), findsOneWidget);
    },
  );

  testWidgets('client 409 hides the rating card without an error', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final api = _TrackingApiClient(await _preferences())
      ..order['status'] = 'COMPLETED'
      ..order['captainId'] = 'captain-1'
      ..ratingConflict = true;
    await _pumpTracking(tester, api);

    await tester.tap(find.byKey(const ValueKey('submit-rating-button')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(find.byKey(const ValueKey('submit-rating-button')), findsNothing);
    expect(find.text('قيّم رحلتك'), findsNothing);
    expect(find.text('تقييمك لهذه الرحلة'), findsNothing);
    expect(find.textContaining('تعذر'), findsNothing);
  });

  testWidgets('client confirms searching order cancellation once', (
    tester,
  ) async {
    final api = _TrackingApiClient(await _preferences())
      ..cancelCompleter = Completer<Map<String, dynamic>>();
    await _pumpTracking(tester, api);

    await tester.tap(find.byKey(const ValueKey('cancel-order-button')));
    await tester.pump();
    expect(find.text('إلغاء الطلب؟'), findsOneWidget);

    await tester.tap(find.text('نعم، ألغِ الطلب'));
    await tester.pump();
    expect(api.postPaths, ['/orders/order-1/cancel']);
    expect(
      tester.widget<OutlinedButton>(find.byType(OutlinedButton)).onPressed,
      isNull,
    );

    await tester.tap(find.byKey(const ValueKey('cancel-order-button')));
    expect(api.postPaths, ['/orders/order-1/cancel']);

    api.order['status'] = 'CANCELLED';
    api.cancelCompleter!.complete({});
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pump();
    expect(find.byKey(const ValueKey('cancel-order-button')), findsNothing);
    expect(find.text('تم إلغاء الطلب'), findsOneWidget);
  });

  testWidgets('proof steps open the captain trip screen instead of PATCH', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final api = _TrackingApiClient(await _preferences(role: 'CAPTAIN'))
      ..order['status'] = 'ARRIVED_AT_PICKUP'
      ..order['captainId'] = 'captain-1';
    final router = GoRouter(
      initialLocation: '/track/order-1',
      routes: [
        GoRoute(
          path: '/track/:id',
          builder: (_, state) =>
              TrackingScreen(orderId: state.pathParameters['id']!),
        ),
        GoRoute(
          path: '/captain/trip/:id',
          builder: (_, state) =>
              Scaffold(body: Text('trip ${state.pathParameters['id']}')),
        ),
      ],
    );
    addTearDown(router.dispose);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          preferencesProvider.overrideWithValue(api.preferences),
          apiClientProvider.overrideWithValue(api),
        ],
        child: MaterialApp.router(routerConfig: router),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(find.text('إتمام الخطوة في شاشة الرحلة'), findsOneWidget);
    await tester.tap(find.text('إتمام الخطوة في شاشة الرحلة'));
    await tester.pumpAndSettle();

    expect(find.text('trip order-1'), findsOneWidget);
    expect(api.patchPaths, isEmpty);
  });

  testWidgets('live map draws the road route and shows a real ETA', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final api = _TrackingApiClient(await _preferences())
      ..order['status'] = 'ON_THE_WAY'
      ..order['captainId'] = 'captain-1'
      ..order['captain'] = {
        'id': 'captain-1',
        'name': 'أحمد مندوب',
        'phone': '+201001112222',
      }
      ..liveLocation = {
        'latitude': 30.05,
        'longitude': 31.05,
        'seenAt': '2026-11-20T10:30:00.000Z',
      };
    final routing = _FakeRoutingClient(
      route: RoutePreview(
        points: const [LatLng(30.05, 31.05), LatLng(30.1, 31.1)],
        distanceMeters: 2000,
        durationSeconds: 480,
        approximate: false,
        provider: 'ors',
      ),
    );

    await _pumpTracking(tester, api, routing: routing);

    expect(find.text('المندوب في الطريق'), findsOneWidget);
    expect(find.byKey(const ValueKey('live-trip-card')), findsOneWidget);
    expect(find.byKey(const ValueKey('live-eta')), findsOneWidget);
    expect(find.textContaining('8 دقيقة'), findsOneWidget);
    expect(find.textContaining('2.0 كم'), findsOneWidget);
    expect(find.byType(PolylineLayer), findsOneWidget);
    expect(routing.previewCalls, hasLength(1));
    expect(
      api.getPaths.where((path) => path.endsWith('/location')),
      hasLength(1),
    );

    await tester.pump(const Duration(seconds: 5));
    await tester.pump(const Duration(milliseconds: 50));

    expect(
      api.getPaths.where((path) => path.endsWith('/location')),
      hasLength(2),
    );
    // Same captain position: the cached route is reused.
    expect(routing.previewCalls, hasLength(1));
  });

  testWidgets('route recalculation waits for 150m or 60s', (tester) async {
    tester.view.physicalSize = const Size(800, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    var now = DateTime.utc(2026, 12, 5, 10);
    final api = _TrackingApiClient(await _preferences())
      ..order['status'] = 'ON_THE_WAY'
      ..order['captainId'] = 'captain-1'
      ..liveLocation = {
        'latitude': 30.05,
        'longitude': 31.05,
        'seenAt': '2026-11-20T10:30:00.000Z',
      };
    final routing = _FakeRoutingClient(
      route: RoutePreview(
        points: const [LatLng(30.05, 31.05), LatLng(30.1, 31.1)],
        distanceMeters: 2000,
        durationSeconds: 480,
        approximate: false,
        provider: 'ors',
      ),
    );

    await _pumpTracking(tester, api, routing: routing, now: () => now);
    expect(routing.previewCalls, hasLength(1));

    // ~111 m: below the movement threshold.
    api.liveLocation = {
      'latitude': 30.051,
      'longitude': 31.05,
      'seenAt': '2026-11-20T10:30:05.000Z',
    };
    now = now.add(const Duration(seconds: 5));
    await tester.pump(const Duration(seconds: 5));
    await tester.pump(const Duration(milliseconds: 50));
    expect(routing.previewCalls, hasLength(1));

    // ~222 m: above the threshold, recalculate once.
    api.liveLocation = {
      'latitude': 30.052,
      'longitude': 31.05,
      'seenAt': '2026-11-20T10:30:10.000Z',
    };
    now = now.add(const Duration(seconds: 5));
    await tester.pump(const Duration(seconds: 5));
    await tester.pump(const Duration(milliseconds: 50));
    expect(routing.previewCalls, hasLength(2));

    // No movement, but the cached route is now older than 60 seconds.
    now = now.add(const Duration(seconds: 61));
    await tester.pump(const Duration(seconds: 5));
    await tester.pump(const Duration(milliseconds: 50));
    expect(routing.previewCalls, hasLength(3));
  });

  testWidgets('overlapping route requests are ignored', (tester) async {
    tester.view.physicalSize = const Size(800, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final api = _TrackingApiClient(await _preferences())
      ..order['status'] = 'ON_THE_WAY'
      ..order['captainId'] = 'captain-1'
      ..liveLocation = {
        'latitude': 30.05,
        'longitude': 31.05,
        'seenAt': '2026-11-20T10:30:00.000Z',
      };
    final route = RoutePreview(
      points: const [LatLng(30.05, 31.05), LatLng(30.1, 31.1)],
      distanceMeters: 2000,
      durationSeconds: 480,
      approximate: false,
      provider: 'ors',
    );
    final gate = Completer<RoutePreview>();
    final routing = _FakeRoutingClient(route: route)..gate = gate;

    await _pumpTracking(tester, api, routing: routing);
    expect(routing.previewCalls, hasLength(1));

    // The first request is still in flight; a far move must not start another.
    api.liveLocation = {
      'latitude': 30.06,
      'longitude': 31.05,
      'seenAt': '2026-11-20T10:30:05.000Z',
    };
    await tester.pump(const Duration(seconds: 5));
    await tester.pump(const Duration(milliseconds: 50));
    expect(routing.previewCalls, hasLength(1));

    routing.gate = null;
    gate.complete(route);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    await tester.pump(const Duration(seconds: 5));
    await tester.pump(const Duration(milliseconds: 50));
    expect(routing.previewCalls, hasLength(2));
  });

  testWidgets('fallback route never shows an ETA number', (tester) async {
    tester.view.physicalSize = const Size(800, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final api = _TrackingApiClient(await _preferences())
      ..order['status'] = 'ON_THE_WAY'
      ..order['captainId'] = 'captain-1'
      ..liveLocation = {
        'latitude': 30.05,
        'longitude': 31.05,
        'seenAt': '2026-11-20T10:30:00.000Z',
      };
    final routing = _FakeRoutingClient(
      route: RoutePreview(
        points: const [LatLng(30.05, 31.05), LatLng(30.1, 31.1)],
        distanceMeters: 1200,
        durationSeconds: 300,
        approximate: true,
        provider: 'fallback',
      ),
    );

    await _pumpTracking(tester, api, routing: routing);

    expect(find.byKey(const ValueKey('live-eta')), findsNothing);
    expect(find.byKey(const ValueKey('live-eta-unavailable')), findsOneWidget);
    expect(find.byType(PolylineLayer), findsOneWidget);
  });

  testWidgets('failed location poll keeps the last known captain position', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final api = _TrackingApiClient(await _preferences())
      ..order['status'] = 'ON_THE_WAY'
      ..order['captainId'] = 'captain-1'
      ..liveLocation = {
        'latitude': 30.05,
        'longitude': 31.05,
        'seenAt': '2026-11-20T10:30:00.000Z',
      };
    final routing = _FakeRoutingClient(
      route: RoutePreview(
        points: const [LatLng(30.05, 31.05), LatLng(30.1, 31.1)],
        distanceMeters: 2000,
        durationSeconds: 480,
        approximate: false,
        provider: 'ors',
      ),
    );

    await _pumpTracking(tester, api, routing: routing);
    expect(find.textContaining('آخر تحديث لموقع المندوب'), findsOneWidget);

    api.locationError = true;
    await tester.pump(const Duration(seconds: 5));
    await tester.pump(const Duration(milliseconds: 50));

    expect(
      tester.widget<MarkerLayer>(find.byType(MarkerLayer)).markers,
      hasLength(3),
    );
    expect(find.byKey(const ValueKey('location-error')), findsOneWidget);
    expect(find.textContaining('نعرض آخر موقع معروف'), findsOneWidget);
    expect(find.byKey(const ValueKey('retry-location-button')), findsOneWidget);

    api.locationError = false;
    await tester.tap(find.byKey(const ValueKey('retry-location-button')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(find.byKey(const ValueKey('location-error')), findsNothing);
    expect(
      tester.widget<MarkerLayer>(find.byType(MarkerLayer)).markers,
      hasLength(3),
    );
  });

  testWidgets('missing captain location shows an Arabic waiting state', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final api = _TrackingApiClient(await _preferences())
      ..order['status'] = 'PICKED_UP'
      ..order['captainId'] = 'captain-1';
    final routing = _FakeRoutingClient(
      route: RoutePreview(
        points: const [LatLng(30.05, 31.05), LatLng(30.1, 31.1)],
        distanceMeters: 2000,
        durationSeconds: 480,
        approximate: false,
        provider: 'ors',
      ),
    );

    await _pumpTracking(tester, api, routing: routing);

    expect(
      tester.widget<MarkerLayer>(find.byType(MarkerLayer)).markers,
      hasLength(2),
    );
    expect(find.textContaining('بانتظار موقع المندوب'), findsOneWidget);
    expect(find.byKey(const ValueKey('live-eta')), findsNothing);
    expect(routing.previewCalls, isEmpty);
  });

  testWidgets('live polling stops in the background and resumes on return', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final api = _TrackingApiClient(await _preferences())
      ..order['status'] = 'ON_THE_WAY'
      ..order['captainId'] = 'captain-1'
      ..liveLocation = {
        'latitude': 30.05,
        'longitude': 31.05,
        'seenAt': '2026-11-20T10:30:00.000Z',
      };
    final routing = _FakeRoutingClient(
      route: RoutePreview(
        points: const [LatLng(30.05, 31.05), LatLng(30.1, 31.1)],
        distanceMeters: 2000,
        durationSeconds: 480,
        approximate: false,
        provider: 'ors',
      ),
    );

    await _pumpTracking(tester, api, routing: routing);
    final initialPolls = api.getPaths
        .where((path) => path.endsWith('/location'))
        .length;
    expect(initialPolls, 1);

    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    await tester.pump(const Duration(seconds: 12));
    expect(
      api.getPaths.where((path) => path.endsWith('/location')).length,
      initialPolls,
    );

    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(
      api.getPaths.where((path) => path.endsWith('/location')).length,
      initialPolls + 1,
    );

    await tester.pump(const Duration(seconds: 5));
    await tester.pump(const Duration(milliseconds: 50));
    expect(
      api.getPaths.where((path) => path.endsWith('/location')).length,
      initialPolls + 2,
    );
  });

  testWidgets('captain photo request carries the bearer token', (tester) async {
    tester.view.physicalSize = const Size(800, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final api = _TrackingApiClient(await _preferences())
      ..order['status'] = 'ACCEPTED'
      ..order['captainId'] = 'captain-1'
      ..order['captain'] = {
        'id': 'captain-1',
        'name': 'أحمد مندوب',
        'phone': '+201001112222',
        'profilePhotoUrl': '/orders/order-1/captain/photo',
      };
    await api.preferences.setString('access_token', 'test-token');

    await _pumpTracking(tester, api);

    final image = tester.widget<Image>(
      find.byKey(const ValueKey('captain-photo-image')),
    );
    final provider = image.image as NetworkImage;
    expect(provider.headers, {'Authorization': 'Bearer test-token'});
  });
}

Future<SharedPreferences> _preferences({String role = 'CLIENT'}) async {
  SharedPreferences.resetStatic();
  SharedPreferences.setMockInitialValues({
    'session_user': jsonEncode({'id': '$role-1', 'role': role}),
  });
  return SharedPreferences.getInstance();
}

Future<void> _pumpTracking(
  WidgetTester tester,
  _TrackingApiClient api, {
  RoutingClient? routing,
  DateTime Function()? now,
}) async {
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        preferencesProvider.overrideWithValue(api.preferences),
        apiClientProvider.overrideWithValue(api),
        if (routing != null) routingClientProvider.overrideWithValue(routing),
      ],
      child: MaterialApp(
        home: TrackingScreen(orderId: 'order-1', now: now),
      ),
    ),
  );
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 50));
}

class _TrackingApiClient extends ApiClient {
  _TrackingApiClient(super.preferences);

  final postPaths = <String>[];
  final getPaths = <String>[];
  final patchPaths = <String>[];
  final ratingPosts = <Map<String, dynamic>>[];
  Map<String, dynamic>? liveLocation;
  bool locationError = false;
  Map<String, dynamic>? savedRating;
  Map<String, dynamic>? pickupProof;
  Completer<Map<String, dynamic>>? cancelCompleter;
  Completer<Map<String, dynamic>>? ratingCompleter;
  Completer<Map<String, dynamic>>? orderCompleter;
  bool ratingConflict = false;
  final order = <String, dynamic>{
    'id': 'order-1',
    'reference': 'WS-1',
    'clientId': 'client-1',
    'captainId': null,
    'captain': null,
    'status': 'SEARCHING_CAPTAIN',
    'pickupLatitude': 30.0,
    'pickupLongitude': 31.0,
    'deliveryLatitude': 30.1,
    'deliveryLongitude': 31.1,
    'pickupLabel': 'نقطة الاستلام',
    'deliveryLabel': 'نقطة التسليم',
    'price': 45,
  };

  @override
  Future<Map<String, dynamic>> getMap(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    getPaths.add(path);
    if (path.endsWith('/location')) {
      if (locationError) {
        throw DioException(
          requestOptions: RequestOptions(path: path),
          type: DioExceptionType.connectionError,
        );
      }
      return liveLocation == null
          ? <String, dynamic>{}
          : Map<String, dynamic>.from(liveLocation!);
    }
    if (path.endsWith('/rating')) {
      return savedRating == null
          ? <String, dynamic>{}
          : Map<String, dynamic>.from(savedRating!);
    }
    if (path.endsWith('/proof/pickup')) {
      if (pickupProof == null) {
        final request = RequestOptions(path: path);
        throw DioException(
          requestOptions: request,
          response: Response(
            requestOptions: request,
            statusCode: 404,
            data: {'message': 'Pickup proof not found'},
          ),
        );
      }
      return Map<String, dynamic>.from(pickupProof!);
    }
    return orderCompleter?.future ?? Map<String, dynamic>.from(order);
  }

  @override
  Future<Map<String, dynamic>> patch(String path, {Object? data}) async {
    patchPaths.add(path);
    return Map<String, dynamic>.from(order);
  }

  @override
  Future<Map<String, dynamic>> post(String path, {Object? data}) {
    postPaths.add(path);
    if (path.endsWith('/rating')) {
      ratingPosts.add(data is Map ? Map<String, dynamic>.from(data) : {});
      if (ratingConflict) {
        final request = RequestOptions(path: path);
        return Future.error(
          DioException(
            requestOptions: request,
            response: Response(
              requestOptions: request,
              statusCode: 409,
              data: {'message': 'You have already rated this order'},
            ),
          ),
        );
      }
      if (ratingCompleter != null) return ratingCompleter!.future;
      savedRating = {
        'stars': ratingPosts.last['stars'],
        'comment': ratingPosts.last['comment'],
      };
      return Future.value(Map<String, dynamic>.from(savedRating!));
    }
    if (cancelCompleter != null) return cancelCompleter!.future;
    return Future.value(Map<String, dynamic>.from(order));
  }
}

class _FakeRoutingClient implements RoutingClient {
  _FakeRoutingClient({required this.route});

  RoutePreview route;
  Completer<RoutePreview>? gate;
  final previewCalls = <List<LatLng>>[];

  @override
  Future<RoutePreview> preview(LatLng pickup, LatLng dropoff) {
    previewCalls.add([pickup, dropoff]);
    final pending = gate;
    if (pending != null) return pending.future;
    return Future.value(route);
  }

  @override
  Future<String?> reverse(LatLng point) async => null;

  @override
  Future<List<Map<String, dynamic>>> search(
    String query, {
    LatLng? near,
  }) async => [];
}
