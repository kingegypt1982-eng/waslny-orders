import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:wasalny_orders/core/api_client.dart';
import 'package:wasalny_orders/core/captain_profile.dart';
import 'package:wasalny_orders/core/location_service.dart';
import 'package:wasalny_orders/screens.dart';

class _StatusApiClient extends ApiClient {
  _StatusApiClient(super.preferences, this.profile);
  final Map<String, dynamic> profile;

  @override
  Future<Map<String, dynamic>> getMap(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    if (path == '/captains/me') return profile;
    return {};
  }
}

Future<ProviderContainer> _pumpCaptainHome(
  WidgetTester tester,
  Map<String, dynamic> profile,
) async {
  SharedPreferences.setMockInitialValues({
    'session_user': jsonEncode({
      'id': 'c1',
      'name': 'Test Captain',
      'role': 'CAPTAIN',
    }),
  });
  final preferences = await SharedPreferences.getInstance();
  final container = ProviderContainer(
    overrides: [
      preferencesProvider.overrideWithValue(preferences),
      apiClientProvider.overrideWithValue(
        _StatusApiClient(preferences, profile),
      ),
    ],
  );
  await tester.pumpWidget(
    UncontrolledProviderScope(
      container: container,
      child: MaterialApp(
        home: CaptainHome(
          user: {'id': 'c1', 'name': 'Test Captain', 'role': 'CAPTAIN'},
        ),
      ),
    ),
  );
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 50));
  await tester.drag(find.byType(ListView), const Offset(0, -300));
  await tester.pumpAndSettle();
  return container;
}

/// Unmounts the tree (cancelling screen timers) before disposing the container
/// (cancelling the profile poll) so the test binding sees no pending timers.
Future<void> _finish(WidgetTester tester, ProviderContainer container) async {
  await tester.pumpWidget(const SizedBox());
  container.dispose();
}

/// Switches status while the app is running, exactly like an admin approval.
class _LiveStatusApiClient extends ApiClient {
  _LiveStatusApiClient(super.preferences);

  String status = 'PENDING';
  int profileCalls = 0;
  int availableCalls = 0;

  @override
  Future<Map<String, dynamic>> getMap(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    switch (path) {
      case '/captains/me':
        profileCalls++;
        return {
          'status': status,
          'isOnline': true,
          'serviceRadiusKm': 10,
          'radiusBand': {'min': 0.5, 'max': 15},
        };
      case '/captains/wallet':
        return {'balance': '100.00', 'minimumWalletBalance': '50.00'};
      default:
        return <String, dynamic>{};
    }
  }

  @override
  Future<List<dynamic>> getList(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    if (path == '/orders/available') availableCalls++;
    return <dynamic>[];
  }

  @override
  Future<Map<String, dynamic>> post(String path, {Object? data}) async =>
      <String, dynamic>{};
}

class _LiveLocation implements LocationService {
  @override
  Future<LocationResult> current() async =>
      LocationResult.ok(const LatLng(30.05, 31.24));
}

Future<(ProviderContainer, _LiveStatusApiClient)> _pumpLiveCaptainHome(
  WidgetTester tester,
) async {
  SharedPreferences.setMockInitialValues({
    'session_user': jsonEncode({
      'id': 'c1',
      'name': 'Test Captain',
      'role': 'CAPTAIN',
    }),
  });
  final preferences = await SharedPreferences.getInstance();
  final api = _LiveStatusApiClient(preferences);
  final container = ProviderContainer(
    overrides: [
      preferencesProvider.overrideWithValue(preferences),
      apiClientProvider.overrideWithValue(api),
      locationServiceProvider.overrideWithValue(_LiveLocation()),
    ],
  );
  await tester.pumpWidget(
    UncontrolledProviderScope(
      container: container,
      child: MaterialApp(
        home: CaptainHome(
          user: {'id': 'c1', 'name': 'Test Captain', 'role': 'CAPTAIN'},
        ),
      ),
    ),
  );
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 100));
  return (container, api);
}

void main() {
  testWidgets('pending application shows the under-review panel', (
    tester,
  ) async {
    final container = await _pumpCaptainHome(tester, {'status': 'PENDING'});

    expect(find.text('Your application is under review'), findsOneWidget);
    expect(find.text('Upload captain documents'), findsOneWidget);
    expect(find.text('Rejection reason'), findsNothing);
    await _finish(tester, container);
  });

  testWidgets('rejected application shows the reason and edit button', (
    tester,
  ) async {
    final container = await _pumpCaptainHome(tester, {
      'status': 'REJECTED',
      'rejectionReason': 'The driving license image is unreadable',
    });

    expect(find.text('Application needs attention'), findsOneWidget);
    expect(find.text('Rejection reason'), findsOneWidget);
    expect(
      find.text('The driving license image is unreadable'),
      findsOneWidget,
    );
    expect(find.text('Edit and resubmit documents'), findsOneWidget);
    expect(find.text('Upload captain documents'), findsNothing);
    await _finish(tester, container);
  });

  testWidgets('rejection without a reason hides the reason box', (
    tester,
  ) async {
    final container = await _pumpCaptainHome(tester, {
      'status': 'REJECTED',
      'rejectionReason': null,
    });

    expect(find.text('Application needs attention'), findsOneWidget);
    expect(find.text('Rejection reason'), findsNothing);
    expect(find.text('Edit and resubmit documents'), findsOneWidget);
    await _finish(tester, container);
  });

  testWidgets(
    'approval swaps the pending panel for the live feed without a restart',
    (tester) async {
      final (container, api) = await _pumpLiveCaptainHome(tester);

      expect(find.text('Your application is under review'), findsOneWidget);
      expect(api.availableCalls, 0);

      // The admin approves the captain while the app stays open.
      api.status = 'ACTIVE';
      await container.read(captainProfileProvider.notifier).refresh();
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));

      expect(find.text('Your application is under review'), findsNothing);
      expect(find.byType(DraggableScrollableSheet), findsOneWidget);
      expect(api.availableCalls, greaterThan(0));

      // A suspension arriving the same way stops the feed again.
      final callsAfterApproval = api.availableCalls;
      api.status = 'SUSPENDED';
      await container.read(captainProfileProvider.notifier).refresh();
      await tester.pump();
      await tester.pump(const Duration(seconds: 1));

      expect(find.text('Your application is under review'), findsOneWidget);
      expect(find.byType(DraggableScrollableSheet), findsNothing);
      expect(api.availableCalls, callsAfterApproval);
      await _finish(tester, container);
    },
  );
}
