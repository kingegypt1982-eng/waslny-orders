import 'package:flutter/foundation.dart' show ValueNotifier;
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Order id that the captain home should highlight after tapping a new-order
/// notification. The availability view consumes and clears it once the offer
/// card is on screen (or after the next feed refresh brings it in).
final tripOfferFocusProvider = StateProvider<String?>((ref) => null);

/// Order id of a *new offer* (not yet accepted) tapped while the app was
/// terminated or while it sat in the background. It routes to the home feed so
/// the captain can accept the card instead of opening a trip screen the server
/// would reject with 403.
///
/// Kept here (rather than in the FCM service) so both the push and the local
/// notification layers can publish a tap without an import cycle.
final ValueNotifier<String?> initialTripOfferId = ValueNotifier<String?>(null);
