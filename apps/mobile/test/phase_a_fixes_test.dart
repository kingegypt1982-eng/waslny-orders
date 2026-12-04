import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:wasalny_orders/core/api_client.dart';
import 'package:wasalny_orders/core/captain_profile.dart';
import 'package:wasalny_orders/core/post_login_route.dart';
import 'package:wasalny_orders/core/texts.dart';
import 'package:wasalny_orders/screens.dart';

void main() {
  setUp(() => appLanguage.value = 'ar');
  tearDown(() => appLanguage.value = 'ar');

  group('shared sign-in resolver', () {
    test('captain registration refreshes /auth/me once before the wizard',
        () async {
      final prefs = await _prefs(
        accessToken: 'token',
        user: {'id': 'c1', 'role': 'CAPTAIN'},
      );
      final api = _SessionApi(
        prefs,
        me: {'id': 'c1', 'role': 'CAPTAIN', 'name': 'Fresh'},
      );

      final resolved = await resolveSessionRoute(
        api,
        {'id': 'c1', 'role': 'CAPTAIN'},
        refresh: true,
        freshCaptainRegistration: true,
      );

      expect(resolved, isNotNull);
      expect(resolved!.route, '/captain-documents');
      expect(resolved.user['name'], 'Fresh');
      // Exactly one /auth/me call: the resolver does not also run the cold
      // start path in parallel.
      expect(api.calls, ['/auth/me']);
    });

    test('cold start refreshes once and resolves the relaunch route once',
        () async {
      final prefs = await _prefs(
        accessToken: 'token',
        user: {'id': 'c1', 'role': 'CAPTAIN'},
      );
      final api = _SessionApi(
        prefs,
        me: {'id': 'c1', 'role': 'CAPTAIN'},
      );

      final resolved = await resolveSessionRoute(
        api,
        {'id': 'c1', 'role': 'CAPTAIN'},
        refresh: true,
        relaunch: true,
      );

      expect(resolved, isNotNull);
      expect(resolved!.route, '/');
      expect(api.calls, ['/auth/me', '/captains/me', '/orders']);
    });

    test('a transient /auth/me failure keeps the saved session', () async {
      final prefs = await _prefs(
        accessToken: 'token',
        user: {'id': 'c1', 'role': 'CLIENT'},
      );
      final api = _FailingAuthApi(prefs);

      final resolved = await resolveSessionRoute(
        api,
        {'id': 'c1', 'role': 'CLIENT'},
        refresh: true,
        relaunch: true,
      );

      expect(resolved, isNotNull);
      expect(resolved!.route, '/');
      expect(prefs.getString('access_token'), 'token');
    });

    test('a 401 on /auth/me clears the session and returns null', () async {
      final prefs = await _prefs(
        accessToken: 'token',
        user: {'id': 'c1', 'role': 'CAPTAIN'},
      );
      final api = _UnauthorizedApi(prefs);

      final resolved = await resolveSessionRoute(
        api,
        {'id': 'c1', 'role': 'CAPTAIN'},
        refresh: true,
      );

      expect(resolved, isNull);
      expect(prefs.getString('access_token'), isNull);
    });
  });

  test('account providers refetch only when the user id changes', () async {
    final prefs = await _prefs(user: {'id': 'u1', 'role': 'CAPTAIN'});
    final api = _CountingApi(prefs);
    final container = ProviderContainer(
      overrides: [
        preferencesProvider.overrideWithValue(prefs),
        apiClientProvider.overrideWithValue(api),
      ],
    );
    addTearDown(container.dispose);

    await container.read(captainProfileProvider.future);
    await container.read(clientOrdersProvider.future);
    expect(api.profileCalls, 1);
    expect(api.orderCalls, 1);

    // A different account must never reuse the previous user's cached data.
    container.read(sessionProvider.notifier).state = {
      'id': 'u2',
      'role': 'CAPTAIN',
    };
    await container.read(captainProfileProvider.future);
    await container.read(clientOrdersProvider.future);
    expect(api.profileCalls, 2);
    expect(api.orderCalls, 2);

    // Re-setting the same id (e.g. a profile refresh) must not refetch.
    container.read(sessionProvider.notifier).state = {
      'id': 'u2',
      'role': 'CAPTAIN',
      'name': 'Same account',
    };
    await container.read(captainProfileProvider.future);
    await container.read(clientOrdersProvider.future);
    expect(api.profileCalls, 2);
    expect(api.orderCalls, 2);
  });

  group('captain documents loading', () {
    testWidgets('retries a network failure once automatically', (tester) async {
      final prefs = await _prefs();
      final api = _RetryApi(
        prefs,
        failures: 1,
        profile: _documentsProfile(),
      );
      await _pumpDocuments(tester, api);

      expect(api.mapCalls, 2);
      expect(find.text('بيانات المركبة'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('shows an Arabic error and a retry button after two failures',
        (tester) async {
      final prefs = await _prefs();
      final api = _RetryApi(
        prefs,
        failures: 2,
        profile: _documentsProfile(),
      );
      await _pumpDocuments(tester, api);

      expect(api.mapCalls, 2);
      expect(find.textContaining('تعذر تحميل بيانات حسابك'), findsOneWidget);
      expect(find.text('إعادة المحاولة'), findsOneWidget);

      await tester.tap(find.text('إعادة المحاولة'));
      await tester.pump();
      await tester.pumpAndSettle();

      expect(api.mapCalls, 3);
      expect(find.text('بيانات المركبة'), findsOneWidget);
    });
  });
}

Future<void> _pumpDocuments(WidgetTester tester, _RetryApi api) async {
  final container = ProviderContainer(
    overrides: [
      preferencesProvider.overrideWithValue(api.preferences),
      apiClientProvider.overrideWithValue(api),
    ],
  );
  addTearDown(container.dispose);
  await tester.pumpWidget(
    UncontrolledProviderScope(
      container: container,
      child: MaterialApp.router(routerConfig: _documentsRouter()),
    ),
  );
  // Let the first request fail and the one-second auto retry fire.
  await tester.pump();
  await tester.pump(const Duration(seconds: 1));
  await tester.pumpAndSettle();
}

GoRouter _documentsRouter() => GoRouter(
      initialLocation: '/captain-documents',
      routes: [
        GoRoute(
          path: '/captain-documents',
          builder: (context, state) => const CaptainDocumentsScreen(),
        ),
        GoRoute(
          path: '/',
          builder: (context, state) => const Scaffold(body: Text('home')),
        ),
      ],
    );

Future<SharedPreferences> _prefs({
  String? accessToken,
  Map<String, dynamic>? user,
}) async {
  SharedPreferences.setMockInitialValues({
    'access_token': ?accessToken,
    'session_user': ?(user == null ? null : jsonEncode(user)),
  });
  return SharedPreferences.getInstance();
}

Map<String, dynamic> _documentsProfile() => {
      'status': 'PENDING',
      'nationalIdLast4': '2345',
      'nationalIdDocument': 'uploaded',
      'nationalIdBackDocument': 'uploaded',
      'profilePhotoDocument': 'uploaded',
      'licenseNumber': 'LIC-999',
      'licenseDocument': 'uploaded',
      'licenseBackDocument': 'uploaded',
      'vehicleRegistrationNumber': 'REG-123',
      'vehiclePlate': '2173 ج ك ب',
      'vehicleMake': 'Honda',
      'vehicleModel': 'CG125',
      'vehicleColor': 'Black',
      'vehicleDocument': 'uploaded',
      'vehicleBackDocument': 'uploaded',
      'vehiclePhotoDocument': 'uploaded',
      'governorate': 'Cairo',
      'dateOfBirth': null,
      'user': {'phone': '01012345678'},
    };

class _SessionApi extends ApiClient {
  _SessionApi(super.preferences, {this.me});

  final Map<String, dynamic>? me;
  final List<String> calls = [];

  @override
  Future<Map<String, dynamic>> getMap(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    calls.add(path);
    if (path == '/auth/me') return Map<String, dynamic>.from(me ?? {});
    if (path == '/captains/me') return {'status': 'ACTIVE'};
    return <String, dynamic>{};
  }

  @override
  Future<List<dynamic>> getList(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    calls.add(path);
    return <dynamic>[];
  }
}

class _FailingAuthApi extends ApiClient {
  _FailingAuthApi(super.preferences);

  @override
  Future<Map<String, dynamic>> getMap(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    if (path == '/auth/me') {
      throw DioException(
        requestOptions: RequestOptions(path: path),
        response: Response(
          requestOptions: RequestOptions(path: path),
          statusCode: 500,
          data: {'message': 'Internal error'},
        ),
      );
    }
    return <String, dynamic>{};
  }

  @override
  Future<List<dynamic>> getList(
    String path, {
    Map<String, dynamic>? query,
  }) async =>
      <dynamic>[];
}

class _UnauthorizedApi extends ApiClient {
  _UnauthorizedApi(super.preferences);

  @override
  Future<Map<String, dynamic>> getMap(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    throw DioException(
      requestOptions: RequestOptions(path: path),
      response: Response(
        requestOptions: RequestOptions(path: path),
        statusCode: 401,
        data: {'message': 'Unauthorized'},
      ),
    );
  }
}

class _CountingApi extends ApiClient {
  _CountingApi(super.preferences);

  int profileCalls = 0;
  int orderCalls = 0;

  @override
  Future<Map<String, dynamic>> getMap(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    if (path == '/captains/me') {
      profileCalls++;
      return {'status': 'ACTIVE'};
    }
    return <String, dynamic>{};
  }

  @override
  Future<List<dynamic>> getList(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    orderCalls++;
    return <dynamic>[];
  }
}

class _RetryApi extends ApiClient {
  _RetryApi(super.preferences, {required this.failures, required this.profile});

  int failures;
  final Map<String, dynamic> profile;
  int mapCalls = 0;

  @override
  Future<Map<String, dynamic>> getMap(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    if (path != '/captains/me') return <String, dynamic>{};
    mapCalls++;
    if (failures > 0) {
      failures--;
      throw DioException(
        requestOptions: RequestOptions(path: path),
        type: DioExceptionType.connectionError,
      );
    }
    return Map<String, dynamic>.from(profile);
  }
}
