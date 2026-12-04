import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api_client.dart';

/// How often a signed-in captain's profile is re-read while the app is open.
///
/// Approvals and suspensions are applied by an admin at an arbitrary time, so
/// a captain must not have to restart the app to see the new status. The offer
/// feed keeps its own faster cadence; this one only tracks account state.
const captainProfilePollInterval = Duration(seconds: 30);

/// Live captain profile (`GET /captains/me`).
///
/// The provider is the single source of truth for the captain's approval
/// status. It is keyed by the signed-in user id, so switching accounts can
/// never reuse the previous captain's profile. While a captain session is
/// active it silently re-reads the profile every [captainProfilePollInterval].
final captainProfileProvider =
    AsyncNotifierProvider<CaptainProfileNotifier, Map<String, dynamic>>(
      CaptainProfileNotifier.new,
      name: 'captainProfile',
    );

class CaptainProfileNotifier extends AsyncNotifier<Map<String, dynamic>> {
  Timer? _timer;
  bool _disposed = false;

  @override
  Future<Map<String, dynamic>> build() async {
    _disposed = false;
    ref.onDispose(() {
      _disposed = true;
      _timer?.cancel();
      _timer = null;
    });
    final userId = ref.watch(
      sessionProvider.select((user) => user?['id']?.toString()),
    );
    _timer?.cancel();
    _timer = null;
    if (userId == null) return const <String, dynamic>{};
    final role = ref.read(sessionProvider)?['role']?.toString().toUpperCase();
    if (role != 'CAPTAIN') return const <String, dynamic>{};
    _timer = Timer.periodic(captainProfilePollInterval, (_) => refresh());
    return ref.read(apiClientProvider).getMap('/captains/me');
  }

  /// Re-reads `/captains/me` without flashing a loading state.
  ///
  /// The previous snapshot stays on screen while the request is in flight, and
  /// a transient failure keeps the last good profile (the next poll or resume
  /// retries). Used by the periodic poll, app-resume, wallet/availability
  /// opens, and the approval push.
  Future<void> refresh() async {
    if (_disposed) return;
    final user = ref.read(sessionProvider);
    if (user?['id'] == null) return;
    if (user?['role']?.toString().toUpperCase() != 'CAPTAIN') return;
    final previous = state.valueOrNull;
    try {
      final profile = await ref.read(apiClientProvider).getMap('/captains/me');
      if (_disposed) return;
      state = AsyncData(profile);
    } catch (error, stack) {
      if (_disposed) return;
      // Keep a stale profile visible; only surface an error when there is
      // nothing to show yet.
      if (previous == null) state = AsyncError(error, stack);
    }
  }
}
