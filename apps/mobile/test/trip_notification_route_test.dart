import 'package:flutter_test/flutter_test.dart';
import 'package:wasalny_orders/core/trip_notification_route.dart';

/// Guards the distinction between a new offer and a trip the captain owns.
/// Opening the trip route for an unaccepted offer is what produced the 403.
void main() {
  test('a new offer goes to the home feed, not the trip screen', () {
    final route = resolveTripNotification({
      'type': 'trip_alert',
      'orderId': 'offer-1',
      'status': 'SEARCHING_CAPTAIN',
      'assigned': 'false',
    });

    expect(route.target, TripNotificationTarget.offer);
    expect(route.orderId, 'offer-1');
  });

  test('an older trip_alert without routing hints is still an offer', () {
    final route = resolveTripNotification({
      'type': 'trip_alert',
      'orderId': 'offer-2',
    });

    expect(route.target, TripNotificationTarget.offer);
  });

  test('an active accepted trip opens the trip screen', () {
    final route = resolveTripNotification({
      'type': 'trip_alert',
      'orderId': 'trip-1',
      'status': 'ACCEPTED',
      'assigned': 'true',
    });

    expect(route.target, TripNotificationTarget.trip);
    expect(route.orderId, 'trip-1');
  });

  test('cancel/update notifications for an assigned trip open the trip', () {
    for (final type in ['trip_cancel', 'trip_update']) {
      final route = resolveTripNotification({
        'type': type,
        'orderId': 'trip-2',
        'status': 'CANCELLED',
      });
      expect(route.target, TripNotificationTarget.trip);
      expect(route.orderId, 'trip-2');
    }
  });

  test('unrelated notifications and missing order ids are ignored', () {
    expect(
      resolveTripNotification({
        'type': 'support_reply',
        'ticketId': 't1',
      }).target,
      TripNotificationTarget.none,
    );
    expect(
      resolveTripNotification({'type': 'trip_alert'}).target,
      TripNotificationTarget.none,
    );
  });
}
