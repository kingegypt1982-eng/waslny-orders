import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:wasalny_orders/core/api_client.dart';
import 'package:wasalny_orders/core/texts.dart';
import 'package:wasalny_orders/screens/achievements_screen.dart';

void main() {
  setUp(() => appLanguage.value = 'ar');

  testWidgets('renders achievements summary and placeholder offers', (tester) async {
    final api = _FakeApi(await _prefs());
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          preferencesProvider.overrideWithValue(api.preferences),
          apiClientProvider.overrideWithValue(api),
        ],
        child: const MaterialApp(home: AchievementsScreen()),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(find.text('إنجازاتي'), findsOneWidget);
    expect(find.text('فضي'), findsOneWidget);
    expect(find.text('باقي 90 رحلة للوصول إلى ذهبي'), findsOneWidget);
    expect(find.text('إجمالي الرحلات'), findsOneWidget);
    expect(find.text('60'), findsOneWidget);
    expect(find.text('عروض وشركاء'), findsOneWidget);
    await tester.scrollUntilVisible(
      find.text('بطاقات هدايا'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    expect(find.text('بطاقات هدايا'), findsOneWidget);
    expect(find.text('قريبًا'), findsNWidgets(3));

    await tester.scrollUntilVisible(
      find.text('أسبوع'),
      -300,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('أسبوع'));
    await tester.pumpAndSettle();
    expect(find.text('ج.م 450.00'), findsOneWidget);
    expect(find.text('5'), findsOneWidget);
  });
}

Future<SharedPreferences> _prefs() async {
  SharedPreferences.setMockInitialValues({
    'session_user': jsonEncode({'id': 'captain-1', 'role': 'CAPTAIN'}),
  });
  return SharedPreferences.getInstance();
}

class _FakeApi extends ApiClient {
  _FakeApi(super.preferences);

  @override
  Future<Map<String, dynamic>> getMap(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    if (path == '/captains/me/achievements') {
      return {
        'rating': 4.75,
        'totalTrips': 60,
        'currency': 'EGP',
        'tier': {'key': 'SILVER', 'nameAr': 'فضي', 'minTrips': 50},
        'nextTier': {'key': 'GOLD', 'nameAr': 'ذهبي', 'minTrips': 150},
        'tripsToNextTier': 90,
        'progressPercent': 10,
        'periods': {
          'day': {'from': '2026-12-02T00:00:00.000Z', 'earnings': 180, 'completedTrips': 2},
          'week': {'from': '2026-11-30T00:00:00.000Z', 'earnings': 450, 'completedTrips': 5},
          'month': {'from': '2026-12-01T00:00:00.000Z', 'earnings': 1080, 'completedTrips': 12},
        },
      };
    }
    throw UnimplementedError(path);
  }
}
