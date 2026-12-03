/// Where a trip notification should take the captain.
enum TripNotificationTarget {
  /// A brand-new order offer: the captain is not assigned yet, so opening the
  /// trip route would answer 403. Go to the home feed and highlight the offer.
  offer,

  /// A trip the captain already owns (accepted/active) or a cancel/update for
  /// that trip: the trip screen is the correct destination.
  trip,

  /// Not a trip notification (or no usable order id).
  none,
}

class TripNotificationRoute {
  const TripNotificationRoute(this.target, [this.orderId]);

  final TripNotificationTarget target;
  final String? orderId;
}

const _activeTripStatuses = <String>{
  'ACCEPTED',
  'ARRIVED_AT_PICKUP',
  'PICKED_UP',
  'ON_THE_WAY',
  'DELIVERED',
  'COMPLETED',
  'CANCELLED',
};

/// Classifies a notification payload without any I/O so routing can be tested.
///
/// `trip_alert` is the new-offer push and is only sent to unassigned captains.
/// Older API payloads may not carry `status`/`assigned`, so a missing value is
/// treated as an offer unless the status proves the trip is already active.
/// `trip_cancel`/`trip_update` are always for an assigned trip.
TripNotificationRoute resolveTripNotification(Map<String, dynamic> data) {
  final orderId = data['orderId']?.toString();
  if (orderId == null || orderId.isEmpty) {
    return const TripNotificationRoute(TripNotificationTarget.none);
  }

  final type = data['type']?.toString();
  final status = data['status']?.toString().toUpperCase();
  final assigned = data['assigned']?.toString().toLowerCase() == 'true';

  switch (type) {
    case 'trip_alert':
      final isActive = status != null && _activeTripStatuses.contains(status);
      final isOffer =
          !assigned && (status == null || status.isEmpty || !isActive);
      return TripNotificationRoute(
        isOffer ? TripNotificationTarget.offer : TripNotificationTarget.trip,
        orderId,
      );
    case 'trip_cancel':
    case 'trip_update':
      return TripNotificationRoute(TripNotificationTarget.trip, orderId);
    default:
      return const TripNotificationRoute(TripNotificationTarget.none);
  }
}
