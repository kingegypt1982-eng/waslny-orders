import 'package:flutter_test/flutter_test.dart';
import 'package:wasalny_orders/core/trip_alert_feedback.dart';

void main() {
  late int startCalls;
  late int stopCalls;
  late int vibrateCalls;
  late List<String> cancelled;
  late bool nativeLoopAvailable;

  TripAlertLoop buildLoop() => TripAlertLoop(
    startSound: () async {
      startCalls++;
      return nativeLoopAvailable;
    },
    stopSound: () async {
      stopCalls++;
    },
    pulseSound: () async {},
    vibrate: () async {
      vibrateCalls++;
    },
    cancelNotification: (orderId) async {
      cancelled.add(orderId);
    },
    vibrationInterval: const Duration(hours: 1),
    fallbackPulseInterval: const Duration(hours: 1),
  );

  setUp(() {
    startCalls = 0;
    stopCalls = 0;
    vibrateCalls = 0;
    cancelled = <String>[];
    nativeLoopAvailable = true;
  });

  test('starts the native loop and haptics for a new offer', () async {
    final loop = buildLoop();

    await loop.start(orderId: 'o1', duration: const Duration(minutes: 1));

    expect(loop.isActive, isTrue);
    expect(loop.activeOrderId, 'o1');
    expect(startCalls, 1);
    expect(vibrateCalls, 1);
    expect(stopCalls, 0);
    expect(cancelled, isEmpty);

    await loop.stop(orderId: 'o1', reason: TripAlertStopReason.accepted);
  });

  test('accept stops the sound and cancels the offer notification', () async {
    final loop = buildLoop();
    await loop.start(orderId: 'o1', duration: const Duration(minutes: 1));

    await loop.stop(orderId: 'o1', reason: TripAlertStopReason.accepted);

    expect(loop.isActive, isFalse);
    expect(stopCalls, 1);
    expect(cancelled, ['o1']);
  });

  test('skip/dismiss stops the loop and cancels the notification', () async {
    final loop = buildLoop();
    await loop.start(orderId: 'o2', duration: const Duration(minutes: 1));

    await loop.stop(orderId: 'o2', reason: TripAlertStopReason.dismissed);

    expect(loop.isActive, isFalse);
    expect(stopCalls, 1);
    expect(cancelled, ['o2']);
  });

  test(
    'expiry is bounded by the offer window and cancels the notification',
    () async {
      final loop = buildLoop();
      await loop.start(
        orderId: 'o3',
        duration: const Duration(milliseconds: 40),
      );

      expect(loop.isActive, isTrue);
      await Future<void>.delayed(const Duration(milliseconds: 80));

      expect(loop.isActive, isFalse);
      expect(stopCalls, 1);
      expect(cancelled, ['o3']);
    },
  );

  test(
    'a cancel event for another order does not stop the active offer',
    () async {
      final loop = buildLoop();
      await loop.start(orderId: 'o4', duration: const Duration(minutes: 1));

      await loop.stop(orderId: 'other', reason: TripAlertStopReason.cancelled);

      expect(loop.isActive, isTrue);
      expect(stopCalls, 0);
      expect(cancelled, isEmpty);

      await loop.stop(orderId: 'o4', reason: TripAlertStopReason.cancelled);
      expect(cancelled, ['o4']);
    },
  );

  test('leaving the screen or backgrounding stops everything', () async {
    final loop = buildLoop();
    await loop.start(orderId: 'o5', duration: const Duration(minutes: 1));

    await loop.stopAll(reason: TripAlertStopReason.background);

    expect(loop.isActive, isFalse);
    expect(stopCalls, 1);
    expect(cancelled, ['o5']);
  });

  test('a duplicate push for the same order never stacks two alerts', () async {
    final loop = buildLoop();
    await loop.start(orderId: 'o6', duration: const Duration(minutes: 1));
    await loop.start(orderId: 'o6', duration: const Duration(minutes: 1));

    expect(startCalls, 1);
    expect(vibrateCalls, 1);
    expect(loop.activeOrderId, 'o6');

    await loop.stopAll(reason: TripAlertStopReason.leftScreen);
  });

  test(
    'a second offer replaces the first without leaking the player',
    () async {
      final loop = buildLoop();
      await loop.start(orderId: 'o7', duration: const Duration(minutes: 1));
      await loop.start(orderId: 'o8', duration: const Duration(minutes: 1));

      expect(loop.activeOrderId, 'o8');
      expect(startCalls, 2);
      expect(stopCalls, 1);

      await loop.stopAll(reason: TripAlertStopReason.leftScreen);
    },
  );

  test('start reports when an alert is actually running', () async {
    final loop = buildLoop();

    expect(
      await loop.start(orderId: 'o12', duration: const Duration(minutes: 1)),
      isTrue,
    );
    // A duplicate start is still an active alert, not a failure.
    expect(
      await loop.start(orderId: 'o12', duration: const Duration(minutes: 1)),
      isTrue,
    );
    expect(
      await loop.start(orderId: '', duration: const Duration(minutes: 1)),
      isFalse,
    );

    await loop.stopAll(reason: TripAlertStopReason.leftScreen);
  });

  test('zero or negative durations never start an alert', () async {
    final loop = buildLoop();

    await loop.start(orderId: 'o9', duration: Duration.zero);
    await loop.start(orderId: 'o10', duration: const Duration(seconds: -1));

    expect(loop.isActive, isFalse);
    expect(startCalls, 0);
  });

  test(
    'falls back to system pulses when the native loop is unavailable',
    () async {
      nativeLoopAvailable = false;
      final loop = buildLoop();

      await loop.start(orderId: 'o11', duration: const Duration(minutes: 1));

      expect(loop.isActive, isTrue);
      expect(startCalls, 1);
      // The native player is still released on stop even when it never looped.
      await loop.stopAll(reason: TripAlertStopReason.leftScreen);
      expect(stopCalls, 1);
    },
  );
}
