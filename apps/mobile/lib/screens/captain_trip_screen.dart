import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';
import 'package:latlong2/latlong.dart';

import '../core/api_client.dart';
import '../core/chat_config.dart';
import '../core/json_utils.dart';
import '../core/location_service.dart';
import '../core/map_diagnostics.dart';
import '../core/map_geo.dart';
import '../core/order_constants.dart';
import '../core/routing_service.dart';
import '../core/texts.dart';
import '../core/url_opener.dart';
import '../widgets/map_error_boundary.dart';
import '../widgets/rating_input.dart';
import '../widgets/sos_button.dart';

const _accent = Color(0xFF39E75F);
const _bg = Color(0xFF0D1424);
const _panel = Color(0xFF101B30);
const _panelSoft = Color(0xFF16233A);
const _text = Color(0xFFF4F7FF);
const _muted = Color(0xFF93A2B8);
const _line = Color(0xFF243450);
const _danger = Color(0xFFE0566B);

class TripProofPhoto {
  const TripProofPhoto(this.bytes, this.name);
  final Uint8List bytes;
  final String name;
}

typedef TripProofPicker = Future<TripProofPhoto?> Function();

/// Recovers a capture the OS kept after killing the app while the camera was
/// open (documented `retrieveLostData` flow in the image_picker package).
/// Shared by pickup and delivery proofs so a lost delivery capture is not
/// silently discarded either.
@visibleForTesting
Future<TripProofPhoto?> recoverLostTripProof({
  required Future<LostDataResponse> Function() retrieveLostData,
}) async {
  try {
    final lost = await retrieveLostData();
    final file = lost.file;
    if (file == null) return null;
    return TripProofPhoto(await file.readAsBytes(), file.name);
  } catch (_) {
    // retrieveLostData is Android-only; never block a camera pick elsewhere.
    return null;
  }
}

Future<TripProofPhoto?> _retrieveLostProof(ImagePicker picker) =>
    recoverLostTripProof(retrieveLostData: picker.retrieveLostData);

/// Injectable so widget tests can exercise the proof flow without a camera.
final tripProofPickerProvider = Provider<TripProofPicker>((ref) {
  return () async {
    final picker = ImagePicker();
    // The previous attempt may have been interrupted by the OS reclaiming the
    // app during capture; recover that file before reopening the camera.
    final recovered = await _retrieveLostProof(picker);
    if (recovered != null) return recovered;
    final image = await picker.pickImage(
      source: ImageSource.camera,
      maxWidth: 1600,
      imageQuality: 85,
    );
    if (image != null) return TripProofPhoto(await image.readAsBytes(), image.name);
    // The camera may have completed in a process that was killed afterwards.
    return _retrieveLostProof(picker);
  };
});

/// Screens 14 & 15 — the captain trip.
///
/// Screen 14: the trip progress with the single valid action for the current
/// status. Pickup and delivery confirmations go through
/// POST /orders/:id/proof/pickup|delivery: pickup needs the invoice photo for
/// invoice categories, while the delivery photo is optional everywhere.
/// Screen 15: the trip summary and earnings, shown once the
/// order is delivered/completed.
class CaptainTripScreen extends ConsumerStatefulWidget {
  const CaptainTripScreen({super.key, required this.orderId});

  final String orderId;

  @override
  ConsumerState<CaptainTripScreen> createState() => _CaptainTripScreenState();
}

class _CaptainTripScreenState extends ConsumerState<CaptainTripScreen>
    with WidgetsBindingObserver {
  static const _pollInterval = Duration(seconds: 10);
  static const _heartbeatInterval = Duration(seconds: 20);
  // The preview endpoint is cached server-side for 15 minutes. On the client
  // we refresh when the stage changes or the captain moves meaningfully, and
  // never on every 10-second order poll.
  static const _etaRefresh = Duration(minutes: 5);
  static const _etaRetryAfterFailure = Duration(seconds: 45);
  static const _etaMoveThresholdMeters = 300.0;
  static const _activeTripStatuses = <String>{
    'ACCEPTED',
    'ARRIVED_AT_PICKUP',
    'PICKED_UP',
    'ON_THE_WAY',
  };

  static const _statusLabels = <String, String>{
    'PENDING': 'بانتظار مندوب',
    'SEARCHING_CAPTAIN': 'جارٍ البحث عن مندوب',
    'ACCEPTED': 'تم قبول الطلب',
    'ARRIVED_AT_PICKUP': 'وصلت لموقع الاستلام',
    'PICKED_UP': 'تم استلام الشحنة',
    'ON_THE_WAY': 'الشحنة في الطريق',
    'DELIVERED': 'تم التسليم',
    'COMPLETED': 'الطلب مكتمل',
    'CANCELLED': 'تم إلغاء الطلب',
  };

  Timer? _timer;
  Timer? _heartbeatTimer;
  bool _sendingHeartbeat = false;
  bool _loading = true;
  bool _busy = false;
  bool _showingPickupProof = false;
  bool _cancelledExitStarted = false;
  bool _unavailable = false;
  Map<String, dynamic>? _rating;
  bool _ratingBusy = false;
  bool _ratingHidden = false;
  bool _ratingRequested = false;
  int _ratingStars = 5;
  final TextEditingController _ratingComment = TextEditingController();
  String? _error;
  Map<String, dynamic> _order = const {};
  List<dynamic> _events = const [];
  List<dynamic> _proofs = const [];

  /// Read-only ETA for the active leg. `null` hides the ETA entirely, which is
  /// the required behaviour when there is no GPS fix or the preview fails.
  RoutePreview? _eta;
  LatLng? _etaOrigin;
  String? _etaStageKey;
  DateTime? _etaFetchedAt;
  DateTime? _etaFailedAt;
  bool _etaLoading = false;
  int _etaToken = 0;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
    _timer = Timer.periodic(_pollInterval, (_) {
      if (!mounted || _busy || _loading) return;
      _load(silent: true);
    });
    // The server needs a fresh captain position for the client's live map.
    // 20 seconds matches the availability heartbeat and stays inside the
    // global API rate limit for a single trip.
    _heartbeatTimer = Timer.periodic(_heartbeatInterval, (_) {
      _sendHeartbeat();
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _heartbeatTimer ??= Timer.periodic(_heartbeatInterval, (_) {
        _sendHeartbeat();
      });
      _timer ??= Timer.periodic(_pollInterval, (_) {
        if (!mounted || _busy || _loading) return;
        _load(silent: true);
      });
      _load(silent: true);
      _sendHeartbeat();
      return;
    }
    if (state == AppLifecycleState.paused ||
        state == AppLifecycleState.inactive ||
        state == AppLifecycleState.detached) {
      // No location heartbeat or polling while the app is in the background.
      _heartbeatTimer?.cancel();
      _heartbeatTimer = null;
      _timer?.cancel();
      _timer = null;
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _timer?.cancel();
    _heartbeatTimer?.cancel();
    _ratingComment.dispose();
    super.dispose();
  }

  String get _status => _order['status'] as String? ?? '';

  /// Purchase categories must upload the invoice photo; the rest may confirm
  /// pickup without a photo.
  bool get _requiresInvoice =>
      requiresInvoicePhoto(_order['category']?.toString());

  Future<void> _load({bool silent = false}) async {
    final api = ref.read(apiClientProvider);
    if (!silent && mounted) setState(() => _loading = true);
    try {
      final results = await Future.wait([
        api.getMap('/orders/${widget.orderId}'),
        api.getList('/orders/${widget.orderId}/events'),
        api.getList('/orders/${widget.orderId}/proofs'),
      ]);
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = null;
        _unavailable = false;
        _order = results[0] as Map<String, dynamic>;
        _events = results[1] as List<dynamic>;
        _proofs = results[2] as List<dynamic>;
        if (_status != 'ARRIVED_AT_PICKUP') _showingPickupProof = false;
      });
      if (_status == 'CANCELLED') {
        _leaveTrip('تم إلغاء الطلب من العميل، والعمولة مردودة');
        return;
      }
      if ((_status == 'DELIVERED' || _status == 'COMPLETED') &&
          !_ratingRequested &&
          !_ratingHidden) {
        _ratingRequested = true;
        _loadRating();
      }
      if (_isActive) {
        // Refreshes only when the leg changes, the captain has moved enough,
        // or the cached preview has expired.
        unawaited(_maybeLoadEta());
      } else {
        _clearEta();
      }
      // Send one immediate fix when the trip is first shown (or refreshed);
      // the 20-second timer covers the rest of the journey.
      if (!silent) _sendHeartbeat();
    } catch (error) {
      final unavailable = ApiClient.isUnavailable(error);
      if (unavailable) {
        // The order was accepted by another captain or removed. Stop polling
        // so the same forbidden screen is not requested every 10 seconds.
        _timer?.cancel();
        _heartbeatTimer?.cancel();
      }
      if (!mounted) return;
      if (silent && !unavailable) return;
      setState(() {
        _loading = false;
        _unavailable = unavailable;
        _error = unavailable
            ? 'هذا الطلب لم يعد متاحًا لك أو تم قبوله من كابتن آخر'
            : ApiClient.errorMessage(error);
      });
    }
  }

  /// Best-effort position update for the trip. A missing GPS fix or a network
  /// blip never interrupts the captain; PostgreSQL keeps the last good point.
  Future<void> _sendHeartbeat() async {
    if (!mounted ||
        _sendingHeartbeat ||
        !_activeTripStatuses.contains(_status)) {
      return;
    }
    _sendingHeartbeat = true;
    try {
      final result = await ref.read(locationServiceProvider).current();
      final point = result.point;
      if (point == null) return;
      ref.read(captainLocationProvider.notifier).state = point;
      await ref
          .read(apiClientProvider)
          .post(
            '/orders/${widget.orderId}/location',
            data: {'latitude': point.latitude, 'longitude': point.longitude},
          );
      unawaited(_maybeLoadEta());
    } catch (_) {
      // Heartbeats are telemetry, not a user action: retry on the next tick.
    } finally {
      _sendingHeartbeat = false;
    }
  }

  /// The active leg: pickup before the parcel is collected, then the client.
  /// This is deliberately separate from [_navigationTarget] so ETA always
  /// follows the requested stage while the external maps shortcut keeps its
  /// existing behaviour.
  LatLng? _etaTarget() {
    const toPickup = <String>{'ACCEPTED', 'ARRIVED_AT_PICKUP'};
    final pickup = toPickup.contains(_status);
    return _point(
      _order[pickup ? 'pickupLatitude' : 'deliveryLatitude'],
      _order[pickup ? 'pickupLongitude' : 'deliveryLongitude'],
    );
  }

  Future<void> _maybeLoadEta() async {
    if (!mounted) return;
    if (!_isActive) {
      _clearEta();
      return;
    }
    final target = _etaTarget();
    final origin = ref.read(captainLocationProvider);
    if (target == null || origin == null || !isValidPoint(origin)) {
      // No GPS fix: hide the ETA instead of showing a made-up number.
      _clearEta();
      return;
    }

    final now = DateTime.now();
    final stageKey =
        '$_status:${target.latitude.toStringAsFixed(4)}:${target.longitude.toStringAsFixed(4)}';
    final stageChanged = stageKey != _etaStageKey;
    final moved =
        _etaOrigin == null ||
        const Distance().as(LengthUnit.Meter, _etaOrigin!, origin) >=
            _etaMoveThresholdMeters;
    final fresh =
        _etaFetchedAt != null && now.difference(_etaFetchedAt!) < _etaRefresh;
    final retryBlocked =
        _etaFailedAt != null &&
        now.difference(_etaFailedAt!) < _etaRetryAfterFailure;
    final mustRefresh = stageChanged || moved;

    if (!mustRefresh) {
      if (fresh) return;
      if (retryBlocked) return;
    }
    if (_etaLoading && !mustRefresh) return;

    if (mustRefresh) {
      // Invalidate any in-flight request for the previous leg/origin and
      // remove its cached result immediately. Its response is ignored even if
      // it arrives later because its token is now stale.
      _etaToken++;
      _etaLoading = false;
      _etaFetchedAt = null;
      if (_eta != null) setState(() => _eta = null);
    }

    // Record the leg being requested so repeated polls do not start duplicate
    // requests while this one is in flight.
    _etaStageKey = stageKey;
    _etaOrigin = origin;
    _etaFailedAt = null;
    _etaLoading = true;
    final token = ++_etaToken;
    try {
      final preview = await ref
          .read(routingClientProvider)
          .preview(origin, target);
      if (!mounted || token != _etaToken) return;
      setState(() {
        _eta = preview;
        _etaFetchedAt = DateTime.now();
      });
    } catch (_) {
      if (!mounted || token != _etaToken) return;
      // The ETA is a convenience, never a blocker: hide it on failure.
      setState(() {
        _eta = null;
        _etaFetchedAt = null;
        _etaFailedAt = DateTime.now();
      });
      unawaited(
        MapDiagnostics.record(
          category: MapDiagnosticCategory.route,
          message: 'trip_eta_failed',
        ),
      );
    } finally {
      if (token == _etaToken) _etaLoading = false;
    }
  }

  void _clearEta() {
    _etaToken++;
    _etaLoading = false;
    if (_eta == null &&
        _etaStageKey == null &&
        _etaFetchedAt == null &&
        _etaFailedAt == null) {
      return;
    }
    if (!mounted) return;
    setState(() {
      _eta = null;
      _etaOrigin = null;
      _etaStageKey = null;
      _etaFetchedAt = null;
      _etaFailedAt = null;
    });
  }

  String _formatEtaDuration(int seconds) {
    if (seconds <= 0) return '—';
    final minutes = (seconds / 60).ceil();
    if (minutes < 60) return '$minutes د';
    final hours = minutes ~/ 60;
    final rest = minutes % 60;
    return rest == 0 ? '$hours س' : '$hours س $rest د';
  }

  String _formatEtaDistance(int meters) {
    if (meters <= 0) return '—';
    if (meters < 1000) return '$meters م';
    return '${(meters / 1000).toStringAsFixed(1)} كم';
  }

  String _etaSubtitle() {
    final eta = _eta;
    if (eta == null) return 'المسافة المتبقية غير متاحة الآن';
    final approximate = eta.approximate ? ' (تقديري)' : '';
    return 'الوصول خلال ${_formatEtaDuration(eta.durationSeconds)}$approximate'
        ' • ${_formatEtaDistance(eta.distanceMeters)}';
  }

  Future<void> _openNavigation() async {
    final target = _navigationTarget();
    if (target == null) return;
    final origin = ref.read(captainLocationProvider);
    await ref.read(urlOpenerProvider)(
      mapsDirectionsUri(
        destinationLatitude: target.latitude,
        destinationLongitude: target.longitude,
        originLatitude: origin?.latitude,
        originLongitude: origin?.longitude,
      ),
    );
  }

  Future<void> _openOsmCopyright() async {
    await ref.read(urlOpenerProvider)(
      Uri.parse('https://www.openstreetmap.org/copyright'),
    );
  }

  Future<void> _callRecipient() async {
    final phone = _order['recipientPhone']?.toString().trim() ?? '';
    if (phone.isEmpty) {
      _toast('لا يوجد رقم هاتف للمستلم');
      return;
    }
    await ref.read(urlOpenerProvider)(telephoneUri(phone));
  }

  /// Pickup until the parcel is handed over, delivery once it is picked up.
  LatLng? _navigationTarget() {
    const pickupStages = <String>{'ACCEPTED', 'ARRIVED_AT_PICKUP', 'PICKED_UP'};
    final toPickup = _showingPickupProof || pickupStages.contains(_status);
    return _point(
      _order[toPickup ? 'pickupLatitude' : 'deliveryLatitude'],
      _order[toPickup ? 'pickupLongitude' : 'deliveryLongitude'],
    );
  }

  Future<void> _run(Future<void> Function() action) async {
    setState(() => _busy = true);
    try {
      await action();
      await _load(silent: true);
    } catch (error) {
      if (mounted) _toast(ApiClient.errorMessage(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _transition(String status) => _run(() async {
    await ref
        .read(apiClientProvider)
        .patch('/orders/${widget.orderId}/status', data: {'status': status});
    if (mounted) _toast('تم تحديث حالة الطلب');
  });

  /// The single retryable start-delivery request. Used by the PICKED_UP button,
  /// by the automatic step after pickup proof, and after a failed auto-attempt.
  Future<void> _startDeliveryRequest() async {
    await ref
        .read(apiClientProvider)
        .patch(
          '/orders/${widget.orderId}/status',
          data: {'status': 'ON_THE_WAY'},
        );
    if (mounted) _toast('تم بدء التوصيل');
  }

  Future<void> _startDelivery() => _run(_startDeliveryRequest);

  /// Returns false when the captain cancelled the picker, so an attempt never
  /// advances the trip without the photo the server requires.
  Future<bool> _uploadProof(String type, String label) async {
    final photo = await ref.read(tripProofPickerProvider)();
    if (photo == null) return false;
    await ref
        .read(apiClientProvider)
        .uploadFile(
          '/orders/${widget.orderId}/proof/$type',
          photo.bytes,
          photo.name,
          field: 'photo',
        );
    if (mounted) _toast(label);
    return true;
  }

  Future<void> _submitPickupProof() => _run(() async {
    final uploaded = await _uploadProof('pickup', 'تم تأكيد استلام الشحنة');
    if (!uploaded) return;
    if (mounted) {
      setState(() => _showingPickupProof = false);
    }
    await _autoStartDelivery();
  });

  /// Non-invoice categories may skip the optional pickup photo: the plain
  /// PATCH is allowed by the server for those categories only.
  Future<void> _continueWithoutPickupPhoto() => _run(() async {
    await ref
        .read(apiClientProvider)
        .patch(
          '/orders/${widget.orderId}/status',
          data: {'status': 'PICKED_UP'},
        );
    if (mounted) {
      setState(() => _showingPickupProof = false);
      _toast('تم تأكيد الاستلام بدون صورة');
    }
    await _autoStartDelivery();
  });

  Future<void> _autoStartDelivery() async {
    try {
      await _startDeliveryRequest();
    } catch (_) {
      // The server has already moved to PICKED_UP. Keep the same button
      // visible so the captain can retry without losing the proof.
      if (mounted) {
        _toast('تعذر بدء التوصيل تلقائيًا، اضغط «ابدأ التوصيل».');
      }
    }
  }

  Future<void> _submitDeliveryProof() => _run(() async {
    final uploaded = await _uploadProof('delivery', 'تم تأكيد تسليم الشحنة');
    if (!uploaded && mounted) {
      _toast('لم يتم التسليم. التقط صورة أو اختر «تسليم بدون صورة».');
    }
  });

  /// Delivery photo is optional for every category. The proof endpoint still
  /// records the DELIVERY row (without a photo path) and performs the same
  /// ON_THE_WAY -> DELIVERED transition and side effects.
  Future<void> _submitDeliveryWithoutPhoto() => _run(() async {
    await ref
        .read(apiClientProvider)
        .post('/orders/${widget.orderId}/proof/delivery', data: {});
    if (mounted) _toast('تم تأكيد التسليم بدون صورة');
  });

  Future<void> _loadRating() async {
    try {
      final data = await ref
          .read(apiClientProvider)
          .getMap('/orders/${widget.orderId}/rating');
      if (!mounted) return;
      setState(() {
        _rating = data.isNotEmpty ? Map<String, dynamic>.from(data) : null;
      });
    } catch (_) {
      // A rating is optional; retry on the next poll without blocking the trip.
      if (mounted) setState(() => _ratingRequested = false);
    }
  }

  Future<void> _submitRating() async {
    if (_ratingBusy || _rating != null || _ratingHidden) return;
    setState(() => _ratingBusy = true);
    try {
      final comment = _ratingComment.text.trim();
      await ref
          .read(apiClientProvider)
          .post(
            '/orders/${widget.orderId}/rating',
            data: {
              'stars': _ratingStars,
              if (comment.isNotEmpty) 'comment': comment,
            },
          );
      if (mounted) {
        setState(() {
          _rating = {
            'stars': _ratingStars,
            if (comment.isNotEmpty) 'comment': comment,
          };
        });
        _toast('شكرًا لتقييمك');
      }
    } catch (error) {
      if (!mounted) return;
      if (ApiClient.isConflict(error)) {
        // Another device/session already rated: treat it as done and hide the
        // optional card instead of showing an error.
        setState(() {
          _ratingHidden = true;
          _rating = null;
        });
        _toast('تم تقييمك بالفعل');
      } else {
        _toast(ApiClient.errorMessage(error));
      }
    } finally {
      if (mounted) setState(() => _ratingBusy = false);
    }
  }

  Future<void> _releaseOrder() async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await ref
          .read(apiClientProvider)
          .post('/orders/${widget.orderId}/release');
      if (mounted) _leaveTrip('تم إرجاع الطلب إلى قائمة الطلبات');
    } catch (error) {
      if (mounted) _toast(ApiClient.errorMessage(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// Leaves a trip that can no longer be worked. Timers stop immediately so a
  /// cancelled order never keeps polling from a disposed screen.
  void _leaveTrip(String message) {
    if (_cancelledExitStarted) return;
    _cancelledExitStarted = true;
    _timer?.cancel();
    _heartbeatTimer?.cancel();
    final messenger = ScaffoldMessenger.maybeOf(context);
    messenger?.showSnackBar(SnackBar(content: Text(message)));
    if (context.canPop()) {
      context.pop();
    } else {
      context.go('/');
    }
  }

  void _toast(String message) {
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text(message)));
  }

  @override
  Widget build(BuildContext context) {
    final sheetMaxHeight = MediaQuery.sizeOf(context).height * 0.72;
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: _bg,
        body: Stack(
          children: [
            Positioned.fill(child: _mapBackground()),
            Positioned.fill(
              child: IgnorePointer(
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    gradient: LinearGradient(
                      begin: Alignment.topCenter,
                      end: Alignment.bottomCenter,
                      colors: [
                        _bg.withValues(alpha: 0.62),
                        _bg.withValues(alpha: 0.08),
                        _bg.withValues(alpha: 0.48),
                      ],
                      stops: const [0, 0.38, 1],
                    ),
                  ),
                ),
              ),
            ),
            SafeArea(
              bottom: false,
              child: Column(
                children: [
                  _header(),
                  const SizedBox(height: 12),
                  _navigationBanner(),
                  const Spacer(),
                ],
              ),
            ),
            if (_loading)
              const Positioned.fill(
                child: Center(child: CircularProgressIndicator(color: _accent)),
              )
            else if (_error != null)
              Positioned.fill(
                child: Center(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 24),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        _errorBox(_error!),
                        const SizedBox(height: 12),
                        if (_unavailable)
                          FilledButton.icon(
                            onPressed: () => context.go('/'),
                            icon: const Icon(Icons.home_rounded),
                            label: const Text('العودة للرئيسية'),
                          )
                        else
                          FilledButton.icon(
                            onPressed: () => _load(),
                            icon: const Icon(Icons.refresh),
                            label: const Text('إعادة المحاولة'),
                          ),
                      ],
                    ),
                  ),
                ),
              )
            else
              Positioned(
                left: 0,
                right: 0,
                bottom: 0,
                child: ConstrainedBox(
                  constraints: BoxConstraints(maxHeight: sheetMaxHeight),
                  child: _tripSheet(),
                ),
              ),
            // OSM requires attribution to stay visible on the map. The bottom
            // sheet covers the map's own bottom corner, so the credit sits just
            // above the sheet instead of underneath it.
            if (!_loading && _error == null)
              Positioned(
                left: 14,
                bottom: sheetMaxHeight + 8,
                child: Directionality(
                  textDirection: TextDirection.ltr,
                  child: GestureDetector(
                    onTap: _openOsmCopyright,
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 4,
                      ),
                      decoration: BoxDecoration(
                        color: _bg.withValues(alpha: 0.72),
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: const Text(
                        '© OpenStreetMap contributors',
                        style: TextStyle(color: _muted, fontSize: 10),
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  /// Brand header that floats over the map, matching the reference design.
  Widget _header() {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
      child: Row(
        children: [
          Material(
            color: _panel.withValues(alpha: 0.86),
            shape: const CircleBorder(),
            child: IconButton(
              onPressed: () =>
                  context.canPop() ? context.pop() : context.go('/'),
              icon: const Icon(Icons.arrow_back, color: _text, size: 20),
            ),
          ),
          const SizedBox(width: 10),
          Container(
            width: 40,
            height: 40,
            decoration: const BoxDecoration(
              color: _accent,
              shape: BoxShape.circle,
            ),
            child: const Icon(Icons.location_on, color: _bg, size: 25),
          ),
          const SizedBox(width: 10),
          const Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Waslny',
                  style: TextStyle(
                    color: _text,
                    fontSize: 18,
                    fontWeight: FontWeight.w900,
                    height: 1.0,
                  ),
                ),
                Text(
                  'Orders',
                  style: TextStyle(
                    color: _text,
                    fontSize: 18,
                    fontWeight: FontWeight.w900,
                    height: 1.0,
                  ),
                ),
              ],
            ),
          ),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 8),
            decoration: BoxDecoration(
              color: const Color(0xFF153C2B),
              borderRadius: BorderRadius.circular(24),
              border: Border.all(color: _accent.withValues(alpha: 0.35)),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  _pillLabel(),
                  style: const TextStyle(
                    color: _text,
                    fontSize: 12.5,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(width: 7),
                Icon(Icons.circle, color: _accent, size: 9),
              ],
            ),
          ),
        ],
      ),
    );
  }

  /// Turn-by-turn style banner. The instruction is derived from the trip
  /// stage; the ETA line only appears while a leg is actually being driven.
  Widget _navigationBanner() {
    return Container(
      margin: const EdgeInsets.symmetric(horizontal: 16),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: _panel.withValues(alpha: 0.92),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: Colors.white12),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.22),
            blurRadius: 18,
            offset: const Offset(0, 8),
          ),
        ],
      ),
      child: Row(
        children: [
          Container(
            width: 48,
            height: 48,
            decoration: BoxDecoration(
              color: _panelSoft,
              borderRadius: BorderRadius.circular(14),
            ),
            child: Icon(_bannerIcon(), color: _text, size: 30),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  _bannerInstruction(),
                  style: const TextStyle(
                    color: _text,
                    fontSize: 16,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                if (_isActive) ...[
                  const SizedBox(height: 4),
                  Text(
                    _etaSubtitle(),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(color: _muted, fontSize: 12.5),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }

  String _pillLabel() {
    switch (_status) {
      case 'DELIVERED':
        return 'بانتظار التأكيد';
      case 'COMPLETED':
        return 'مكتملة';
      case 'CANCELLED':
        return 'ملغاة';
      default:
        return 'رحلة نشطة';
    }
  }

  String _bannerInstruction() {
    if (_status == 'CANCELLED') return 'تم إلغاء الطلب';
    if (_showingPickupProof) {
      return _requiresInvoice
          ? 'ارفع صورة الفاتورة لبدء التوصيل'
          : 'ارفع صورة الاستلام أو تابع بدون صورة';
    }
    switch (_status) {
      case 'ACCEPTED':
        return 'توجّه إلى موقع الاستلام';
      case 'ARRIVED_AT_PICKUP':
        return 'أكمل استلام الشحنة';
      case 'PICKED_UP':
        return 'توجّه إلى موقع التسليم';
      case 'ON_THE_WAY':
        return 'أنت في الطريق إلى العميل';
      case 'DELIVERED':
        return 'بانتظار تأكيد العميل';
      case 'COMPLETED':
        return 'اكتملت الرحلة بنجاح';
      default:
        return _statusLabels[_status] ?? 'رحلة نشطة';
    }
  }

  IconData _bannerIcon() {
    if (_status == 'CANCELLED') return Icons.cancel_outlined;
    if (_status == 'DELIVERED' || _status == 'COMPLETED') {
      return Icons.flag_rounded;
    }
    return Icons.turn_right_rounded;
  }

  /// The fixed, scrollable bottom sheet. It keeps every existing section but
  /// renders it over the map with the reference design.
  Widget _tripSheet() {
    final bottomInset = MediaQuery.paddingOf(context).bottom;
    return Container(
      decoration: BoxDecoration(
        color: _bg.withValues(alpha: 0.98),
        borderRadius: const BorderRadius.vertical(top: Radius.circular(28)),
        border: const Border(top: BorderSide(color: Colors.white12)),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.35),
            blurRadius: 26,
            offset: const Offset(0, -10),
          ),
        ],
      ),
      child: RefreshIndicator(
        color: _accent,
        backgroundColor: _panelSoft,
        onRefresh: () => _load(),
        child: SingleChildScrollView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: EdgeInsets.fromLTRB(20, 10, 20, 18 + bottomInset),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Center(
                child: Container(
                  width: 42,
                  height: 4,
                  decoration: BoxDecoration(
                    color: Colors.white30,
                    borderRadius: BorderRadius.circular(5),
                  ),
                ),
              ),
              const SizedBox(height: 8),
              _sheetHeader(),
              const SizedBox(height: 16),
              if (_isActive) ...[_statsRow(), const SizedBox(height: 16)],
              const Divider(color: _line, height: 1),
              const SizedBox(height: 14),
              _customerRow(),
              if (_showQuickActions) ...[
                const SizedBox(height: 16),
                _quickActions(),
              ],
              const SizedBox(height: 16),
              const Divider(color: _line, height: 1),
              const SizedBox(height: 14),
              _stageSection(),
              const SizedBox(height: 16),
              _routeCard(),
              if (_status == 'DELIVERED' || _status == 'COMPLETED') ...[
                const SizedBox(height: 16),
                _summaryCard(),
                if (!_ratingHidden) ...[
                  const SizedBox(height: 16),
                  _ratingCard(),
                ],
              ],
              if (_events.isNotEmpty) ...[
                const SizedBox(height: 16),
                _timelineCard(),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _sheetHeader() {
    return Row(
      children: [
        Container(
          width: 50,
          height: 50,
          decoration: BoxDecoration(
            color: const Color(0xFF153C2B),
            shape: BoxShape.circle,
            border: Border.all(color: _accent.withValues(alpha: 0.35)),
          ),
          child: const Icon(
            Icons.local_shipping_rounded,
            color: _accent,
            size: 26,
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'تفاصيل الرحلة',
                style: TextStyle(
                  color: _text,
                  fontSize: 19,
                  fontWeight: FontWeight.w900,
                ),
              ),
              const SizedBox(height: 3),
              Text(
                _stepTitle(),
                style: const TextStyle(
                  color: _accent,
                  fontSize: 13,
                  fontWeight: FontWeight.w700,
                ),
              ),
              if ((_statusLabels[_status] ?? _status) != _stepTitle()) ...[
                const SizedBox(height: 2),
                Text(
                  _statusLabels[_status] ?? _status,
                  style: const TextStyle(color: _muted, fontSize: 12),
                ),
              ],
            ],
          ),
        ),
        if (_isActive) ...[
          const SizedBox(width: 8),
          // No Tooltip here: its long-press recogniser would win the gesture
          // arena and cancel the two-second hold that raises the alert. The
          // button already exposes the same hint through Semantics.
          SosButton(
            compact: true,
            orderId: '${_order['id'] ?? widget.orderId}',
          ),
        ],
      ],
    );
  }

  Widget _statsRow() {
    final eta = _eta;
    return Row(
      children: [
        Expanded(
          child: _stat(
            icon: Icons.route_rounded,
            label: 'المسافة المتبقية',
            value: eta == null ? '—' : _formatEtaDistance(eta.distanceMeters),
          ),
        ),
        Container(width: 1, height: 46, color: _line),
        Expanded(
          child: _stat(
            icon: Icons.schedule_rounded,
            label: eta?.approximate == true
                ? 'الوقت التقديري'
                : 'الوقت المتوقع',
            value: eta == null ? '—' : _formatEtaDuration(eta.durationSeconds),
          ),
        ),
        Container(width: 1, height: 46, color: _line),
        Expanded(
          child: _stat(
            icon: Icons.inventory_2_outlined,
            label: 'نوع الشحنة',
            value: _categoryLabel(_order['category'] as String?),
          ),
        ),
      ],
    );
  }

  Widget _stat({
    required IconData icon,
    required String label,
    required String value,
  }) {
    return Column(
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(icon, color: _muted, size: 18),
            const SizedBox(width: 6),
            Text(
              value,
              style: const TextStyle(
                color: _text,
                fontSize: 17,
                fontWeight: FontWeight.w900,
              ),
            ),
          ],
        ),
        const SizedBox(height: 3),
        Text(label, style: const TextStyle(color: _muted, fontSize: 11.5)),
      ],
    );
  }

  Widget _customerRow() {
    final name = _order['recipientName']?.toString().trim() ?? '';
    final reference = _order['reference']?.toString() ?? '';
    return Row(
      children: [
        const CircleAvatar(
          radius: 22,
          backgroundColor: _panelSoft,
          child: Icon(Icons.person, color: _muted),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                name.isEmpty ? 'العميل' : name,
                style: const TextStyle(
                  color: _text,
                  fontSize: 15,
                  fontWeight: FontWeight.w800,
                ),
              ),
              if (reference.isNotEmpty)
                Text(
                  'طلب $reference',
                  style: const TextStyle(color: _muted, fontSize: 12),
                ),
            ],
          ),
        ),
      ],
    );
  }

  bool get _isActive => _activeTripStatuses.contains(_status);

  bool get _showNavigation => _status == 'ACCEPTED' || _status == 'ON_THE_WAY';

  bool get _showQuickActions => (kChatEnabled && _isActive) || _showNavigation;

  Widget _quickActions() {
    final clientId = _order['clientId']?.toString() ?? '';
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceEvenly,
      children: [
        if (kChatEnabled && _isActive)
          _quickAction(
            actionKey: const ValueKey('trip-chat-button'),
            icon: Icons.chat_bubble_outline,
            label: 'مراسلة العميل',
            onPressed: clientId.isEmpty ? null : _openChat,
          ),
        if (_showNavigation)
          _quickAction(
            actionKey: const ValueKey('trip-navigate-button'),
            icon: Icons.near_me_outlined,
            label: 'عرض الاتجاهات',
            onPressed: _openNavigation,
          ),
        if (_showNavigation)
          _quickAction(
            actionKey: const ValueKey('trip-call-button'),
            icon: Icons.phone,
            label: 'اتصال',
            onPressed: _callRecipient,
            accent: true,
          ),
      ],
    );
  }

  Widget _quickAction({
    required Key actionKey,
    required IconData icon,
    required String label,
    required VoidCallback? onPressed,
    bool accent = false,
  }) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Material(
          color: accent ? _accent : _panelSoft,
          shape: const CircleBorder(),
          child: IconButton(
            key: actionKey,
            onPressed: onPressed,
            icon: Icon(icon, color: accent ? _bg : _text, size: 22),
          ),
        ),
        const SizedBox(height: 6),
        Text(label, style: const TextStyle(color: _muted, fontSize: 11.5)),
      ],
    );
  }

  /// Opens the real chat screen with the client's Waslny user id and role.
  void _openChat() {
    final clientId = _order['clientId']?.toString() ?? '';
    if (clientId.isEmpty) return;
    final client = _order['client'];
    final name = client is Map ? client['name']?.toString() ?? '' : '';
    context.push(
      '/chat/${widget.orderId}',
      extra: {
        'counterpartId': clientId,
        'counterpartRole': 'CLIENT',
        'counterpartName': name.isEmpty ? tr(ar: 'العميل', en: 'Client') : name,
      },
    );
  }

  Widget _stageSection() {
    final action = _actionLabel();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (_showingPickupProof) ...[
          _stageAddress(pickup: true),
          const SizedBox(height: 8),
          Text(
            _requiresInvoice
                ? 'صورة الفاتورة مطلوبة'
                : 'صورة الاستلام اختيارية لهذه الفئة. يمكنك رفع صورة أو المتابعة بدون صورة.',
            key: ValueKey(
              _requiresInvoice
                  ? 'pickup-invoice-required-message'
                  : 'pickup-photo-optional-message',
            ),
            style: TextStyle(
              color: _requiresInvoice ? _text : _muted,
              fontSize: 12.5,
              fontWeight: _requiresInvoice ? FontWeight.w800 : FontWeight.w400,
            ),
          ),
          if (_requiresInvoice) ...[
            const SizedBox(height: 4),
            const Text(
              'التقط صورة فاتورة الشراء لإتمام استلام الطلب.',
              style: TextStyle(color: _muted, fontSize: 12),
            ),
          ],
        ] else if (_status == 'ACCEPTED' ||
            _status == 'ARRIVED_AT_PICKUP' ||
            _status == 'PICKED_UP') ...[
          _stageAddress(pickup: true),
        ] else if (_status == 'ON_THE_WAY') ...[
          _stageAddress(pickup: false),
          const SizedBox(height: 4),
          const Text(
            'صورة التسليم اختيارية. التقط صورة أو سلّم بدون صورة.',
            key: ValueKey('delivery-photo-optional-message'),
            style: TextStyle(color: _muted, fontSize: 12),
          ),
        ],
        if (_status == 'DELIVERED') ...[
          const Text(
            'في انتظار تأكيد العميل لاستلام الشحنة لإكمال الطلب وتحويل الأرباح.',
            style: TextStyle(color: _muted, fontSize: 12.5),
          ),
        ],
        if (action != null) ...[
          const SizedBox(height: 14),
          if (_status == 'ON_THE_WAY')
            Row(
              children: [
                Expanded(
                  child: _primaryAction(action, _busy ? null : _performAction),
                ),
                const SizedBox(width: 10),
                SizedBox(
                  width: 124,
                  height: 55,
                  child: OutlinedButton(
                    key: const ValueKey('delivery-without-photo'),
                    onPressed: _busy ? null : _submitDeliveryWithoutPhoto,
                    style: OutlinedButton.styleFrom(
                      foregroundColor: _muted,
                      side: const BorderSide(color: _line),
                      padding: const EdgeInsets.symmetric(horizontal: 6),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(14),
                      ),
                    ),
                    child: const Text(
                      'تسليم بدون صورة',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 11.5,
                      ),
                    ),
                  ),
                ),
              ],
            )
          else
            _primaryAction(action, _busy ? null : _performAction),
        ],
        if (_showingPickupProof && !_requiresInvoice) ...[
          const SizedBox(height: 10),
          OutlinedButton.icon(
            key: const ValueKey('continue-without-pickup-photo'),
            onPressed: _busy ? null : _continueWithoutPickupPhoto,
            style: OutlinedButton.styleFrom(
              foregroundColor: _muted,
              side: const BorderSide(color: _line),
              minimumSize: const Size.fromHeight(48),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(14),
              ),
            ),
            icon: const Icon(Icons.skip_next_rounded, size: 18),
            label: const Text(
              'متابعة بدون صورة',
              style: TextStyle(fontWeight: FontWeight.w800),
            ),
          ),
        ],
        if (_status == 'ACCEPTED') ...[
          const SizedBox(height: 10),
          OutlinedButton.icon(
            key: const ValueKey('trip-release-button'),
            onPressed: _busy ? null : _releaseOrder,
            style: OutlinedButton.styleFrom(
              foregroundColor: _danger,
              side: const BorderSide(color: _danger),
              minimumSize: const Size.fromHeight(48),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(14),
              ),
            ),
            icon: const Icon(Icons.logout_rounded, size: 18),
            label: const Text(
              'اعتذار',
              style: TextStyle(fontWeight: FontWeight.w800),
            ),
          ),
        ],
      ],
    );
  }

  Widget _stageAddress({required bool pickup}) => _lineRow(
    pickup ? Icons.trip_origin : Icons.place_outlined,
    pickup ? _accent : _danger,
    pickup ? 'الاستلام' : 'التسليم',
    (pickup ? _order['pickupLabel'] : _order['deliveryLabel'])?.toString() ??
        '',
  );

  Widget _primaryAction(String label, VoidCallback? onPressed) => SizedBox(
    width: double.infinity,
    height: 55,
    child: ElevatedButton.icon(
      key: const ValueKey('trip-primary-action'),
      onPressed: onPressed,
      style: ElevatedButton.styleFrom(
        backgroundColor: _accent,
        foregroundColor: _bg,
        disabledBackgroundColor: _accent.withValues(alpha: 0.4),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(15)),
      ),
      icon: const Icon(Icons.arrow_forward_rounded, size: 19),
      label: Text(
        label,
        style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15.5),
      ),
    ),
  );

  String _stepTitle() {
    if (_showingPickupProof) return 'استلام الأوردر';
    switch (_status) {
      case 'ACCEPTED':
        return 'التوجه للعميل';
      case 'ARRIVED_AT_PICKUP':
        return 'الوصول';
      case 'PICKED_UP':
        return 'تم استلام الأوردر';
      case 'ON_THE_WAY':
        return 'التوجه لموقع التسليم';
      case 'DELIVERED':
        return 'تم التسليم';
      case 'COMPLETED':
        return 'اكتملت الرحلة';
      case 'CANCELLED':
        return 'تم إلغاء الطلب';
      default:
        return _statusLabels[_status] ?? _status;
    }
  }

  /// Navigation and phone shortcuts are only offered once the order is
  /// accepted — before that the captain has no recipient to contact.

  String? _actionLabel() {
    if (_showingPickupProof) {
      return _requiresInvoice
          ? 'تصوير ورفع صورة الفاتورة'
          : 'تصوير ورفع صورة الاستلام';
    }
    switch (_status) {
      case 'ACCEPTED':
        return 'وصلت';
      case 'ARRIVED_AT_PICKUP':
        return 'استلمت الأوردر';
      case 'PICKED_UP':
        return 'ابدأ التوصيل';
      case 'ON_THE_WAY':
        return 'التقاط صورة';
      default:
        return null;
    }
  }

  void _performAction() {
    if (_showingPickupProof) {
      _submitPickupProof();
      return;
    }
    switch (_status) {
      case 'ACCEPTED':
        _transition('ARRIVED_AT_PICKUP');
        return;
      case 'ARRIVED_AT_PICKUP':
        if (mounted) setState(() => _showingPickupProof = true);
        return;
      case 'PICKED_UP':
        _startDelivery();
        return;
      case 'ON_THE_WAY':
        _submitDeliveryProof();
        return;
    }
  }

  /// Full-bleed map behind the sheet, with the captain's own position when it
  /// is known. Straight line only: the backend does not compute road routes.
  Widget _mapBackground() {
    final pickup = _point(_order['pickupLatitude'], _order['pickupLongitude']);
    final delivery = _point(
      _order['deliveryLatitude'],
      _order['deliveryLongitude'],
    );
    final rawCaptain = ref.watch(captainLocationProvider);
    final captain = isValidPoint(rawCaptain) ? rawCaptain : null;
    if (pickup == null) {
      return const DecoratedBox(
        decoration: BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [Color(0xFF0D1424), Color(0xFF12233D)],
          ),
        ),
      );
    }
    // Ignore malformed/duplicate points: a one-point or zero-size box makes
    // FlutterMap request an invalid zoom.
    final points = validMapPoints([pickup, delivery, captain]);
    final bounds = mapBoundsForPoints(points);
    return MapErrorBoundary(
      dark: true,
      builder: (context, boundary) => FlutterMap(
        key: ValueKey('captain-trip-map-${boundary.epoch}'),
        options: MapOptions(
          initialCenter: captain ?? pickup,
          initialZoom: 14,
          initialCameraFit: bounds == null
              ? null
              : CameraFit.bounds(
                  bounds: bounds,
                  padding: EdgeInsets.fromLTRB(
                    46,
                    150,
                    46,
                    MediaQuery.sizeOf(context).height * 0.30,
                  ),
                  maxZoom: 16,
                ),
          interactionOptions: const InteractionOptions(
            flags: InteractiveFlag.all & ~InteractiveFlag.rotate,
          ),
        ),
        children: [
          osmTileLayer(onError: boundary.reportTileError),
          if (points.length > 1)
            PolylineLayer(
              polylines: [
                Polyline(points: points, strokeWidth: 5, color: _accent),
              ],
            ),
          MarkerLayer(
            markers: [
              if (captain != null)
                Marker(
                  point: captain,
                  width: 44,
                  height: 44,
                  child: _captainMarker(),
                ),
              Marker(
                point: pickup,
                width: 40,
                height: 40,
                child: _pickupMarker(),
              ),
              if (delivery != null)
                Marker(
                  point: delivery,
                  width: 120,
                  height: 92,
                  alignment: Alignment.topCenter,
                  child: _deliveryMarker(),
                ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _captainMarker() {
    return Container(
      decoration: BoxDecoration(
        color: const Color(0xFF2F7BFF),
        shape: BoxShape.circle,
        border: Border.all(color: Colors.white, width: 3),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.35),
            blurRadius: 10,
          ),
        ],
      ),
      child: const Icon(Icons.navigation, color: Colors.white, size: 22),
    );
  }

  Widget _pickupMarker() {
    return Container(
      decoration: BoxDecoration(
        color: _accent,
        shape: BoxShape.circle,
        border: Border.all(color: Colors.white, width: 3),
      ),
      child: const Icon(Icons.storefront, color: _bg, size: 18),
    );
  }

  Widget _deliveryMarker() {
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
          decoration: BoxDecoration(
            color: _panel,
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: Colors.white12),
          ),
          child: const Text(
            'وجهة العميل',
            style: TextStyle(
              color: _text,
              fontSize: 11,
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
        const Icon(Icons.location_on, color: _danger, size: 34),
      ],
    );
  }

  LatLng? _point(Object? latitude, Object? longitude) =>
      validLatLng(latitude, longitude);

  Widget _routeCard() {
    final distance = asDoubleOrNull(_order['distanceKm']);
    return _card(
      title: 'تفاصيل الشحنة',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _lineRow(
            Icons.trip_origin,
            _accent,
            'الاستلام',
            _order['pickupLabel'] as String? ?? '',
          ),
          const SizedBox(height: 10),
          _lineRow(
            Icons.place_outlined,
            _danger,
            'التسليم',
            _order['deliveryLabel'] as String? ?? '',
          ),
          const Divider(color: _line, height: 24),
          _infoRow('هاتف المستلم', _order['recipientPhone'] as String? ?? '-'),
          const SizedBox(height: 8),
          _infoRow(
            'مسافة الرحلة',
            distance == null ? '-' : '${distance.toStringAsFixed(1)} كم',
          ),
          const SizedBox(height: 8),
          _infoRow('نوع الشحنة', _categoryLabel(_order['category'] as String?)),
        ],
      ),
    );
  }

  Widget _summaryCard() {
    final price = asDouble(_order['price']);
    final commission = asDouble(_order['commission']);
    final completed = _status == 'COMPLETED';
    return _card(
      title: completed ? 'ملخص الرحلة والأرباح' : 'ملخص الأرباح المتوقعة',
      child: Column(
        children: [
          _infoRow('رسوم التوصيل', moneyLabel(price)),
          const SizedBox(height: 8),
          _infoRow('عمولة الشركة', '- ${moneyLabel(commission)}'),
          const Divider(color: _line, height: 22),
          Row(
            children: [
              const Expanded(
                child: Text(
                  'صافي ربحك',
                  style: TextStyle(fontWeight: FontWeight.w800, color: _text),
                ),
              ),
              Text(
                moneyLabel(price - commission),
                style: const TextStyle(
                  fontWeight: FontWeight.w900,
                  color: _accent,
                  fontSize: 17,
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Text(
            completed
                ? 'تم إكمال الطلب وتحويل الأرباح صافية إلى محفظتك.'
                : 'تُخصم العمولة من المحفظة عند القبول وتُرد عند الإلغاء، والربح الصافي يُضاف بعد تأكيد العميل.',
            style: const TextStyle(fontSize: 12, color: _muted),
          ),
        ],
      ),
    );
  }

  Widget _ratingCard() {
    final saved = _rating != null;
    final savedStars = saved
        ? (_rating!['stars'] ?? _rating!['score'])?.toString() ?? '—'
        : '';
    return _card(
      title: saved ? 'تقييمك لهذه الرحلة' : 'قيّم رحلتك',
      child: saved
          ? Row(
              children: [
                const Icon(Icons.star_rounded, color: _accent, size: 22),
                const SizedBox(width: 6),
                Text(
                  '$savedStars من 5',
                  style: const TextStyle(
                    color: _accent,
                    fontWeight: FontWeight.w800,
                    fontSize: 15,
                  ),
                ),
              ],
            )
          : RatingInput(
              stars: _ratingStars,
              onStarsChanged: (stars) => setState(() => _ratingStars = stars),
              commentController: _ratingComment,
              busy: _ratingBusy,
              onSubmit: _submitRating,
              foregroundColor: _text,
              mutedColor: _muted,
              accentColor: _accent,
              fieldFillColor: _panelSoft,
              buttonForegroundColor: _bg,
            ),
    );
  }

  Widget _timelineCard() {
    if (_events.isEmpty) return const SizedBox.shrink();
    final proofsByType = {
      for (final proof in _proofs)
        (proof as Map)['type'] as String? ?? '': proof,
    };
    return _card(
      title: 'سجل الرحلة',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (final event in _events.reversed) ...[
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Padding(
                  padding: EdgeInsets.only(top: 4),
                  child: Icon(Icons.circle, size: 8, color: _accent),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        _statusLabels[(event as Map)['toStatus'] as String? ??
                                ''] ??
                            (event['toStatus'] as String? ?? ''),
                        style: const TextStyle(
                          fontWeight: FontWeight.w700,
                          color: _text,
                        ),
                      ),
                      if (event['note'] != null)
                        Text(
                          event['note'] as String,
                          style: const TextStyle(fontSize: 12, color: _muted),
                        ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
          ],
          if (proofsByType.isNotEmpty) ...[
            const Divider(color: _line, height: 18),
            Text(
              'إثباتات الرحلة: ${proofsByType.values.map(_proofLabel).join('، ')}',
              style: const TextStyle(fontSize: 12.5, color: _muted),
            ),
          ],
        ],
      ),
    );
  }

  Widget _card({required String title, required Widget child}) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: _panel,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Colors.white12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: const TextStyle(
              fontWeight: FontWeight.w900,
              color: _text,
              fontSize: 15,
            ),
          ),
          const SizedBox(height: 12),
          child,
        ],
      ),
    );
  }

  Widget _lineRow(IconData icon, Color color, String label, String value) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, size: 17, color: color),
        const SizedBox(width: 8),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                label,
                style: const TextStyle(fontSize: 11.5, color: _muted),
              ),
              const SizedBox(height: 2),
              Text(value, style: const TextStyle(color: _text, fontSize: 13.5)),
            ],
          ),
        ),
      ],
    );
  }

  Widget _infoRow(String label, String value) {
    return Row(
      children: [
        Expanded(
          child: Text(
            label,
            style: const TextStyle(fontSize: 13, color: _muted),
          ),
        ),
        Text(
          value,
          style: const TextStyle(
            fontSize: 13,
            fontWeight: FontWeight.w700,
            color: _text,
          ),
        ),
      ],
    );
  }

  Widget _errorBox(String message) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: const Color(0xFF3A1620),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: _danger.withValues(alpha: 0.6)),
      ),
      child: Text(message, style: const TextStyle(color: Color(0xFFFFC7CF))),
    );
  }

  String _categoryLabel(String? category) {
    const labels = <String, String>{
      'PAPERS': 'أوراق',
      'MATERIALS': 'مواد',
      'GOODS': 'بضائع',
      'SPARE_PARTS': 'قطع غيار',
      'PACKAGE': 'طرد',
      'OTHER': 'أخرى',
      'MEDICINES': 'أدوية',
      'PURCHASES': 'مشتريات',
      'FOOD': 'طعام',
      'ELECTRONICS': 'إلكترونيات',
    };
    return labels[category] ?? category ?? '-';
  }

  String _proofLabel(Map proof) {
    final hasPhoto = proof['hasPhoto'] == true;
    if ((proof['type']?.toString() ?? '') == 'PICKUP') {
      return hasPhoto ? 'صورة الاستلام' : 'لم يُرفع صورة استلام';
    }
    return hasPhoto ? 'صورة التسليم' : 'لم يُرفع صورة تسليم';
  }
}
