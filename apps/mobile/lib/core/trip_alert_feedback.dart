import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/services.dart';

import 'app_settings_service.dart';

/// In-app counterpart of the push notification: the OS shows nothing while
/// the app is foregrounded, so the captain must still hear and feel a new
/// offer. Android plays the bundled trip alert through the native channel;
/// other platforms fall back to the system alert tone.
Future<void> playTripAlertFeedback() async {
  if (kIsWeb) return;
  try {
    await HapticFeedback.heavyImpact();
  } catch (_) {
    // Haptics are best-effort (web/desktop/tests have no vibrator).
  }

  var played = false;
  try {
    played = await AppSettingsService.playTripAlertSound();
  } catch (_) {
    played = false;
  }
  if (played) return;
  try {
    await SystemSound.play(SystemSoundType.alert);
  } catch (_) {
    // A missing system sound must never break the notification flow.
  }
}
