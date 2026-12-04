import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:wasalny_orders/core/api_client.dart';
import 'package:wasalny_orders/core/texts.dart';
import 'package:wasalny_orders/core/url_opener.dart';
import 'package:wasalny_orders/screens.dart' show WalletScreen;

void main() {
  setUp(() => appLanguage.value = 'en');

  testWidgets('captain wallet renders Decimal strings without a type error', (
    tester,
  ) async {
    final api = _WalletApi(await _preferences());
    await tester.pumpWidget(_app(api));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(tester.takeException(), isNull);
    expect(find.text('EGP 39.44'), findsOneWidget);
    expect(find.text('Minimum to receive orders: EGP 50.00'), findsOneWidget);
    expect(
      find.text('Your balance is below the minimum; new orders are paused.'),
      findsOneWidget,
    );
    expect(find.text('TOP UP'), findsOneWidget);
    expect(find.text('EGP 10.00'), findsOneWidget);
    expect(find.textContaining('Outstanding advance'), findsNothing);
  });

  testWidgets('shows the outstanding advance debt when it is positive', (
    tester,
  ) async {
    final api = _WalletApi(await _preferences())..advanceDebt = '75.00';
    await tester.pumpWidget(_app(api));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(
      find.text('Outstanding advance: EGP 75.00 (auto-repaid from top-ups)'),
      findsOneWidget,
    );
  });

  testWidgets('top-up quotes the fee, opens checkout and polls until paid', (
    tester,
  ) async {
    final api = _WalletApi(await _preferences());
    Uri? opened;
    await tester.pumpWidget(
      _app(
        api,
        onOpen: (uri) async {
          opened = uri;
          return true;
        },
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    await tester.tap(find.text('Add funds'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '95');
    await tester.tap(find.text('Continue'));
    // Never pumpAndSettle once the pending banner spinner is on screen.
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    for (var i = 0; i < 5; i++) {
      await tester.pump(const Duration(milliseconds: 10));
    }

    expect(api.postedAmount, 95);
    expect(find.text('Top-up summary'), findsOneWidget);
    expect(find.text('EGP 95.00'), findsOneWidget); // wallet credit
    expect(find.text('EGP 5.00'), findsOneWidget); // service fee
    expect(find.text('EGP 100.00'), findsOneWidget); // total to pay

    await tester.tap(find.text('Pay now'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 10));
    }

    expect(opened?.toString(), 'https://pay.kashier.io/session/tu1');
    expect(
      find.text('Waiting for the EGP 95.00 top-up to be confirmed…'),
      findsOneWidget,
    );

    api.status = 'SUCCEEDED';
    api.balance = '134.44';
    await tester.pump(const Duration(seconds: 4)); // periodic poll fires
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 10));
    }

    expect(find.text('EGP 134.44'), findsOneWidget);
    expect(find.text('Wallet topped up successfully.'), findsOneWidget);
  });

  testWidgets('top-up surfaces the server error for an out-of-range amount', (
    tester,
  ) async {
    final api = _WalletApi(await _preferences())..postError = true;
    await tester.pumpWidget(_app(api));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    await tester.tap(find.text('Add funds'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '10');
    await tester.tap(find.text('Continue'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    for (var i = 0; i < 5; i++) {
      await tester.pump(const Duration(milliseconds: 10));
    }

    expect(
      find.text('تعذر إتمام الطلب. تحقق من البيانات وحاول مجددًا.'),
      findsOneWidget,
    );
    expect(find.text('Top-up summary'), findsNothing);
  });

  testWidgets('a double tap cannot create two top-ups', (tester) async {
    final api = _WalletApi(await _preferences());
    await tester.pumpWidget(_app(api));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    await tester.tap(find.text('Add funds'));
    await tester.pump();
    // The button is disabled the moment a top-up is being created.
    expect(
      tester
          .widget<OutlinedButton>(
            find.widgetWithText(OutlinedButton, 'Add funds'),
          )
          .onPressed,
      isNull,
    );
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '95');
    await tester.tap(find.text('Continue'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    for (var i = 0; i < 5; i++) {
      await tester.pump(const Duration(milliseconds: 10));
    }

    expect(api.postCount, 1);
  });

  testWidgets('a slow confirmation reassures the captain instead of failing', (
    tester,
  ) async {
    final api = _WalletApi(await _preferences());
    await tester.pumpWidget(
      _app(api, pollInterval: const Duration(seconds: 1), maxPolls: 1),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    await tester.tap(find.text('Add funds'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '95');
    await tester.tap(find.text('Continue'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    for (var i = 0; i < 5; i++) {
      await tester.pump(const Duration(milliseconds: 10));
    }

    await tester.tap(find.text('Pay now'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 10));
    }

    // Let the (short) poll budget run out while the top-up stays PENDING.
    await tester.pump(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 1));
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 10));
    }

    expect(find.textContaining('still being confirmed'), findsOneWidget);
    expect(find.text('Wallet topped up successfully.'), findsNothing);
    expect(find.textContaining('failed'), findsNothing);
    expect(find.textContaining('expired'), findsNothing);
  });

  testWidgets('the wallet is fully Arabic when the app language is Arabic', (
    tester,
  ) async {
    appLanguage.value = 'ar';
    addTearDown(() => appLanguage.value = 'en');
    final api = _WalletApi(await _preferences())..advanceDebt = '75.00';
    await tester.pumpWidget(_app(api));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(find.text('محفظة المندوب'), findsOneWidget);
    expect(
      find.text('السلفة المستحقة: ج.م 75.00 (تُخصم تلقائيًا من الشحن)'),
      findsOneWidget,
    );
    expect(find.text('الرصيد المتاح'), findsOneWidget);
    expect(find.text('ج.م 39.44'), findsOneWidget);
    expect(
      find.text('الحد الأدنى لاستقبال الطلبات: ج.م 50.00'),
      findsOneWidget,
    );
    expect(
      find.text('رصيدك أقل من الحد الأدنى؛ استقبال الطلبات متوقف.'),
      findsOneWidget,
    );
    expect(find.text('شحن الرصيد'), findsOneWidget);
    expect(find.text('المعاملات'), findsOneWidget);
    expect(find.text('شحن رصيد'), findsOneWidget); // transaction type
    expect(find.text('ج.م 10.00'), findsOneWidget); // transaction amount
    // No English leaks through.
    expect(find.text('EGP 39.44'), findsNothing);
    expect(find.text('Captain wallet'), findsNothing);
  });

  testWidgets('the top-up summary is Arabic when the app language is Arabic', (
    tester,
  ) async {
    appLanguage.value = 'ar';
    addTearDown(() => appLanguage.value = 'en');
    final api = _WalletApi(await _preferences());
    await tester.pumpWidget(_app(api));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    await tester.tap(find.text('شحن الرصيد'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '95');
    await tester.tap(find.text('متابعة'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    for (var i = 0; i < 5; i++) {
      await tester.pump(const Duration(milliseconds: 10));
    }

    expect(find.text('ملخص الشحن'), findsOneWidget);
    expect(find.text('رصيد المحفظة'), findsOneWidget);
    expect(find.text('رسوم الخدمة'), findsOneWidget);
    expect(find.text('الإجمالي المطلوب'), findsOneWidget);
    expect(find.text('ج.م 95.00'), findsOneWidget);
    expect(find.text('ج.م 100.00'), findsOneWidget);

    await tester.tap(find.text('ادفع الآن'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 10));
    }

    expect(find.text('في انتظار تأكيد شحن 95.00…'), findsOneWidget);
    expect(find.text('تحقق الآن'), findsOneWidget);
    expect(find.text('افتح صفحة الدفع'), findsOneWidget);
  });

  testWidgets('the pending banner can reopen the checkout page manually', (
    tester,
  ) async {
    final api = _WalletApi(await _preferences());
    final opened = <Uri>[];
    await tester.pumpWidget(
      _app(
        api,
        onOpen: (uri) async {
          opened.add(uri);
          return true;
        },
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    await tester.tap(find.text('Add funds'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '95');
    await tester.tap(find.text('Continue'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    for (var i = 0; i < 5; i++) {
      await tester.pump(const Duration(milliseconds: 10));
    }

    await tester.tap(find.text('Pay now'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 10));
    }

    // The automatic launch happens once, right after the sheet is confirmed.
    expect(opened, hasLength(1));
    expect(find.text('Open payment page'), findsOneWidget);

    // A manual tap (never blocked by pop-up blockers) reopens the same URL.
    await tester.tap(find.text('Open payment page'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));

    expect(opened, hasLength(2));
    expect(opened.last.toString(), 'https://pay.kashier.io/session/tu1');
  });

  // ---- Advance request UI ----

  testWidgets('shows the advance limit, open advances and the request button', (
    tester,
  ) async {
    final api = _WalletApi(await _preferences())
      ..profile = {'status': 'ACTIVE'}
      ..advances = _limits(
        availableNow: 100,
        openTotal: 300,
        items: [
          {
            'id': 'adv1',
            'status': 'OPEN',
            'remainingAmount': '300.00',
            'createdAt': '2026-11-01T00:00:00.000Z',
          },
        ],
      );
    await _pumpWallet(tester, api);

    // min(200 per advance, 400 open − 300 open) = 100.
    expect(
      find.text('Available advance limit now: EGP 100.00'),
      findsOneWidget,
    );
    expect(
      find.text('Open advances: EGP 300.00 of EGP 400.00'),
      findsOneWidget,
    );
    expect(find.text('Open advance — remaining: EGP 300.00'), findsOneWidget);
    expect(find.text('No advance requests yet'), findsOneWidget);
    expect(_requestButton(tester).onPressed, isNotNull);
  });

  testWidgets('caps the amount at the shown limit and sends the chosen reason', (
    tester,
  ) async {
    final api = _WalletApi(await _preferences())
      ..profile = {'status': 'ACTIVE'}
      ..advances = _limits(availableNow: 100, openTotal: 0);
    await _pumpWallet(tester, api);

    await tester.tap(find.text('Request advance'));
    await tester.pumpAndSettle();

    expect(
      find.widgetWithText(
        AlertDialog,
        'Available advance limit now: EGP 100.00',
      ),
      findsOneWidget,
    );
    expect(
      find.text(
        'The advance is automatically deducted from your first successful top-up.',
      ),
      findsOneWidget,
    );

    // Over the limit: blocked on the client, nothing is sent.
    await tester.enterText(find.byType(TextField).first, '150');
    await _sendRequest(tester);
    expect(
      find.text('The amount exceeds your available limit (EGP 100.00).'),
      findsOneWidget,
    );
    expect(api.advanceRequestCount, 0);

    // A reason is still required.
    await tester.enterText(find.byType(TextField).first, '80');
    await _sendRequest(tester);
    expect(find.text('Choose a reason.'), findsOneWidget);
    expect(api.advanceRequestCount, 0);

    await tester.tap(find.text('No charging station nearby'));
    await tester.pump();
    await _sendRequest(tester);

    expect(api.advanceRequestCount, 1);
    expect(api.postedAdvanceAmount, 80);
    // The stored reason is always the Arabic preset, whatever UI language is
    // selected, so the admin feed and the history stay identical.
    expect(api.postedReason, 'لا توجد نقطة شحن قريبة');
    expect(find.text('Advance request sent.'), findsOneWidget);
    // The new PENDING request takes over the screen and the button.
    expect(find.text('Pending review'), findsOneWidget);
    expect(find.text('Cancel request'), findsOneWidget);
    expect(_requestButton(tester).onPressed, isNull);
    expect(
      find.text('You already have an advance request under review.'),
      findsOneWidget,
    );
  });

  testWidgets('sends the free-text reason behind the "Other" chip', (
    tester,
  ) async {
    final api = _WalletApi(await _preferences())
      ..profile = {'status': 'ACTIVE'}
      ..advances = _limits(availableNow: 200, openTotal: 0);
    await _pumpWallet(tester, api);

    await tester.tap(find.text('Request advance'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).first, '120');
    await tester.tap(find.text('Other'));
    await tester.pump();
    expect(find.byType(TextField), findsNWidgets(2));
    await tester.enterText(find.byType(TextField).last, 'Car broke down');
    await _sendRequest(tester);

    expect(api.advanceRequestCount, 1);
    expect(api.postedReason, 'Car broke down');
  });

  testWidgets(
    'shows Arabic-only errors for 403, 409, 422 and network failures',
    (tester) async {
      final api = _WalletApi(await _preferences())
        ..profile = {'status': 'ACTIVE'}
        ..advances = _limits(availableNow: 200, openTotal: 0);
      await _pumpWallet(tester, api);

      await tester.tap(find.text('Request advance'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField).first, '100');
      await tester.tap(find.text('No charging station nearby'));
      await tester.pump();

      const cases = <int, String>{
        403: 'حسابك غير نشط حاليًا؛ لا يمكن طلب السلفة. تواصل مع الإدارة.',
        409: 'لديك بالفعل طلب سلفة قيد المراجعة.',
        422: 'المبلغ يتجاوز الحد المتاح للسلفة. راجع الحد المتاح وحاول مجددًا.',
      };
      for (final entry in cases.entries) {
        api.advanceRequestError = _serverError(
          entry.key,
          'English server text ${entry.key}',
        );
        await _sendRequest(tester);
        expect(find.text(entry.value), findsOneWidget);
        expect(find.textContaining('English server text'), findsNothing);
      }

      api.advanceRequestError = _networkError();
      await _sendRequest(tester);
      expect(
        find.text(
          'تعذّر الاتصال بالخادم. تحقق من اتصالك بالإنترنت وحاول مجددًا.',
        ),
        findsOneWidget,
      );
      expect(find.text('Advance request sent.'), findsNothing);
      expect(api.advanceRequestCount, 0);
    },
  );

  testWidgets('cancels a pending request and re-enables the request button', (
    tester,
  ) async {
    final api = _WalletApi(await _preferences())
      ..profile = {'status': 'ACTIVE'}
      ..advances = _limits(availableNow: 200, openTotal: 0)
      ..advanceRequests = [
        {
          'id': 'req9',
          'status': 'PENDING',
          'amount': 150,
          'reason': 'Fuel money',
          'createdAt': '2026-12-01T09:00:00.000Z',
        },
      ];
    await _pumpWallet(tester, api);

    expect(find.text('Pending review'), findsOneWidget);
    expect(find.text('Reason: Fuel money'), findsOneWidget);
    expect(_requestButton(tester).onPressed, isNull);
    expect(
      find.text('You already have an advance request under review.'),
      findsOneWidget,
    );

    await tester.tap(find.text('Cancel request'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    expect(api.cancelCount, 1);
    expect(find.text('Advance request cancelled.'), findsOneWidget);
    expect(find.text('Cancelled'), findsOneWidget);
    expect(_requestButton(tester).onPressed, isNotNull);
  });

  testWidgets('shows the approved state of the last request', (tester) async {
    final api = _WalletApi(await _preferences())
      ..profile = {'status': 'ACTIVE'}
      ..advances = _limits(availableNow: 50, openTotal: 350)
      ..advanceRequests = [
        {
          'id': 'req4',
          'status': 'APPROVED',
          'amount': 150,
          'reason': 'Fuel money',
          'createdAt': '2026-12-01T09:00:00.000Z',
        },
      ];
    await _pumpWallet(tester, api);

    expect(find.text('Approved'), findsOneWidget);
    expect(find.text('EGP 150.00'), findsOneWidget);
    expect(find.text('Reason: Fuel money'), findsOneWidget);
    expect(find.text('Cancel request'), findsNothing);
    expect(_requestButton(tester).onPressed, isNotNull);
  });

  testWidgets('shows the rejected state with the admin rejection reason', (
    tester,
  ) async {
    final api = _WalletApi(await _preferences())
      ..profile = {'status': 'ACTIVE'}
      ..advances = _limits(availableNow: 200, openTotal: 0)
      ..advanceRequests = [
        {
          'id': 'req3',
          'status': 'REJECTED',
          'amount': 200,
          'reason': 'No charging station nearby',
          'adminNote': 'الحد المتاح منخفض',
          'createdAt': '2026-12-01T09:00:00.000Z',
        },
      ];
    await _pumpWallet(tester, api);

    expect(find.text('Rejected'), findsOneWidget);
    expect(find.text('Reason: No charging station nearby'), findsOneWidget);
    expect(find.text('Rejection reason: الحد المتاح منخفض'), findsOneWidget);
    expect(find.text('Cancel request'), findsNothing);
    expect(_requestButton(tester).onPressed, isNotNull);
  });

  testWidgets('disables the request button when the available limit is zero', (
    tester,
  ) async {
    final api = _WalletApi(await _preferences())
      ..profile = {'status': 'ACTIVE'}
      ..advances = _limits(availableNow: 0, openTotal: 400);
    await _pumpWallet(tester, api);

    expect(_requestButton(tester).onPressed, isNull);
    expect(
      find.text('Your available advance limit is zero right now.'),
      findsOneWidget,
    );
  });

  testWidgets('disables the request button when the account is not ACTIVE', (
    tester,
  ) async {
    final api = _WalletApi(await _preferences())
      ..profile = {'status': 'PENDING'}
      ..advances = _limits(availableNow: 200, openTotal: 0);
    await _pumpWallet(tester, api);

    expect(_requestButton(tester).onPressed, isNull);
    expect(
      find.text('Your account is not active; you cannot request an advance.'),
      findsOneWidget,
    );
  });

  testWidgets('disables the request button until the required trips are done', (
    tester,
  ) async {
    final api = _WalletApi(await _preferences())
      ..profile = {'status': 'ACTIVE'}
      ..advances = _limits(
        availableNow: 200,
        openTotal: 0,
        eligible: false,
        completedTrips: 3,
        requiredTrips: 35,
        requiresTopUp: false,
        hasSuccessfulTopUp: false,
        ineligibleReason:
            'أكملت 3 من 35 رحلة. تحتاج إلى إكمال 32 رحلة أخرى قبل طلب السلفة.',
      );
    await _pumpWallet(tester, api);

    expect(_requestButton(tester).onPressed, isNull);
    expect(find.text('Completed 3 of 35 trips'), findsOneWidget);
  });

  testWidgets('requires one successful top-up before requesting an advance', (
    tester,
  ) async {
    final api = _WalletApi(await _preferences())
      ..profile = {'status': 'ACTIVE'}
      ..advances = _limits(
        availableNow: 200,
        openTotal: 0,
        eligible: false,
        completedTrips: 35,
        requiredTrips: 35,
        requiresTopUp: true,
        hasSuccessfulTopUp: false,
      );
    await _pumpWallet(tester, api);

    expect(_requestButton(tester).onPressed, isNull);
    expect(find.text('Top up your wallet once first'), findsOneWidget);
  });

  testWidgets('enables the request button when the captain is eligible', (
    tester,
  ) async {
    final api = _WalletApi(await _preferences())
      ..profile = {'status': 'ACTIVE'}
      ..advances = _limits(
        availableNow: 200,
        openTotal: 0,
        eligible: true,
        completedTrips: 40,
        requiredTrips: 35,
        requiresTopUp: false,
        hasSuccessfulTopUp: false,
      );
    await _pumpWallet(tester, api);

    expect(_requestButton(tester).onPressed, isNotNull);
    expect(find.text('Completed 40 of 35 trips'), findsNothing);
    expect(find.text('Top up your wallet once first'), findsNothing);
  });

  testWidgets('shows the Arabic eligibility reason from a 403', (tester) async {
    appLanguage.value = 'ar';
    addTearDown(() => appLanguage.value = 'en');
    final api = _WalletApi(await _preferences())
      ..profile = {'status': 'ACTIVE'}
      ..advances = _limits(availableNow: 200, openTotal: 0);
    await _pumpWallet(tester, api);

    await tester.tap(find.text('طلب سلفة'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).first, '100');
    await tester.tap(find.text('لا توجد نقطة شحن قريبة'));
    await tester.pump();

    const serverReason =
        'أكملت 3 من 35 رحلة. تحتاج إلى إكمال 32 رحلة أخرى قبل طلب السلفة.';
    api.advanceRequestError = _serverError(403, serverReason);
    await tester.tap(find.text('إرسال الطلب'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(find.text(serverReason), findsOneWidget);
    expect(
      find.text('حسابك غير نشط حاليًا؛ لا يمكن طلب السلفة. تواصل مع الإدارة.'),
      findsNothing,
    );
    expect(api.advanceRequestCount, 0);
  });

  testWidgets('renders the trip progress in Arabic beside the button', (
    tester,
  ) async {
    appLanguage.value = 'ar';
    addTearDown(() => appLanguage.value = 'en');
    final api = _WalletApi(await _preferences())
      ..profile = {'status': 'ACTIVE'}
      ..advances = _limits(
        availableNow: 200,
        openTotal: 0,
        eligible: false,
        completedTrips: 3,
        requiredTrips: 35,
        requiresTopUp: false,
        hasSuccessfulTopUp: false,
      );
    await _pumpWallet(tester, api);

    expect(find.text('أتمّ 3 من 35 رحلة'), findsOneWidget);
    expect(
      tester
          .widget<OutlinedButton>(
            find.widgetWithText(OutlinedButton, 'طلب سلفة'),
          )
          .onPressed,
      isNull,
    );
  });

  testWidgets('renders the whole advance flow in Arabic', (tester) async {
    appLanguage.value = 'ar';
    addTearDown(() => appLanguage.value = 'en');
    final api = _WalletApi(await _preferences())
      ..profile = {'status': 'ACTIVE'}
      ..advances = _limits(availableNow: 100, openTotal: 0)
      ..advanceRequests = [
        {
          'id': 'req5',
          'status': 'PENDING',
          'amount': 100,
          'reason': 'أخرى',
          'createdAt': '2026-12-01T09:00:00.000Z',
        },
      ];
    await _pumpWallet(tester, api);

    expect(find.text('السلفة'), findsOneWidget);
    expect(find.text('الحد المتاح للسلفة الآن: ج.م 100.00'), findsOneWidget);
    expect(
      find.text('السلفات المفتوحة: ج.م 0.00 من ج.م 400.00'),
      findsOneWidget,
    );
    expect(find.text('قيد المراجعة'), findsOneWidget);
    expect(find.text('السبب: أخرى'), findsOneWidget);
    expect(find.text('إلغاء الطلب'), findsOneWidget);
    expect(find.text('طلب سلفة'), findsOneWidget);
    // No English leaks.
    expect(find.text('Advances'), findsNothing);
    expect(find.text('Request advance'), findsNothing);
    expect(find.text('Pending review'), findsNothing);
    expect(find.text('Available advance limit now: EGP 100.00'), findsNothing);
  });

  testWidgets('the request dialog is Arabic', (tester) async {
    appLanguage.value = 'ar';
    addTearDown(() => appLanguage.value = 'en');
    final api = _WalletApi(await _preferences())
      ..profile = {'status': 'ACTIVE'}
      ..advances = _limits(availableNow: 100, openTotal: 0);
    await _pumpWallet(tester, api);

    await tester.tap(find.text('طلب سلفة'));
    await tester.pumpAndSettle();

    expect(find.text('المبلغ'), findsOneWidget);
    expect(find.text('بحد أقصى ج.م 100.00'), findsOneWidget);
    expect(find.text('سبب الطلب'), findsOneWidget);
    expect(find.text('لا توجد نقطة شحن قريبة'), findsOneWidget);
    expect(find.text('لا يوجد رصيد في محفظتي الإلكترونية'), findsOneWidget);
    expect(find.text('أخرى'), findsOneWidget);
    expect(find.text('تُخصم السلفة تلقائيًا من أول شحن ناجح.'), findsOneWidget);
    expect(find.text('إرسال الطلب'), findsOneWidget);
    expect(find.text('Send request'), findsNothing);
    expect(find.text('Amount'), findsNothing);
  });

  testWidgets('still opens the top-up flow from the same card', (tester) async {
    final api = _WalletApi(await _preferences())
      ..profile = {'status': 'ACTIVE'}
      ..advances = _limits(availableNow: 200, openTotal: 0);
    await _pumpWallet(tester, api);

    await tester.tap(find.text('Add funds'));
    await tester.pumpAndSettle();

    expect(find.text('Add wallet funds'), findsOneWidget);
    await tester.enterText(find.byType(TextField).first, '95');
    await tester.tap(find.text('Continue'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    for (var i = 0; i < 5; i++) {
      await tester.pump(const Duration(milliseconds: 10));
    }

    expect(api.postedAmount, 95);
    expect(find.text('Top-up summary'), findsOneWidget);
  });

  testWidgets('advance limits and request history load in parallel', (
    tester,
  ) async {
    final api = _WalletApi(await _preferences())
      ..profile = {'status': 'ACTIVE'}
      ..advances = _limits(availableNow: 100, openTotal: 0);
    final gate = Completer<void>();
    api.advanceGate = gate;

    await tester.pumpWidget(_app(api));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    // The history request starts while the limits response is still pending.
    expect(api.advanceCalls, 1);
    expect(api.advanceRequestCalls, 1);
    expect(api.requestsCalledWhileAdvancesPending, isTrue);

    gate.complete();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(
      find.text('Available advance limit now: EGP 100.00'),
      findsOneWidget,
    );
  });
}

/// The "Request advance" outline button in the green balance card.
OutlinedButton _requestButton(WidgetTester tester) =>
    tester.widget<OutlinedButton>(
      find.widgetWithText(OutlinedButton, 'Request advance'),
    );

/// Renders the wallet and lets its wallet/advance futures settle.
Future<void> _pumpWallet(WidgetTester tester, _WalletApi api) async {
  await tester.pumpWidget(_app(api));
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 50));
}

/// Taps "Send request" and flushes the (synchronous mock) response.
Future<void> _sendRequest(WidgetTester tester) async {
  await tester.tap(find.text('Send request'));
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 50));
}

/// `GET /wallet/advances` payload. `availableNow` is what the server computes
/// as min(perAdvanceMax, maxOpenTotal − openAdvanceTotal).
Map<String, dynamic> _limits({
  Object availableNow = 200,
  Object openTotal = 0,
  Object maxOpen = 400,
  List<dynamic> items = const [],
  bool? eligible,
  int? completedTrips,
  int? requiredTrips,
  bool? requiresTopUp,
  bool? hasSuccessfulTopUp,
  String? ineligibleReason,
}) => {
  'items': items,
  'perAdvanceMax': 200,
  'maxOpenTotal': maxOpen,
  'openAdvanceTotal': openTotal,
  'availableNow': availableNow,
  'eligible': eligible,
  'completedTrips': completedTrips,
  'requiredTrips': requiredTrips,
  'requiresTopUp': requiresTopUp,
  'hasSuccessfulTopUp': hasSuccessfulTopUp,
  'ineligibleReason': ineligibleReason,
};

/// A server answer whose message is English on purpose: the UI must never
/// show it, only the translated Arabic text for that status.
DioException _serverError(int status, String message) => DioException(
  requestOptions: RequestOptions(path: '/wallet/advance-requests'),
  response: Response(
    requestOptions: RequestOptions(path: '/wallet/advance-requests'),
    statusCode: status,
    data: {'message': message},
  ),
);

DioException _networkError() => DioException(
  requestOptions: RequestOptions(path: '/wallet/advance-requests'),
  type: DioExceptionType.connectionError,
);

Widget _app(
  _WalletApi api, {
  Future<bool> Function(Uri)? onOpen,
  Duration pollInterval = const Duration(seconds: 4),
  int maxPolls = 45,
}) => ProviderScope(
  overrides: [
    preferencesProvider.overrideWithValue(api.preferences),
    apiClientProvider.overrideWithValue(api),
    urlOpenerProvider.overrideWithValue(onOpen ?? (_) async => true),
  ],
  child: MaterialApp(
    home: WalletScreen(pollInterval: pollInterval, maxPolls: maxPolls),
  ),
);

Future<SharedPreferences> _preferences() async {
  SharedPreferences.setMockInitialValues({
    'session_user': jsonEncode({'id': 'captain-1', 'role': 'CAPTAIN'}),
  });
  return SharedPreferences.getInstance();
}

class _WalletApi extends ApiClient {
  _WalletApi(super.preferences);

  double? postedAmount;
  int postCount = 0;
  bool postError = false;
  String status = 'PENDING';
  String balance = '39.44';
  String advanceDebt = '0.00';

  // Advance-request state. Unset (`advances`/`profile` still null) keeps the
  // legacy "endpoint missing" behaviour the older tests rely on.
  Map<String, dynamic>? advances;
  Map<String, dynamic>? profile;
  List<dynamic> advanceRequests = const [];
  int advanceRequestCount = 0;
  int cancelCount = 0;
  Object? advanceRequestError;
  double? postedAdvanceAmount;
  String? postedReason;
  Completer<void>? advanceGate;
  int advanceCalls = 0;
  int advanceRequestCalls = 0;
  bool requestsCalledWhileAdvancesPending = false;

  @override
  Future<Map<String, dynamic>> getMap(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    if (path == '/captains/wallet') {
      return {
        'balance': balance,
        'minimumWalletBalance': '50.00',
        'advanceDebt': advanceDebt,
        'user': {
          'id': 'captain-1',
          'walletTransactions': [
            {
              'id': 't1',
              'type': 'TOP_UP',
              'amount': '-10.00',
              'createdAt': '2026-10-19T10:00:00.000Z',
            },
          ],
        },
      };
    }
    if (path == '/wallet/topups/tu1') {
      return {'id': 'tu1', 'status': status, 'creditAmount': '95.00'};
    }
    if (path == '/wallet/advances') {
      if (advances == null) throw UnimplementedError('getMap $path');
      advanceCalls++;
      final gate = advanceGate;
      if (gate != null) await gate.future;
      return advances!;
    }
    if (path == '/captains/me') {
      if (profile == null) throw UnimplementedError('getMap $path');
      return profile!;
    }
    throw UnimplementedError('getMap $path');
  }

  @override
  Future<List<dynamic>> getList(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    // The top-up id must come from the create response; this endpoint is only
    // a fallback for older servers and must not be needed here.
    if (path == '/wallet/topups') {
      throw UnimplementedError('getList $path should not be called');
    }
    if (path == '/wallet/advance-requests') {
      advanceRequestCalls++;
      requestsCalledWhileAdvancesPending =
          advanceGate != null && !advanceGate!.isCompleted;
      return advanceRequests;
    }
    throw UnimplementedError('getList $path');
  }

  @override
  Future<Map<String, dynamic>> post(String path, {Object? data}) async {
    if (path == '/wallet/topups') {
      if (postError) {
        throw DioException(
          requestOptions: RequestOptions(path: path),
          response: Response(
            requestOptions: RequestOptions(path: path),
            statusCode: 422,
            data: {'message': 'Amount must be between 50 and 10000 EGP'},
          ),
        );
      }
      postedAmount = (data as Map)['amount'] as double?;
      postCount += 1;
      return {
        'topUpId': 'tu1',
        'checkoutUrl': 'https://pay.kashier.io/session/tu1',
        'creditAmount': 95.0,
        'chargeAmount': 100.0,
        'feeAmount': 5.0,
      };
    }
    if (path == '/wallet/advance-requests') {
      final error = advanceRequestError;
      if (error != null) throw error;
      final payload = data as Map;
      postedAdvanceAmount = (payload['amount'] as num).toDouble();
      postedReason = '${payload['reason']}';
      advanceRequestCount += 1;
      advanceRequests = [
        {
          'id': 'req1',
          'status': 'PENDING',
          'amount': postedAdvanceAmount,
          'reason': postedReason,
          'createdAt': '2026-12-02T10:00:00.000Z',
        },
        ...advanceRequests,
      ];
      return {'id': 'req1', 'status': 'PENDING'};
    }
    if (path.endsWith('/cancel')) {
      cancelCount += 1;
      final id = path.split('/').reversed.elementAt(1);
      advanceRequests = [
        for (final request in advanceRequests)
          if (Map<String, dynamic>.from(request)['id'] == id)
            {...Map<String, dynamic>.from(request), 'status': 'CANCELLED'}
          else
            request,
      ];
      return {'id': id, 'status': 'CANCELLED'};
    }
    throw UnimplementedError('post $path');
  }
}
