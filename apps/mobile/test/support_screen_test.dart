import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:wasalny_orders/core/api_client.dart';
import 'package:wasalny_orders/screens/support_screen.dart';

void main() {
  group('SupportScreen', () {
    testWidgets('lists the user tickets with status and category', (tester) async {
      final api = _SupportApiClient(await _preferences());
      await _pump(tester, api, '/support');

      expect(find.text('رصيد المحفظة'), findsOneWidget);
      expect(find.text('تم الرد'), findsOneWidget);
      expect(find.text('المدفوعات'), findsOneWidget);
      expect(find.text('تذكرة جديدة'), findsWidgets);
    });

    testWidgets('shows an empty state when there are no tickets', (tester) async {
      final api = _SupportApiClient(await _preferences())..items = [];
      await _pump(tester, api, '/support');

      expect(find.text('لا توجد تذاكر دعم بعد'), findsOneWidget);
    });
  });

  group('SupportCreateScreen', () {
    testWidgets('sends the ticket and opens its conversation', (tester) async {
      final api = _SupportApiClient(await _preferences());
      await _pump(tester, api, '/support/new');

      final fields = find.byType(TextField);
      await tester.enterText(fields.at(0), 'خصم مكرر');
      await tester.enterText(fields.at(1), 'تم خصم المبلغ مرتين من المحفظة.');
      await tester.drag(find.byType(ListView), const Offset(0, -600));
      await tester.pumpAndSettle();
      await tester.tap(find.text('إرسال التذكرة'));
      await tester.pumpAndSettle();

      expect(api.createdTicket, isNotNull);
      expect(api.createdTicket!['subject'], 'خصم مكرر');
      expect(api.createdTicket!['category'], 'ACCOUNT');
      expect(find.text('محادثة t-new'), findsOneWidget);
    });
  });

  group('SupportConversationScreen', () {
    testWidgets('shows both sides and sends a reply', (tester) async {
      final api = _SupportApiClient(await _preferences());
      await _pump(tester, api, '/support/t1');

      expect(find.text('رصيد المحفظة'), findsOneWidget);
      expect(find.text('تم خصم المبلغ مرتين.'), findsOneWidget);
      expect(find.text('جارٍ مراجعة طلبك.'), findsOneWidget);

      await tester.enterText(find.byType(TextField).first, 'شكرًا على المتابعة');
      await tester.tap(find.byIcon(Icons.send_rounded));
      await tester.pumpAndSettle();

      expect(api.repliedBody, 'شكرًا على المتابعة');
    });

    testWidgets('hides the composer when the ticket is closed', (tester) async {
      final api = _SupportApiClient(await _preferences())
        ..detail = {
          'id': 't1',
          'subject': 'رصيد المحفظة',
          'category': 'PAYMENT',
          'status': 'CLOSED',
          'createdAt': '2026-12-03T09:00:00.000Z',
          'lastActivityAt': '2026-12-03T09:30:00.000Z',
          'messages': <dynamic>[],
        };
      await _pump(tester, api, '/support/t1');

      expect(find.textContaining('هذه التذكرة مغلقة'), findsOneWidget);
      expect(find.byIcon(Icons.send_rounded), findsNothing);
    });
  });
}

Future<SharedPreferences> _preferences() async {
  SharedPreferences.setMockInitialValues({});
  return SharedPreferences.getInstance();
}

const _ticket = {
  'id': 't1',
  'subject': 'رصيد المحفظة',
  'category': 'PAYMENT',
  'status': 'ANSWERED',
  'createdAt': '2026-12-03T09:00:00.000Z',
  'lastActivityAt': '2026-12-03T09:30:00.000Z',
  'messages': [
    {
      'id': 'm1',
      'body': 'تم خصم المبلغ مرتين.',
      'isAdmin': false,
      'createdAt': '2026-12-03T09:00:00.000Z',
    },
  ],
};

Future<void> _pump(
  WidgetTester tester,
  _SupportApiClient api,
  String location,
) async {
  final router = GoRouter(
    initialLocation: location,
    routes: [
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
        builder: (context, state) => state.pathParameters['id'] == 't-new'
            ? Scaffold(body: Text('محادثة ${state.pathParameters['id']}'))
            : SupportConversationScreen(
                ticketId: state.pathParameters['id']!,
              ),
      ),
    ],
  );
  addTearDown(router.dispose);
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

class _SupportApiClient extends ApiClient {
  _SupportApiClient(super.preferences);

  List<dynamic> items = [_ticket];
  Map<String, dynamic> detail = {
    'id': 't1',
    'subject': 'رصيد المحفظة',
    'category': 'PAYMENT',
    'status': 'OPEN',
    'createdAt': '2026-12-03T09:00:00.000Z',
    'lastActivityAt': '2026-12-03T09:30:00.000Z',
    'messages': [
      {
        'id': 'm1',
        'body': 'تم خصم المبلغ مرتين.',
        'isAdmin': false,
        'createdAt': '2026-12-03T09:00:00.000Z',
        'sender': {'id': 'u1', 'name': 'Karim', 'role': 'CLIENT'},
      },
      {
        'id': 'm2',
        'body': 'جارٍ مراجعة طلبك.',
        'isAdmin': true,
        'createdAt': '2026-12-03T09:30:00.000Z',
        'sender': {'id': 'admin', 'name': 'Admin', 'role': 'ADMIN'},
      },
    ],
  };
  Map<String, dynamic>? createdTicket;
  String? repliedBody;

  @override
  Future<Map<String, dynamic>> getMap(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    if (path == '/support/tickets') {
      return {'items': items, 'nextCursor': null};
    }
    if (path == '/support/tickets/t1') return detail;
    throw StateError('unexpected GET $path');
  }

  @override
  Future<Map<String, dynamic>> post(String path, {Object? data}) async {
    if (path == '/support/tickets') {
      createdTicket = Map<String, dynamic>.from(data! as Map);
      return {'id': 't-new'};
    }
    if (path == '/support/tickets/t1/messages') {
      repliedBody = (data! as Map)['body']?.toString();
      return {'id': 'm3'};
    }
    throw StateError('unexpected POST $path');
  }
}
