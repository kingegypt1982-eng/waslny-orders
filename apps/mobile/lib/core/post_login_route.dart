import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'api_client.dart';

/// Statuses where the captain has an unfinished trip and must land on it.
const captainActiveTripStatuses = <String>{
  'ACCEPTED',
  'ARRIVED_AT_PICKUP',
  'PICKED_UP',
  'ON_THE_WAY',
  'DELIVERED',
};

/// Client statuses where the order still needs attention (tracking or the
/// final delivery confirmation). Used only when restoring a saved session on
/// relaunch; fresh client logins still land on `/` as before.
const clientActiveOrderStatuses = <String>{
  'SEARCHING_CAPTAIN',
  'ACCEPTED',
  'ARRIVED_AT_PICKUP',
  'PICKED_UP',
  'ON_THE_WAY',
  'DELIVERED',
};

/// Single source of truth for "where do I go after signing in?".
///
/// A fresh captain sign-up still goes through the documents wizard. Existing
/// captains are restored to an active trip when one exists; pending/rejected/
/// suspended captains land on `/`, which renders the approval panel (including
/// the rejection reason and document-edit button). Clients go home.
Future<String> resolveLandingRoute(
  ApiClient api,
  Map<String, dynamic> user, {
  bool freshCaptainRegistration = false,
}) async {
  final role = user['role']?.toString().toUpperCase();
  if (role == 'CAPTAIN' && freshCaptainRegistration) {
    return '/captain-documents';
  }
  if (role != 'CAPTAIN') return '/';

  try {
    final profile = await api.getMap('/captains/me');
    final status = profile['status']?.toString().toUpperCase();
    if (status != null && status != 'ACTIVE') return '/';

    final orders = await api.getList('/orders');
    for (final entry in orders) {
      if (entry is! Map) continue;
      final order = Map<String, dynamic>.from(entry);
      final id = order['id']?.toString();
      final orderStatus = order['status']?.toString().toUpperCase();
      if (id != null &&
          id.isNotEmpty &&
          captainActiveTripStatuses.contains(orderStatus)) {
        return '/captain/trip/$id';
      }
    }
  } catch (_) {
    // A profile/order lookup failure must never block sign-in.
  }
  return '/';
}

/// Navigates using [resolveLandingRoute], ignoring results after disposal.
Future<void> goToLandingRoute(
  BuildContext context,
  WidgetRef ref,
  Map<String, dynamic> user, {
  bool freshCaptainRegistration = false,
}) async {
  final route = await resolveLandingRoute(
    ref.read(apiClientProvider),
    user,
    freshCaptainRegistration: freshCaptainRegistration,
  );
  if (context.mounted) context.go(route);
}

/// Where a *saved* session should land after a cold start. Captains reuse the
/// login resolver (documents wizard / active trip / approval panel). Clients
/// are restored to an unfinished order when one exists, otherwise home.
/// Any lookup failure falls back to `/` so the splash can never get stuck.
Future<String> resolveRelaunchRoute(
  ApiClient api,
  Map<String, dynamic> user,
) async {
  if (user['role']?.toString().toUpperCase() != 'CLIENT') {
    return resolveLandingRoute(api, user);
  }
  try {
    final orders = await api.getList('/orders');
    for (final entry in orders) {
      if (entry is! Map) continue;
      final order = Map<String, dynamic>.from(entry);
      final id = order['id']?.toString();
      final status = order['status']?.toString().toUpperCase();
      if (id != null && id.isNotEmpty && clientActiveOrderStatuses.contains(status)) {
        return '/track/$id';
      }
    }
  } catch (_) {
    // A stale session or an offline device must not block app startup.
  }
  return '/';
}

/// The session and destination produced by [resolveSessionRoute].
class ResolvedSession {
  const ResolvedSession({required this.user, required this.route});

  final Map<String, dynamic> user;
  final String route;
}

/// Single entry point for both a cold start and a fresh sign-in.
///
/// [refresh] re-reads `/auth/me` so the session always carries the server's
/// role/status. A transient refresh failure keeps the caller's user; only a
/// cleared token (401) signs the user out. [relaunch] selects the cold-start
/// destination (client active order), otherwise the post-login destination.
Future<ResolvedSession?> resolveSessionRoute(
  ApiClient api,
  Map<String, dynamic> user, {
  bool refresh = false,
  bool relaunch = false,
  bool freshCaptainRegistration = false,
}) async {
  var current = user;
  if (refresh) {
    final fresh = await api.refreshSessionFromServer();
    if (fresh != null) {
      current = fresh;
    } else if (api.preferences.getString('access_token') == null) {
      // A 401 clears the token; a transient failure leaves it in place.
      return null;
    }
  }
  final route = relaunch
      ? await resolveRelaunchRoute(api, current)
      : await resolveLandingRoute(
          api,
          current,
          freshCaptainRegistration: freshCaptainRegistration,
        );
  return ResolvedSession(user: current, route: route);
}

/// Resolves once, updates the Riverpod session, then navigates once. Both the
/// splash screen and the login/registration screens use this path so they can
/// never run two resolvers (and duplicate requests) in parallel.
Future<void> _routeWithSession(
  BuildContext context,
  WidgetRef ref,
  ApiClient api,
  Map<String, dynamic> user, {
  bool refresh = false,
  bool relaunch = false,
  bool freshCaptainRegistration = false,
}) async {
  final resolved = await resolveSessionRoute(
    api,
    user,
    refresh: refresh,
    relaunch: relaunch,
    freshCaptainRegistration: freshCaptainRegistration,
  );
  if (!context.mounted) return;
  if (resolved == null) {
    ref.read(sessionProvider.notifier).state = null;
    context.go('/auth');
    return;
  }
  ref.read(sessionProvider.notifier).state = resolved.user;
  context.go(resolved.route);
}

/// Persists a login/registration payload and routes through the shared
/// resolver. Captain registration refreshes `/auth/me` first, exactly like a
/// cold start, so the documents wizard reads the server's real profile state.
Future<void> finishLogin(
  BuildContext context,
  WidgetRef ref,
  Map<String, dynamic> payload, {
  required bool register,
  Future<void> Function()? afterSave,
}) async {
  final api = ref.read(apiClientProvider);
  await api.saveSession(payload);
  // Terms acknowledgement needs the token that `saveSession` just stored.
  await afterSave?.call();
  if (!context.mounted) return;
  final user = Map<String, dynamic>.from(payload['user'] as Map);
  final captain = user['role']?.toString().toUpperCase() == 'CAPTAIN';
  await _routeWithSession(
    context,
    ref,
    api,
    user,
    refresh: register && captain,
    freshCaptainRegistration: register && captain,
  );
}

/// Cold-start restore: refresh `/auth/me` once and resolve the relaunch route
/// once, instead of racing a stale session against a refreshed one.
Future<void> completeRelaunch(
  BuildContext context,
  WidgetRef ref,
  Map<String, dynamic> user,
) async {
  await _routeWithSession(
    context,
    ref,
    ref.read(apiClientProvider),
    user,
    refresh: true,
    relaunch: true,
  );
}

/// Navigates using [resolveRelaunchRoute], ignoring results after disposal.
Future<void> goToRelaunchRoute(
  BuildContext context,
  WidgetRef ref,
  Map<String, dynamic> user,
) async {
  final route = await resolveRelaunchRoute(ref.read(apiClientProvider), user);
  if (context.mounted) context.go(route);
}
