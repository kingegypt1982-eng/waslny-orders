import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:wasalny_orders/core/api_client.dart';
import 'package:wasalny_orders/core/location_service.dart';
import 'package:wasalny_orders/core/url_opener.dart';
import 'package:wasalny_orders/widgets/sos_button.dart';

class _FakeSosApi extends ApiClient {
  _FakeSosApi(super.preferences);

  bool online = true;
  final posts = <({String path, Map<String, dynamic> data})>[];

  DioException _offline(String path) => DioException(
    requestOptions: RequestOptions(path: path),
    type: DioExceptionType.connectionError,
  );

  @override
  Future<Map<String, dynamic>> getMap(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    if (!online) throw _offline(path);
    if (path == '/app/settings') {
      return {'emergencyNumber1': '122', 'emergencyNumber2': '123'};
    }
    return {};
  }

  @override
  Future<Map<String, dynamic>> post(String path, {Object? data}) async {
    if (!online) throw _offline(path);
    final body = data is Map
        ? Map<String, dynamic>.from(data)
        : <String, dynamic>{};
    posts.add((path: path, data: body));
    if (path == '/sos') {
      return {
        'alert': {'id': 'sos-1'},
        'delivered': true,
      };
    }
    return {};
  }
}

class _FixedLocationService implements LocationService {
  const _FixedLocationService();

  @override
  Future<LocationResult> current() async =>
      const LocationResult.ok(LatLng(30.1, 31.2));
}

Future<SharedPreferences> _preferences() async {
  SharedPreferences.setMockInitialValues({});
  return SharedPreferences.getInstance();
}

Future<_FakeSosApi> _pumpButton(
  WidgetTester tester, {
  required bool online,
  required List<Uri> opened,
}) async {
  final api = _FakeSosApi(await _preferences())..online = online;
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        preferencesProvider.overrideWithValue(api.preferences),
        apiClientProvider.overrideWithValue(api),
        locationServiceProvider.overrideWithValue(
          const _FixedLocationService(),
        ),
        urlOpenerProvider.overrideWithValue((uri) async {
          opened.add(uri);
          return true;
        }),
      ],
      child: const MaterialApp(
        home: Scaffold(
          body: Center(child: SosButton(orderId: 'o1')),
        ),
      ),
    ),
  );
  return api;
}

Future<void> _holdForTwoSeconds(WidgetTester tester) async {
  final gesture = await tester.startGesture(tester.getCenter(find.text('SOS')));
  await tester.pump(const Duration(milliseconds: 2100));
  await gesture.up();
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 400));
  await tester.pump();
}

void main() {
  testWidgets('a short tap never raises an alert', (tester) async {
    final api = await _pumpButton(tester, online: true, opened: []);

    final gesture = await tester.startGesture(
      tester.getCenter(find.text('SOS')),
    );
    await tester.pump(const Duration(milliseconds: 800));
    await gesture.up();
    await tester.pumpAndSettle();

    expect(find.text('استغاثة طارئة'), findsNothing);
    expect(api.posts, isEmpty);
  });

  testWidgets('holding the button sends the alert and confirms delivery', (
    tester,
  ) async {
    final opened = <Uri>[];
    final api = await _pumpButton(tester, online: true, opened: opened);

    await _holdForTwoSeconds(tester);
    await tester.pumpAndSettle();

    expect(find.text('وصل التنبيه لفريق الدعم'), findsOneWidget);
    expect(api.posts.single.path, '/sos');
    expect(api.posts.single.data['orderId'], 'o1');
    expect(api.posts.single.data['latitude'], 30.1);

    await tester.tap(find.text('122'));
    await tester.pump();
    expect(opened.single, telephoneUri('122'));

    await tester.tap(find.text('أنا بخير / إنذار خاطئ'));
    await tester.pumpAndSettle();

    expect(find.text('استغاثة طارئة'), findsNothing);
    expect(api.posts.last.path, '/sos/sos-1/cancel');
  });

  testWidgets('offline keeps the call buttons and retries until delivered', (
    tester,
  ) async {
    final opened = <Uri>[];
    final api = await _pumpButton(tester, online: false, opened: opened);

    await _holdForTwoSeconds(tester);
    await tester.pumpAndSettle();

    expect(find.text('لم يصل بعد، جارٍ إعادة المحاولة'), findsOneWidget);

    // The emergency numbers are always dialable, even with no API.
    await tester.tap(find.text('123'));
    await tester.pump();
    expect(opened.single, telephoneUri('123'));

    api.online = true;
    await tester.tap(find.text('إعادة المحاولة الآن'));
    await tester.pumpAndSettle();

    expect(find.text('وصل التنبيه لفريق الدعم'), findsOneWidget);

    await tester.tap(find.text('أنا بخير / إنذار خاطئ'));
    await tester.pumpAndSettle();
    expect(api.posts.last.path, '/sos/sos-1/cancel');
  });
}
