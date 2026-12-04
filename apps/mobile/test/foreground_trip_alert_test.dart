import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:wasalny_orders/app.dart';
import 'package:wasalny_orders/core/trip_alert_feedback.dart';

/// Records the loop requests without touching platform audio or timers.
class _RecordingLoop extends TripAlertLoop {
  _RecordingLoop()
    : super(
        startSound: () async => true,
        stopSound: () async {},
        pulseSound: () async {},
        vibrate: () async {},
        cancelNotification: (_) async {},
        vibrationInterval: const Duration(hours: 1),
        fallbackPulseInterval: const Duration(hours: 1),
      );

  final started = <(String, Duration)>[];

  @override
  Future<bool> start({
    required String orderId,
    required Duration duration,
  }) async {
    started.add((orderId, duration));
    return true;
  }
}

void main() {
  test('a real foreground offer starts the shared alert loop', () async {
    final loop = _RecordingLoop();

    final result = await startForegroundOfferAlert(
      const RemoteMessage(
        data: {
          'type': 'trip_alert',
          'orderId': 'o1',
          'status': 'SEARCHING_CAPTAIN',
          'assigned': 'false',
          'offerDurationSeconds': '30',
        },
      ),
      loop: loop,
    );

    expect(result?.orderId, 'o1');
    expect(result?.soundStarted, isTrue);
    expect(result?.failure, isNull);
    expect(loop.started, [('o1', const Duration(seconds: 30))]);
  });

  test('the diagnostics test uses the same loop with its test id', () async {
    final loop = _RecordingLoop();

    final result = await startForegroundOfferAlert(
      const RemoteMessage(
        data: {
          'type': 'trip_alert',
          'orderId': 'test-alert',
          'status': 'SEARCHING_CAPTAIN',
          'assigned': 'false',
          'test': 'true',
          'offerDurationSeconds': '30',
        },
      ),
      loop: loop,
    );

    expect(result?.orderId, kTripAlertTestOrderId);
    expect(loop.started, [
      (kTripAlertTestOrderId, const Duration(seconds: 30)),
    ]);
  });

  test('an already-assigned trip never rings a new-offer alert', () async {
    final loop = _RecordingLoop();

    final result = await startForegroundOfferAlert(
      const RemoteMessage(
        data: {
          'type': 'trip_alert',
          'orderId': 'o2',
          'status': 'ACCEPTED',
          'assigned': 'true',
        },
      ),
      loop: loop,
    );

    expect(result, isNull);
    expect(loop.started, isEmpty);
  });
}
