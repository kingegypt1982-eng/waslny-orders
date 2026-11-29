import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:wasalny_orders/core/api_client.dart';
import 'package:wasalny_orders/core/routing_service.dart';
import 'package:wasalny_orders/screens.dart';

class _FakeApi extends ApiClient {
  _FakeApi(super.preferences);

  String? lastPath;
  Object? lastBody;

  @override
  Future<Map<String, dynamic>> post(String path, {Object? data}) async {
    lastPath = path;
    lastBody = data;
    if (path == '/routes/preview') {
      return {
        'points': [
          {'lat': 30.04, 'lng': 31.23},
          {'lat': 30.01, 'lng': 31.20},
        ],
        'distanceMeters': 4200,
        'durationSeconds': 900,
        'approximate': true,
        'provider': 'fallback',
        'fallbackReason': 'ORS_AUTH',
      };
    }
    if (path == '/orders/quote') {
      return {
        'distanceKm': 4.2,
        'price': 63.6,
        'commission': 6.36,
        'currency': 'EGP',
      };
    }
    return {};
  }

  @override
  Future<Map<String, dynamic>> getMap(String path,
      {Map<String, dynamic>? query}) async {
    if (path == '/geocode/reverse') return {'label': 'عنوان تجريبي'};
    return {};
  }
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test('RoutePreview maps provider and fallback reason', () {
    final route = RoutePreview.fromMap({
      'points': [
        {'lat': 30.0, 'lng': 31.0},
      ],
      'distanceMeters': 1200,
      'durationSeconds': 300,
      'approximate': true,
      'provider': 'fallback',
      'fallbackReason': 'ORS_AUTH',
    });
    expect(route.points.first.latitude, 30.0);
    expect(route.points.first.longitude, 31.0);
    expect(route.approximate, isTrue);
    expect(route.provider, 'fallback');
    expect(route.fallbackReason, 'ORS_AUTH');
    expect(route.isFallback, isTrue);
  });

  test('fallback routes get a dotted pattern, real routes stay solid', () {
    final dotted = routePattern(true);
    final solid = routePattern(false);

    expect(dotted, isA<StrokePattern>());
    expect(dotted.spacingFactor, isNotNull);
    expect(solid.spacingFactor, isNull);
  });

  test('ApiRoutingClient posts coordinates to the protected preview endpoint',
      () async {
    final api = _FakeApi(await SharedPreferences.getInstance());
    final client = ApiRoutingClient(api);
    final preview = await client.preview(
      const LatLng(30.0444, 31.2357),
      const LatLng(30.0131, 31.2089),
    );

    expect(api.lastPath, '/routes/preview');
    final body = api.lastBody as Map<String, dynamic>;
    expect(
      body['pickup'],
      {'lat': 30.0444, 'lng': 31.2357},
    );
    expect(preview.provider, 'fallback');
    expect(preview.fallbackReason, 'ORS_AUTH');
    expect(preview.points, hasLength(2));
  });

  testWidgets('order is not sent before both locations are selected', (
    tester,
  ) async {
    final api = _FakeApi(await SharedPreferences.getInstance());
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          preferencesProvider.overrideWithValue(api.preferences),
          apiClientProvider.overrideWithValue(api),
          routingClientProvider.overrideWithValue(ApiRoutingClient(api)),
        ],
        child: const MaterialApp(home: CreateOrderScreen()),
      ),
    );
    await tester.pump();

    final fields = find.byType(TextFormField);
    await tester.enterText(fields.at(0), 'القاهرة، مصر');
    await tester.enterText(fields.at(1), 'الجيزة، مصر');
    await tester.enterText(fields.at(3), 'مستلم');
    await tester.enterText(fields.at(4), '+201000000123');
    await tester.drag(find.byType(ListView), const Offset(0, -600));
    await tester.pump(const Duration(milliseconds: 100));
    await tester.tap(find.text('متابعة لمراجعة السعر').first);
    await tester.pump();

    expect(
      find.text('حدد موقع الاستلام والتسليم من الخريطة أولاً.'),
      findsOneWidget,
    );
    expect(api.lastPath, isNull);
  });
}
