import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:wasalny_orders/core/api_client.dart';
import 'package:wasalny_orders/screens/rating_screen.dart';

void main() {
  testWidgets('submits the chosen stars and comment then thanks the client', (
    tester,
  ) async {
    final api = _RatingApi(await _preferences());

    await _pumpRating(tester, api);

    expect(find.text('قيّم رحلتك'), findsOneWidget);
    expect(find.byKey(const ValueKey('skip-rating-button')), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('rating-star-4')));
    await tester.enterText(
      find.byKey(const ValueKey('rating-comment-field')),
      'سائق محترم',
    );
    await tester.tap(find.byKey(const ValueKey('submit-rating-button')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(api.ratingPosts, [
      {'stars': 4, 'comment': 'سائق محترم'},
    ]);
    expect(find.byKey(const ValueKey('rating-thank-you')), findsOneWidget);
    expect(find.text('شكرًا لتقييمك!'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('home-after-rating-button')),
      findsOneWidget,
    );
  });

  testWidgets('blocks a double submit while the first request is in flight', (
    tester,
  ) async {
    final api = _RatingApi(await _preferences());
    final pending = Completer<Map<String, dynamic>>();
    api.completer = pending;

    await _pumpRating(tester, api);

    await tester.tap(find.byKey(const ValueKey('submit-rating-button')));
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('submit-rating-button')));
    await tester.pump();

    expect(api.ratingPosts, hasLength(1));

    pending.complete({'stars': 5});
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(api.ratingPosts, hasLength(1));
    expect(find.byKey(const ValueKey('rating-thank-you')), findsOneWidget);
  });

  testWidgets('shows a saved rating instead of the form', (tester) async {
    final api = _RatingApi(await _preferences());
    api.savedRating = {'stars': 3, 'comment': 'جيد'};

    await _pumpRating(tester, api);

    expect(find.byKey(const ValueKey('rating-already-card')), findsOneWidget);
    expect(find.byKey(const ValueKey('submit-rating-button')), findsNothing);
  });

  testWidgets('respects a server duplicate rejection with an Arabic message', (
    tester,
  ) async {
    final api = _RatingApi(await _preferences());
    api.conflict = true;

    await _pumpRating(tester, api);

    await tester.tap(find.byKey(const ValueKey('submit-rating-button')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(find.byKey(const ValueKey('rating-already-card')), findsOneWidget);
    expect(find.text('لقد قيّمت هذه الرحلة بالفعل. شكرًا لك!'), findsOneWidget);
    expect(find.byKey(const ValueKey('submit-rating-button')), findsNothing);
  });

  testWidgets('keeps the form on a network failure and retries in Arabic', (
    tester,
  ) async {
    final api = _RatingApi(await _preferences());
    api.networkError = true;

    await _pumpRating(tester, api);

    await tester.tap(find.byKey(const ValueKey('submit-rating-button')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(find.byKey(const ValueKey('rating-error')), findsOneWidget);
    expect(
      find.text('تعذر الاتصال بالخادم. تحقق من اتصال الإنترنت ثم أعد المحاولة.'),
      findsOneWidget,
    );
    expect(find.byKey(const ValueKey('retry-rating-button')), findsOneWidget);
    expect(find.byKey(const ValueKey('submit-rating-button')), findsOneWidget);

    api.networkError = false;
    await tester.tap(find.byKey(const ValueKey('retry-rating-button')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(api.ratingPosts, hasLength(2));
    expect(find.byKey(const ValueKey('rating-thank-you')), findsOneWidget);
  });

  testWidgets('skip closes the optional screen and returns to tracking', (
    tester,
  ) async {
    final api = _RatingApi(await _preferences());
    final router = GoRouter(
      initialLocation: '/',
      routes: [
        GoRoute(path: '/', builder: (_, _) => const Text('home')),
        GoRoute(
          path: '/rate/:id',
          builder: (_, state) =>
              RatingScreen(orderId: state.pathParameters['id']!),
        ),
      ],
    );
    addTearDown(router.dispose);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [apiClientProvider.overrideWithValue(api)],
        child: MaterialApp.router(routerConfig: router),
      ),
    );
    await tester.pump();

    router.push('/rate/order-1');
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(find.byKey(const ValueKey('rating-screen')), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('skip-rating-button')));
    await tester.pumpAndSettle();

    expect(find.text('home'), findsOneWidget);
    expect(find.byKey(const ValueKey('rating-screen')), findsNothing);
    expect(api.ratingPosts, isEmpty);
  });
}

Future<SharedPreferences> _preferences() async {
  SharedPreferences.resetStatic();
  SharedPreferences.setMockInitialValues({
    'session_user': '{"id":"client-1","role":"CLIENT"}',
  });
  return SharedPreferences.getInstance();
}

Future<void> _pumpRating(WidgetTester tester, _RatingApi api) async {
  await tester.pumpWidget(
    ProviderScope(
      overrides: [apiClientProvider.overrideWithValue(api)],
      child: const MaterialApp(home: RatingScreen(orderId: 'order-1')),
    ),
  );
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 50));
}

class _RatingApi extends ApiClient {
  _RatingApi(super.preferences);

  final ratingPosts = <Map<String, dynamic>>[];
  Map<String, dynamic>? savedRating;
  bool conflict = false;
  bool networkError = false;
  Completer<Map<String, dynamic>>? completer;

  @override
  Future<Map<String, dynamic>> getMap(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    if (path.endsWith('/rating')) {
      return savedRating == null
          ? <String, dynamic>{}
          : Map<String, dynamic>.from(savedRating!);
    }
    return <String, dynamic>{};
  }

  @override
  Future<Map<String, dynamic>> post(String path, {Object? data}) {
    if (!path.endsWith('/rating')) return Future.value({});
    ratingPosts.add(data is Map ? Map<String, dynamic>.from(data) : {});
    final request = RequestOptions(path: path);
    if (networkError) {
      return Future.error(
        DioException(requestOptions: request, type: DioExceptionType.connectionError),
      );
    }
    if (conflict) {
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
    if (completer != null) return completer!.future;
    savedRating = Map<String, dynamic>.from(
      ratingPosts.last.isEmpty ? {'stars': 5} : ratingPosts.last,
    );
    return Future.value(Map<String, dynamic>.from(savedRating!));
  }
}
