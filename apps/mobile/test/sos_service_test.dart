import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:wasalny_orders/core/api_client.dart';
import 'package:wasalny_orders/core/sos_service.dart';

Future<SharedPreferences> _preferences() async {
  SharedPreferences.setMockInitialValues({});
  return SharedPreferences.getInstance();
}

class _FakeSosApi extends ApiClient {
  _FakeSosApi(super.preferences);

  bool online = true;
  Map<String, dynamic>? settings;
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
      return settings ?? {'emergencyNumber1': '122', 'emergencyNumber2': '123'};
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
        'alert': {'id': 'sos-${posts.length}'},
        'delivered': true,
      };
    }
    return {};
  }
}

void main() {
  test(
    'uses the built-in 122/123 defaults when settings cannot be fetched',
    () async {
      final api = _FakeSosApi(await _preferences())..online = false;
      final service = SosService(api, api.preferences);

      final settings = await service.loadSettings();

      expect(settings.number1, defaultEmergencyNumber1);
      expect(settings.number2, defaultEmergencyNumber2);
    },
  );

  test('caches fetched numbers and reuses them offline', () async {
    final api = _FakeSosApi(await _preferences())
      ..settings = {'emergencyNumber1': '126', 'emergencyNumber2': '128'};
    final service = SosService(api, api.preferences);

    final online = await service.loadSettings();
    expect(online.number1, '126');
    expect(online.number2, '128');

    api.online = false;
    final offline = await service.loadSettings();
    expect(offline.number1, '126');
    expect(offline.number2, '128');
  });

  test('rejects malformed settings field-by-field', () {
    final settings = SosSettings.fromJson({
      'emergencyNumber1': 'abc',
      'emergencyNumber2': '129',
    });

    expect(settings.number1, defaultEmergencyNumber1);
    expect(settings.number2, '129');
  });

  test('sends the order and coordinates and leaves nothing queued', () async {
    final api = _FakeSosApi(await _preferences());
    final service = SosService(api, api.preferences);

    final result = await service.send(
      orderId: 'o1',
      latitude: 30.1,
      longitude: 31.2,
    );

    expect(result.delivered, isTrue);
    expect(result.alertId, 'sos-1');
    expect(service.pendingAlerts(), isEmpty);
    expect(api.posts.single.path, '/sos');
    expect(api.posts.single.data, {
      'orderId': 'o1',
      'latitude': 30.1,
      'longitude': 31.2,
    });
  });

  test('keeps an offline alert queued and delivers it on retry', () async {
    final api = _FakeSosApi(await _preferences())..online = false;
    final service = SosService(api, api.preferences);

    final result = await service.send(orderId: 'o1', latitude: 30.1);
    expect(result.delivered, isFalse);
    expect(service.pendingAlerts(), hasLength(1));
    expect(service.hasPending(result.localId), isTrue);

    api.online = true;
    final delivered = await service.retryPending();

    expect(delivered, 1);
    expect(service.pendingAlerts(), isEmpty);
    expect(api.posts.single.path, '/sos');
    expect(api.posts.single.data['orderId'], 'o1');
  });

  test('retry reports the server id for the queued alert', () async {
    final api = _FakeSosApi(await _preferences())..online = false;
    final service = SosService(api, api.preferences);
    final sent = await service.send(orderId: 'o1');

    api.online = true;
    final retried = await service.retry(sent.localId);

    expect(retried.delivered, isTrue);
    expect(retried.alertId, 'sos-1');
    expect(service.pendingAlerts(), isEmpty);
  });

  test(
    'a background retry still lets the dialog cancel the right alert',
    () async {
      final api = _FakeSosApi(await _preferences())..online = false;
      final service = SosService(api, api.preferences);
      final sent = await service.send(orderId: 'o1');

      api.online = true;
      expect(await service.retryPending(), 1);

      // The dialog retries after the queue is already empty: it must still learn
      // the server id so "I am safe" cancels the delivered alert.
      final retried = await service.retry(sent.localId);
      expect(retried.delivered, isTrue);
      expect(retried.alertId, 'sos-1');
    },
  );

  test('cancels a delivered alert and discards an undelivered one', () async {
    final api = _FakeSosApi(await _preferences());
    final service = SosService(api, api.preferences);

    expect(await service.cancel('sos-9'), isTrue);
    expect(api.posts.single.path, '/sos/sos-9/cancel');
    expect(api.posts.single.data['note'], contains('بخير'));

    api.online = false;
    final queued = await service.send();
    await service.discard(queued.localId);
    expect(service.pendingAlerts(), isEmpty);
  });

  test('a failed cancel keeps the alert and reports false', () async {
    final api = _FakeSosApi(await _preferences())..online = false;
    final service = SosService(api, api.preferences);

    expect(await service.cancel('sos-9'), isFalse);
  });
}
