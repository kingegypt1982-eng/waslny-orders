import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Order id that the captain home should highlight after tapping a new-order
/// notification. The availability view consumes and clears it once the offer
/// card is on screen (or after the next feed refresh brings it in).
final tripOfferFocusProvider = StateProvider<String?>((ref) => null);
