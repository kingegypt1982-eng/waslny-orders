import 'dart:async';

import 'package:flutter/foundation.dart' show ValueNotifier;
import 'package:flutter/services.dart';

import 'app_settings_service.dart';
import 'trip_local_notifications.dart';

/// Why an offer alert stopped. Used by tests and for debug logging.
enum TripAlertStopReason {
  accepted,
  dismissed,
  expired,
  cancelled,
  leftScreen,
  background,
  replaced,
}

/// Published when FCM reports that an offer is no longer valid. The offer
/// screen listens and stops the matching loop immediately.
class TripAlertStopEvent {
  const TripAlertStopEvent(this.orderId, this.reason);

  final String orderId;
  final TripAlertStopReason reason;
}

final ValueNotifier<TripAlertStopEvent?> tripAlertStopEvent =
    ValueNotifier<TripAlertStopEvent?>(null);

/// Order id used by the diagnostics "test trip alert" action.
const kTripAlertTestOrderId = 'test-alert';

typedef TripAlertSoundStart = Future<bool> Function();
typedef TripAlertSoundStop = Future<void> Function();
typedef TripAlertSoundPulse = Future<void> Function();
typedef TripAlertVibrate = Future<void> Function();
typedef TripAlertCancelNotification = Future<void> Function(String orderId);

/// Repeats the ride-alert sound and haptics while an offer card is on screen.
///
/// The deadline timer is the hard cap: it is always the offer window shown by
/// the card, so the loop can never outlive the offer. Every path that ends an
/// offer (accept, skip, expiry, cancel, leaving the screen, backgrounding the
/// app) cancels both timers and releases the native player.
class TripAlertLoop {
  TripAlertLoop({
    TripAlertSoundStart? startSound,
    TripAlertSoundStop? stopSound,
    TripAlertSoundPulse? pulseSound,
    TripAlertVibrate? vibrate,
    TripAlertCancelNotification? cancelNotification,
    this.vibrationInterval = const Duration(seconds: 2),
    this.fallbackPulseInterval = const Duration(seconds: 2),
  }) : _startSound = startSound ?? AppSettingsService.startTripAlertLoop,
       _stopSound = stopSound ?? AppSettingsService.stopTripAlertSound,
       _pulseSound = pulseSound ?? _systemAlertSound,
       _vibrate = vibrate ?? _heavyHaptic,
       _cancelNotification =
           cancelNotification ?? TripLocalNotifications.cancelTripOffer;

  final TripAlertSoundStart _startSound;
  final TripAlertSoundStop _stopSound;
  final TripAlertSoundPulse _pulseSound;
  final TripAlertVibrate _vibrate;
  final TripAlertCancelNotification _cancelNotification;
  final Duration vibrationInterval;
  final Duration fallbackPulseInterval;

  String? _orderId;
  Timer? _vibrationTimer;
  Timer? _soundPulseTimer;
  Timer? _deadlineTimer;
  int _generation = 0;

  bool get isActive => _orderId != null;
  String? get activeOrderId => _orderId;

  /// Starts (or restarts) the loop for [orderId] for at most [duration].
  ///
  /// A duplicate start for the order already playing is ignored so two pushes
  /// for the same offer cannot stack two players. Returns true when an alert
  /// is active for the order (native loop or fallback pulses).
  Future<bool> start({
    required String orderId,
    required Duration duration,
  }) async {
    if (orderId.isEmpty || duration <= Duration.zero) return false;
    if (_orderId == orderId) return true;

    if (_orderId != null) {
      await _stopInternal(
        reason: TripAlertStopReason.replaced,
        cancelNotification: false,
      );
    }
    final generation = ++_generation;
    _orderId = orderId;
    _deadlineTimer = Timer(duration, () {
      unawaited(stop(orderId: orderId, reason: TripAlertStopReason.expired));
    });

    var nativeLoop = false;
    try {
      nativeLoop = await _startSound();
    } catch (_) {
      nativeLoop = false;
    }
    if (generation != _generation || _orderId != orderId) {
      // The offer ended while the platform was starting the player.
      if (nativeLoop) await _safeStopSound();
      return false;
    }

    if (!nativeLoop) {
      _soundPulseTimer = Timer.periodic(
        fallbackPulseInterval,
        (_) => unawaited(_safePulse()),
      );
    }
    unawaited(_safeVibrate());
    _vibrationTimer = Timer.periodic(
      vibrationInterval,
      (_) => unawaited(_safeVibrate()),
    );
    return true;
  }

  /// Stops the loop when [orderId] matches (or for every order when omitted).
  Future<void> stop({
    String? orderId,
    required TripAlertStopReason reason,
  }) async {
    if (_orderId == null) return;
    if (orderId != null && orderId != _orderId) return;
    await _stopInternal(reason: reason, cancelNotification: true);
  }

  /// Stops whatever is playing. Used when the app backgrounds or the offer
  /// screen is disposed.
  Future<void> stopAll({required TripAlertStopReason reason}) async {
    if (_orderId == null) return;
    await _stopInternal(reason: reason, cancelNotification: true);
  }

  Future<void> _stopInternal({
    required TripAlertStopReason reason,
    required bool cancelNotification,
  }) async {
    final stoppedOrderId = _orderId;
    _generation++;
    _orderId = null;
    _deadlineTimer?.cancel();
    _deadlineTimer = null;
    _vibrationTimer?.cancel();
    _vibrationTimer = null;
    _soundPulseTimer?.cancel();
    _soundPulseTimer = null;

    await _safeStopSound();
    if (cancelNotification && stoppedOrderId != null) {
      try {
        await _cancelNotification(stoppedOrderId);
      } catch (_) {
        // A missing notification must not break accept/skip.
      }
    }
  }

  Future<void> _safeStopSound() async {
    try {
      await _stopSound();
    } catch (_) {
      // The player may already be gone; nothing to clean up.
    }
  }

  Future<void> _safePulse() async {
    try {
      await _pulseSound();
    } catch (_) {
      // Fallback tone is best-effort.
    }
  }

  Future<void> _safeVibrate() async {
    try {
      await _vibrate();
    } catch (_) {
      // No vibrator (web/desktop/tests) is fine.
    }
  }
}

Future<void> _systemAlertSound() => SystemSound.play(SystemSoundType.alert);

Future<void> _heavyHaptic() => HapticFeedback.heavyImpact();

/// App-wide loop shared by the availability screen and diagnostics.
final TripAlertLoop tripAlertLoop = TripAlertLoop();
