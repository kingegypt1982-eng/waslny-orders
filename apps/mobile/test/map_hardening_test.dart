import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:wasalny_orders/core/api_client.dart';
import 'package:wasalny_orders/core/location_service.dart';
import 'package:wasalny_orders/core/map_diagnostics.dart';
import 'package:wasalny_orders/core/map_geo.dart';
import 'package:wasalny_orders/core/routing_service.dart';
import 'package:wasalny_orders/screens.dart';
import 'package:wasalny_orders/screens/home_screen.dart';
import 'package:wasalny_orders/screens/tracking_screen.dart';
import 'package:wasalny_orders/widgets/map_error_boundary.dart';

const _here = LatLng(30.05, 31.24);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('map geometry guard', () {
    test('range and type checks reject fabricated (0, 0) coordinates', () {
      expect(validLatLng(null, null), isNull);
      expect(validLatLng('nope', '31'), isNull);
      expect(validLatLng(95, 31), isNull);
      expect(validLatLng(30, 200), isNull);
      expect(validLatLng(0, 0), isNotNull);
      expect(validLatLng('30.05', '31.24')!.latitude, closeTo(30.05, 1e-9));
    });

    test('identical or single points do not produce a zero-size bounds', () {
      expect(mapBoundsForPoints([_here]), isNull);
      expect(mapBoundsForPoints([_here, _here]), isNull);
      expect(mapBoundsForPoints([null, null]), isNull);
      expect(
        mapBoundsForPoints([_here, const LatLng(30.06, 31.25)]),
        isNotNull,
      );
      expect(
        cameraFitForPoints([_here, _here]),
        isNull,
        reason: 'a camera fit must never ask for infinite zoom',
      );
    });

    test('invalid route points are filtered and duplicates removed', () {
      final points = validMapPoints(const [
        LatLng(30, 31),
        LatLng(30, 31),
        LatLng(double.nan, 31),
        LatLng(30, 400),
        LatLng(31, 32),
      ]);
      expect(points, hasLength(2));
    });
  });

  group('route payload parsing', () {
    test('malformed points and NaN metrics never throw', () {
      final preview = RoutePreview.fromMap({
        'points': [
          {'lat': 30.0, 'lng': 31.0},
          {'lat': null, 'lng': 31.0},
          {'lat': 30.1, 'lng': 31.1},
          'not-a-map',
        ],
        'distanceMeters': double.nan,
        'durationSeconds': -4,
        'provider': 'ors',
      });
      expect(preview.points, hasLength(2));
      expect(preview.distanceMeters, 0);
      expect(preview.durationSeconds, 0);
    });
  });

  group('map error boundary', () {
    testWidgets('repeated tile failures show a local retry, not an app close', (
      tester,
    ) async {
      late MapBoundaryController controller;
      var builds = 0;
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: MapErrorBoundary(
              builder: (context, value) {
                controller = value;
                builds++;
                return const SizedBox.expand();
              },
            ),
          ),
        ),
      );

      for (var i = 0; i < 4; i++) {
        controller.reportTileError(Exception('tile unavailable'));
      }
      await tester.pump();
      await tester.pump();

      expect(find.text('تعذر تحميل الخريطة'), findsOneWidget);
      expect(find.byKey(const ValueKey('map-retry-button')), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('map-retry-button')));
      await tester.pump();

      expect(builds, 2, reason: 'retry must rebuild the map, not the app');
      expect(find.text('تعذر تحميل الخريطة'), findsNothing);
      expect(tester.takeException(), isNull);
    });

    testWidgets('a map framework error is handled locally', (tester) async {
      await tester.pumpWidget(
        const MaterialApp(
          home: Scaffold(body: MapErrorBoundary(builder: _EmptyMapBody.new)),
        ),
      );

      final handled = MapErrorBoundary.handleFrameworkError(
        FlutterErrorDetails(
          exception: Exception(
            'You need to have the FlutterMap widget rendered at least once '
            'before using MapController',
          ),
        ),
      );
      expect(handled, isTrue);

      await tester.pump();
      await tester.pump();
      expect(find.byKey(const ValueKey('map-retry-button')), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('an unrelated framework error is not taken over', (
      tester,
    ) async {
      await tester.pumpWidget(
        const MaterialApp(
          home: Scaffold(body: MapErrorBoundary(builder: _EmptyMapBody.new)),
        ),
      );

      final handled = MapErrorBoundary.handleFrameworkError(
        FlutterErrorDetails(exception: Exception('RenderFlex overflowed')),
      );
      expect(handled, isFalse);
      await tester.pump();
      expect(find.byKey(const ValueKey('map-retry-button')), findsNothing);
    });
  });

  group('map screens degrade safely', () {
    testWidgets('picker without a fix never offers a fake Cairo point', (
      tester,
    ) async {
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            locationServiceProvider.overrideWithValue(
              _FakeLocationService(
                const LocationResult.failed(LocationFailure.permissionDenied),
              ),
            ),
          ],
          child: const MaterialApp(home: MapPickerScreen(title: 'اختيار موقع')),
        ),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));

      expect(find.byType(FlutterMap), findsNothing);
      expect(find.textContaining('ابحث عن مكان'), findsOneWidget);
      expect(find.text('إعادة المحاولة'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('home screen shows a retryable location error', (tester) async {
      SharedPreferences.setMockInitialValues({});
      final preferences = await SharedPreferences.getInstance();
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            preferencesProvider.overrideWithValue(preferences),
            locationServiceProvider.overrideWithValue(
              _FakeLocationService(
                const LocationResult.failed(LocationFailure.unsupported),
              ),
            ),
          ],
          child: MaterialApp(
            home: WaslnyHomeScreen(
              onNavigate: (_) {},
              loadOrders: () async => const [],
            ),
          ),
        ),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));

      expect(
        find.text(LocationService.message(LocationFailure.unsupported)),
        findsOneWidget,
      );
      expect(find.text('إعادة المحاولة'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('tracking with invalid order coordinates stays on the page', (
      tester,
    ) async {
      final api = _FakeApi(await _preferences())
        ..order = {
          ..._order(),
          'pickupLatitude': null,
          'pickupLongitude': null,
          'status': 'ACCEPTED',
        };
      await _pumpTracking(tester, api, routing: _FailingRouting());

      expect(
        find.text('تعذر عرض الخريطة: بيانات الموقع ناقصة'),
        findsOneWidget,
      );
      expect(find.byType(FlutterMap), findsNothing);
      expect(tester.takeException(), isNull);
    });

    testWidgets('tracking route failure shows a retryable error', (
      tester,
    ) async {
      final api = _FakeApi(await _preferences())
        ..order = {..._order(), 'status': 'ON_THE_WAY'};
      await _pumpTracking(tester, api, routing: _FailingRouting());
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));

      expect(find.byKey(const ValueKey('route-error')), findsOneWidget);
      expect(find.byKey(const ValueKey('retry-route-button')), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  });

  group('map diagnostics', () {
    test('keeps the last 20 sanitized breadcrumbs', () async {
      SharedPreferences.setMockInitialValues({});
      await MapDiagnostics.clear();
      for (var i = 0; i < 25; i++) {
        await MapDiagnostics.record(
          category: MapDiagnosticCategory.tiles,
          message: 'tile_load_failed',
          error: i == 24 ? 'A' * 200 : null,
        );
      }
      final events = await MapDiagnostics.recent();
      expect(events, hasLength(MapDiagnostics.maxEvents));
      expect(events.first.error, isNotNull);
      expect(events.first.error!.length, lessThanOrEqualTo(141));
      expect(events.first.error, isNot(contains('A' * 100)));
    });

    test('keeps at most five sanitized stack frames', () async {
      SharedPreferences.setMockInitialValues({});
      await MapDiagnostics.clear();
      await MapDiagnostics.record(
        category: MapDiagnosticCategory.frame,
        message: 'framework_error',
        error: Exception('boom'),
        stack: StackTrace.fromString(
          '#0  _openChat (package:app/screens.dart:10:3)\n'
          '#1  fetch (https://example.com/secret?token=abc)\n'
          '#2  token ${'A' * 80}\n'
          '#3  render (package:app/a.dart:3)\n'
          '#4  build (package:app/b.dart:4)\n'
          '#5  hidden (package:app/c.dart:5)\n',
        ),
      );

      final events = await MapDiagnostics.recent();
      final stack = events.first.stack;
      expect(stack, isNotNull);
      final frames = stack!.split('\n');
      expect(frames, hasLength(5));
      expect(stack, contains('_openChat'));
      expect(stack, contains('package:app/b.dart:4'));
      expect(stack, isNot(contains('https://')));
      expect(stack, isNot(contains('A' * 60)));
      expect(stack, isNot(contains('hidden')));
      for (final frame in frames) {
        expect(frame.length, lessThanOrEqualTo(121));
      }
    });
  });
}

class _EmptyMapBody extends StatelessWidget {
  const _EmptyMapBody(this.context, this.controller);

  final BuildContext context;
  final MapBoundaryController controller;

  @override
  Widget build(BuildContext context) => const SizedBox.expand();
}

class _FakeLocationService implements LocationService {
  _FakeLocationService(this.result);

  final LocationResult result;

  @override
  Future<LocationResult> current() async => result;
}

class _FailingRouting implements RoutingClient {
  @override
  Future<RoutePreview> preview(LatLng pickup, LatLng dropoff) async {
    throw Exception('route unavailable');
  }

  @override
  Future<String?> reverse(LatLng point) async => null;

  @override
  Future<List<Map<String, dynamic>>> search(
    String query, {
    LatLng? near,
  }) async => const [];
}

Map<String, dynamic> _order() => {
  'id': 'order-1',
  'reference': 'WS-1',
  'clientId': 'client-1',
  'captainId': 'captain-1',
  'captain': {'id': 'captain-1', 'name': 'Captain'},
  'status': 'ON_THE_WAY',
  'pickupLatitude': 30.0,
  'pickupLongitude': 31.0,
  'deliveryLatitude': 30.1,
  'deliveryLongitude': 31.1,
  'pickupLabel': 'نقطة الاستلام',
  'deliveryLabel': 'نقطة التسليم',
  'price': 45,
};

Future<SharedPreferences> _preferences() async {
  SharedPreferences.resetStatic();
  SharedPreferences.setMockInitialValues({
    'session_user': jsonEncode({'id': 'CLIENT-1', 'role': 'CLIENT'}),
  });
  return SharedPreferences.getInstance();
}

class _FakeApi extends ApiClient {
  _FakeApi(super.preferences);

  Map<String, dynamic> order = _order();

  @override
  Future<Map<String, dynamic>> getMap(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    if (path.endsWith('/location')) {
      return {
        'latitude': _here.latitude,
        'longitude': _here.longitude,
        'seenAt': DateTime.now().toIso8601String(),
      };
    }
    return Map<String, dynamic>.from(order);
  }
}

Future<void> _pumpTracking(
  WidgetTester tester,
  _FakeApi api, {
  RoutingClient? routing,
}) async {
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        preferencesProvider.overrideWithValue(api.preferences),
        apiClientProvider.overrideWithValue(api),
        if (routing != null) routingClientProvider.overrideWithValue(routing),
      ],
      child: MaterialApp(home: TrackingScreen(orderId: 'order-1')),
    ),
  );
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 50));
}
