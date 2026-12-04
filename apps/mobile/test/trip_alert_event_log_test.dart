import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:wasalny_orders/core/trip_alert_event_log.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    SharedPreferences.setMockInitialValues({});
  });

  test('keeps only the last 10 events, newest first', () async {
    for (var i = 0; i < 13; i++) {
      await TripAlertEventLog.record(
        type: 'trip_alert',
        context: 'foreground',
        localNotificationShown: false,
        soundStarted: true,
      );
    }

    final events = await TripAlertEventLog.recent();
    expect(events, hasLength(TripAlertEventLog.maxEvents));
    expect(events.first.type, 'trip_alert');
    expect(events.first.soundStarted, isTrue);
  });

  test('round-trips the fields the diagnostics card shows', () async {
    await TripAlertEventLog.record(
      type: 'trip_alert',
      context: 'background',
      localNotificationShown: true,
      soundStarted: true,
    );

    final event = (await TripAlertEventLog.recent()).single;
    expect(event.type, 'trip_alert');
    expect(event.context, 'background');
    expect(event.localNotificationShown, isTrue);
    expect(event.soundStarted, isTrue);
    expect(event.failure, isNull);
    expect(event.at, isA<DateTime>());
  });

  test('stores only the failure reason and redacts token-like strings', () async {
    await TripAlertEventLog.record(
      type: 'trip_alert',
      context: 'background',
      localNotificationShown: false,
      soundStarted: false,
      failure:
          'MissingPluginException for token '
          'cAbcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ012345',
    );

    final event = (await TripAlertEventLog.recent()).single;
    expect(event.failure, contains('[redacted]'));
    expect(event.failure, isNot(contains('abcdefghijklmnop')));
    expect(event.failure!.length, lessThanOrEqualTo(141));
  });

  test('ignores corrupt storage instead of throwing', () async {
    SharedPreferences.setMockInitialValues({
      'trip_alert_events_v1': 'not-json',
    });

    expect(await TripAlertEventLog.recent(), isEmpty);
  });

  test('clear removes the stored history', () async {
    await TripAlertEventLog.record(type: 'trip_alert', context: 'foreground');

    await TripAlertEventLog.clear();

    expect(await TripAlertEventLog.recent(), isEmpty);
  });
}
