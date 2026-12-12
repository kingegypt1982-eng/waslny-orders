import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:latlong2/latlong.dart';
import 'package:url_launcher/url_launcher.dart';

import '../core/api_client.dart';
import '../core/chat_config.dart';
import '../core/fcm_service.dart';
import '../core/json_utils.dart';
import '../core/map_diagnostics.dart';
import '../core/map_geo.dart';
import '../core/order_constants.dart';
import '../core/routing_service.dart';
import '../widgets/map_error_boundary.dart';
import '../widgets/rating_input.dart';

/// Dark premium RTL tracking screen for Waslny Orders.
///
/// Data source: `GET /orders/:id` (order + client + captain relations).
/// Refresh: polling every 15 seconds + manual refresh button.
/// There is no live socket in the project, and the API does not expose the
/// captain's live coordinates, so only pickup/delivery pins are drawn.
const _tBg = Color(0xFF03151D);
const _tCard = Color(0xFF092630);
const _tCardLight = Color(0xFF103640);
const _tGreen = Color(0xFF00D875);
const _tMuted = Color(0xFF9FB5BD);
const _tBorder = Color(0xFF24515B);
const _tDrop = Color(0xFFFF7955);
const _tDanger = Color(0xFFFF6B6B);

class TrackingScreen extends ConsumerStatefulWidget {
  const TrackingScreen({super.key, required this.orderId, this.now});
  final String orderId;

  /// Injectable wall clock (tests only); production uses [DateTime.now].
  final DateTime Function()? now;
  @override
  ConsumerState<TrackingScreen> createState() => _TrackingScreenState();
}

class _TrackingScreenState extends ConsumerState<TrackingScreen>
    with WidgetsBindingObserver {
  Map<String, dynamic>? _order;
  String? _error;
  Timer? _timer;
  Duration? _pollingInterval;
  String _lastOrderStatus = 'PENDING';
  bool _appActive = true;
  bool _canceling = false;
  bool _confirmingDelivery = false;
  final MapController _mapController = MapController();
  VoidCallback? _fcmListener;
  FcmService? _fcmService;

  /// Live trip route/ETA between the captain and the drop-off. Only a real
  /// provider route (`provider == 'ors'`, `approximate == false`) may show a
  /// number; the straight-line fallback is drawn dotted with no ETA.
  RoutePreview? _route;
  bool _routeLoading = false;
  bool _routeInFlight = false;
  String? _routeError;
  int _routeToken = 0;
  String? _locationError;

  /// Route recalculations are throttled: the captain must move at least
  /// [_routeMinMoveMeters] from the origin of the last calculation, and in any
  /// case the cached route is reused for at most [_routeMaxAge].
  static const double _routeMinMoveMeters = 150;
  static const Duration _routeMaxAge = Duration(seconds: 60);
  LatLng? _routeOrigin;
  DateTime? _routeCalculatedAt;

  /// Resolves the other party from the order and the signed-in role.
  Map<String, String> _chatCounterpart(Map<String, dynamic> order) {
    final role = ref.read(sessionProvider)?['role']?.toString();
    if (role == 'CAPTAIN') {
      final client = order['client'];
      final name = client is Map ? client['name']?.toString() ?? '' : '';
      return {
        'id': order['clientId']?.toString() ?? '',
        'role': 'CLIENT',
        'name': name.isEmpty ? 'العميل' : name,
      };
    }
    final captain = _trackCaptain(order);
    final name = captain?['name']?.toString() ?? '';
    return {
      'id': order['captainId']?.toString() ?? '',
      'role': 'CAPTAIN',
      'name': name.isEmpty ? 'المندوب' : name,
    };
  }

  void _openChat(Map<String, dynamic> order) {
    final counterpart = _chatCounterpart(order);
    context.push(
      '/chat/${widget.orderId}',
      extra: {
        'counterpartId': counterpart['id'],
        'counterpartRole': counterpart['role'],
        'counterpartName': counterpart['name'],
      },
    );
  }

  /// Latest captain heartbeat (from GET /orders/:id/location). The server is
  /// authoritative; a failed poll simply keeps the previous marker.
  Map<String, double>? _captainPoint;
  DateTime? _captainSeenAt;
  Map<String, dynamic>? _rating;
  bool _ratingBusy = false;
  bool _ratingHidden = false;
  bool _ratingPrompted = false;
  int _ratingStars = 5;
  final TextEditingController _ratingComment = TextEditingController();

  /// Pickup proof metadata for the owning client. For invoice-required
  /// categories this is the captain's purchase invoice thumbnail.
  Map<String, dynamic>? _pickupProof;
  bool _pickupProofLoading = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
    _setPollingInterval('PENDING');

    _fcmService = ref.read(fcmServiceProvider);
    final foregroundMessage = _fcmService!.foregroundMessage;
    _fcmListener = () {
      final message = foregroundMessage.value;
      final orderId = message?.data['orderId']?.toString();
      if (orderId == widget.orderId) _load();
    };
    foregroundMessage.addListener(_fcmListener!);
  }

  void _setPollingInterval(String status) {
    _lastOrderStatus = status;
    // Live trips refresh the captain heartbeat every 5 seconds; the searching
    // states already use the same cadence so a new captain appears promptly.
    final interval =
        const {
          'PENDING',
          'SEARCHING_CAPTAIN',
          'PICKED_UP',
          'ON_THE_WAY',
        }.contains(status)
        ? const Duration(seconds: 5)
        : const Duration(seconds: 15);
    if (_pollingInterval == interval && _timer?.isActive == true) return;
    _pollingInterval = interval;
    _timer?.cancel();
    // Polling must stop while the app is in the background.
    if (!_appActive) return;
    _timer = Timer.periodic(interval, (_) => _load());
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final active = state == AppLifecycleState.resumed;
    if (active == _appActive) return;
    _appActive = active;
    if (!active) {
      _timer?.cancel();
      return;
    }
    // Returning to the foreground: refresh immediately and restart polling.
    _load();
    _setPollingInterval(_lastOrderStatus);
  }

  Future<void> _load() async {
    try {
      final data = await ref
          .read(apiClientProvider)
          .getMap('/orders/${widget.orderId}');
      if (mounted) {
        setState(() {
          _order = data;
          _error = null;
        });
        _setPollingInterval(data['status']?.toString() ?? 'PENDING');
      }
      unawaited(_loadPickupProof(data));
      await _loadLocation();
      // The API accepts a rating from DELIVERED onward, so offer it as soon as
      // the captain marks delivery — not only after client confirmation.
      final status = data['status']?.toString();
      final role = ref.read(sessionProvider)?['role'];
      if (role == 'CLIENT' &&
          !_ratingHidden &&
          (status == 'DELIVERED' || status == 'COMPLETED')) {
        await _loadRating();
        _promptRatingOnce();
      }
    } catch (error) {
      if (mounted) setState(() => _error = ApiClient.errorMessage(error));
    }
  }

  /// Loads the owner-visible pickup proof once pickup happened. The server
  /// only exposes it for invoice-required categories, where the pickup photo
  /// is the captain's purchase invoice; a 404 simply means "not uploaded yet".
  Future<void> _loadPickupProof(Map<String, dynamic> order) async {
    if (_pickupProof != null || _pickupProofLoading) return;
    final role = ref.read(sessionProvider)?['role'];
    final category = order['category']?.toString();
    final status = order['status']?.toString() ?? '';
    const visibleStatuses = <String>{
      'PICKED_UP',
      'ON_THE_WAY',
      'DELIVERED',
      'COMPLETED',
    };
    if (role != 'CLIENT' ||
        !requiresInvoicePhoto(category) ||
        !visibleStatuses.contains(status)) {
      return;
    }
    _pickupProofLoading = true;
    try {
      final data = await ref
          .read(apiClientProvider)
          .getMap('/orders/${widget.orderId}/proof/pickup');
      if (mounted && data.isNotEmpty) setState(() => _pickupProof = data);
    } catch (_) {
      // Not uploaded yet (or a transient error); retry on the next poll.
    } finally {
      _pickupProofLoading = false;
    }
  }

  /// Polls the captain's last server-side position while a trip is active.
  ///
  /// A failed poll never erases the marker: the last known point (and its
  /// `seenAt` time) stays on screen with an Arabic retry message.
  Future<void> _loadLocation() async {
    const liveStatuses = <String>{
      'ACCEPTED',
      'ARRIVED_AT_PICKUP',
      'PICKED_UP',
      'ON_THE_WAY',
    };
    final status = _order?['status']?.toString() ?? '';
    if (!liveStatuses.contains(status)) {
      _clearLiveTracking();
      return;
    }
    final isOnTrip = status == 'PICKED_UP' || status == 'ON_THE_WAY';
    if (!isOnTrip) _clearRoute();
    if (!_appActive) return;
    try {
      final data = await ref
          .read(apiClientProvider)
          .getMap('/orders/${widget.orderId}/location');
      final point = validLatLng(data['latitude'], data['longitude']);
      final seen = data['seenAt'] == null
          ? null
          : DateTime.tryParse(data['seenAt'].toString());
      if (!mounted) return;
      final hasPoint = point != null;
      setState(() {
        if (hasPoint) {
          _captainPoint = {'lat': point.latitude, 'lon': point.longitude};
          _captainSeenAt = seen ?? _captainSeenAt;
        }
        _locationError = hasPoint
            ? null
            : _captainPoint == null
            ? 'بانتظار موقع المندوب… سنعرض موقعه بمجرد وصول أول تحديث.'
            : null;
      });
      if (hasPoint && isOnTrip) {
        await _maybeLoadRoute(point);
      }
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _locationError = _captainPoint == null
            ? 'تعذر تحديد موقع المندوب. تحقق من اتصالك ثم أعد المحاولة.'
            : 'تعذر تحديث موقع المندوب. نعرض آخر موقع معروف.';
      });
    }
  }

  void _clearLiveTracking() {
    if (!mounted) return;
    if (_captainPoint == null &&
        _captainSeenAt == null &&
        _route == null &&
        _routeError == null &&
        _locationError == null) {
      return;
    }
    setState(() {
      _captainPoint = null;
      _captainSeenAt = null;
      _route = null;
      _routeError = null;
      _locationError = null;
      _routeLoading = false;
    });
    _routeOrigin = null;
    _routeCalculatedAt = null;
    _routeInFlight = false;
    _routeToken++;
  }

  void _clearRoute() {
    if (!mounted) return;
    _routeOrigin = null;
    _routeCalculatedAt = null;
    _routeInFlight = false;
    _routeToken++;
    if (_route == null && _routeError == null && !_routeLoading) return;
    setState(() {
      _route = null;
      _routeError = null;
      _routeLoading = false;
    });
  }

  DateTime _now() => widget.now?.call() ?? DateTime.now();

  /// Reuses the cached route unless the captain moved far enough or the cache
  /// is older than [_routeMaxAge]. Overlapping requests are ignored.
  Future<void> _maybeLoadRoute(LatLng captain) async {
    if (_routeInFlight) return;
    final origin = _routeOrigin;
    final calculatedAt = _routeCalculatedAt;
    final stale =
        calculatedAt == null || _now().difference(calculatedAt) >= _routeMaxAge;
    final moved =
        origin == null ||
        const Distance().as(LengthUnit.Meter, origin, captain) >=
            _routeMinMoveMeters;
    if (_route != null && !stale && !moved) return;
    await _loadRoute(captain);
  }

  /// Fetches the current road route between the live captain marker and the
  /// drop-off. The straight-line fallback is stored for the dotted map line but
  /// is never used for an ETA.
  Future<void> _loadRoute(LatLng captain) async {
    final delivery = _tLatLng(
      _order?['deliveryLatitude'],
      _order?['deliveryLongitude'],
    );
    if (delivery == null) {
      if (!mounted) return;
      _routeOrigin = null;
      _routeCalculatedAt = null;
      setState(() {
        _route = null;
        _routeError = 'تعذر حساب المسار: بيانات وجهة التسليم غير متاحة.';
      });
      return;
    }
    final token = ++_routeToken;
    _routeInFlight = true;
    if (mounted) {
      setState(() {
        _routeLoading = true;
        _routeError = null;
      });
    }
    try {
      final preview = await ref
          .read(routingClientProvider)
          .preview(captain, delivery);
      if (!mounted || token != _routeToken) return;
      _routeOrigin = captain;
      _routeCalculatedAt = _now();
      setState(() {
        _route = preview;
        _routeLoading = false;
      });
    } catch (_) {
      if (!mounted || token != _routeToken) return;
      // Keep the last successful route on screen; only the next attempt is
      // delayed by the same distance/time gate.
      _routeOrigin = captain;
      _routeCalculatedAt = _now();
      setState(() {
        _routeLoading = false;
        _routeError = 'تعذر حساب المسار والوقت المتوقع. أعد المحاولة.';
      });
      unawaited(
        MapDiagnostics.record(
          category: MapDiagnosticCategory.route,
          message: 'tracking_route_failed',
        ),
      );
    } finally {
      if (token == _routeToken) _routeInFlight = false;
    }
  }

  void _retryLocation() {
    _loadLocation();
  }

  void _retryRoute() {
    if (_routeInFlight) return;
    final point = _captainPoint;
    if (point == null) {
      _loadLocation();
      return;
    }
    _loadRoute(LatLng(point['lat']!, point['lon']!));
  }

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
      // A rating is optional; never hide the order because it failed to load.
    }
  }

  /// Opens the dedicated optional rating screen once per tracking session,
  /// only when the trip is over and no rating was saved yet. Skipping it keeps
  /// the inline card available without prompting again.
  void _promptRatingOnce() {
    if (!mounted || _ratingPrompted || _rating != null) return;
    final router = GoRouter.maybeOf(context);
    if (router == null) return;
    _ratingPrompted = true;
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      if (!mounted) return;
      await router.push('/rate/${widget.orderId}');
      if (mounted) _load();
    });
  }

  Future<void> _submitRating() async {
    if (_ratingBusy || _rating != null) return;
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
      await _loadRating();
      if (mounted) _showTrackMessage(context, 'شكرًا لتقييمك الرحلة');
    } catch (error) {
      if (!mounted) return;
      if (ApiClient.isConflict(error)) {
        // Already rated from another device/session: hide the form quietly.
        setState(() => _ratingHidden = true);
      } else {
        _showTrackMessage(context, ApiClient.errorMessage(error));
      }
    } finally {
      if (mounted) setState(() => _ratingBusy = false);
    }
  }

  Future<void> _cancelOrder() async {
    if (_canceling) return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        backgroundColor: _tCard,
        title: const Text(
          'إلغاء الطلب؟',
          style: TextStyle(color: Colors.white, fontWeight: FontWeight.w800),
        ),
        content: const Text(
          'هل تريد إلغاء هذا الطلب؟',
          style: TextStyle(color: _tMuted),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: const Text('رجوع', style: TextStyle(color: _tMuted)),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: _tDanger),
            onPressed: () => Navigator.pop(dialogContext, true),
            child: const Text('نعم، ألغِ الطلب'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted || _canceling) return;

    setState(() => _canceling = true);
    try {
      await ref
          .read(apiClientProvider)
          .post('/orders/${widget.orderId}/cancel');
      await _load();
      if (mounted) _showTrackMessage(context, 'تم إلغاء الطلب');
    } catch (error) {
      if (mounted) {
        _showTrackMessage(context, ApiClient.errorMessage(error));
      }
    } finally {
      if (mounted) setState(() => _canceling = false);
    }
  }

  Future<void> _callCaptain(Map<String, dynamic> order) async {
    final captain = _trackCaptain(order);
    final phone = captain?['phone']?.toString().trim();
    if (phone == null || phone.isEmpty) {
      if (mounted) _showTrackMessage(context, 'رقم المندوب غير متاح حاليًا');
      return;
    }
    final uri = Uri(scheme: 'tel', path: phone);
    if (!await canLaunchUrl(uri)) {
      if (mounted) _showTrackMessage(context, 'تعذر فتح تطبيق الاتصال');
      return;
    }
    await launchUrl(uri);
  }

  Future<void> _confirmDelivery() async {
    if (_confirmingDelivery) return;
    setState(() => _confirmingDelivery = true);
    try {
      await ref
          .read(apiClientProvider)
          .post('/orders/${widget.orderId}/complete');
      await _load();
    } catch (error) {
      if (mounted) {
        _showTrackMessage(context, ApiClient.errorMessage(error));
      }
    } finally {
      if (mounted) setState(() => _confirmingDelivery = false);
    }
  }

  Future<void> _captainTransition(String status) async {
    try {
      await ref
          .read(apiClientProvider)
          .patch('/orders/${widget.orderId}/status', data: {'status': status});
      await _load();
    } catch (error) {
      if (mounted) {
        _showTrackMessage(context, ApiClient.errorMessage(error));
      }
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _timer?.cancel();
    final listener = _fcmListener;
    if (listener != null) {
      _fcmService?.foregroundMessage.removeListener(listener);
    }
    _ratingComment.dispose();
    _mapController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final order = _order;
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        backgroundColor: _tBg,
        body: SafeArea(
          child: Stack(
            children: [
              Column(
                children: [
                  _THeader(
                    title: 'تتبع الشحنة',
                    subtitle: order == null
                        ? '...'
                        : 'طلب ${order['reference'] ?? ''}',
                    onBack: () =>
                        context.canPop() ? context.pop() : context.go('/'),
                    onRefresh: _load,
                    onOpenChat: () {
                      if (order != null) _openChat(order);
                    },
                  ),
                  if (order == null)
                    Expanded(
                      child: _TLoadingState(error: _error, onRetry: _load),
                    )
                  else
                    Expanded(
                      child: LayoutBuilder(
                        builder: (context, constraints) => Column(
                          children: [
                            SizedBox(
                              height:
                                  constraints.maxHeight *
                                  (const {
                                        'PENDING',
                                        'SEARCHING_CAPTAIN',
                                      }.contains(order['status'])
                                      ? 0.52
                                      : order['status'] == 'ACCEPTED'
                                      ? 0.48
                                      : const {
                                          'PICKED_UP',
                                          'ON_THE_WAY',
                                        }.contains(order['status'])
                                      ? 0.45
                                      : 0.32),
                              child: _TMap(
                                order: order,
                                mapController: _mapController,
                                captainPoint: _captainPoint,
                                captainSeenAt: _captainSeenAt,
                                route: _route,
                              ),
                            ),
                            Expanded(
                              child: _TBody(
                                order: order,
                                canceling: _canceling,
                                onConfirmDelivery: _confirmDelivery,
                                onCaptainTransition: _captainTransition,
                                onOpenCaptainTrip: () => context.push(
                                  '/captain/trip/${order['id']}',
                                ),
                                rating: _rating,
                                ratingBusy: _ratingBusy,
                                ratingHidden: _ratingHidden,
                                ratingStars: _ratingStars,
                                ratingComment: _ratingComment,
                                onRatingStarsChanged: (stars) =>
                                    setState(() => _ratingStars = stars),
                                onSubmitRating: _submitRating,
                                onCallCaptain: () => _callCaptain(order),
                                onChatCaptain: () => _openChat(order),
                                route: _route,
                                routeLoading: _routeLoading,
                                routeError: _routeError,
                                locationError: _locationError,
                                captainSeenAt: _captainSeenAt,
                                hasCaptainPoint: _captainPoint != null,
                                onRetryLocation: _retryLocation,
                                onRetryRoute: _retryRoute,
                                pickupProof: _pickupProof,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  if (order != null && _canCancel(order))
                    _TCancelBar(canceling: _canceling, onCancel: _cancelOrder),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  bool _canCancel(Map<String, dynamic> order) {
    final role = ref.watch(sessionProvider)?['role'];
    if (role != 'CLIENT') return false;
    // Mirrors the server cancellation rules: unassigned searching orders,
    // plus assigned orders before pickup.
    return const [
      'PENDING',
      'SEARCHING_CAPTAIN',
      'ACCEPTED',
      'ARRIVED_AT_PICKUP',
    ].contains(order['status']);
  }
}

class _THeader extends StatelessWidget {
  const _THeader({
    required this.title,
    required this.subtitle,
    required this.onBack,
    required this.onRefresh,
    required this.onOpenChat,
  });
  final String title;
  final String subtitle;
  final VoidCallback onBack;
  final VoidCallback onRefresh;
  final VoidCallback onOpenChat;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(8, 10, 8, 10),
    child: Row(
      children: [
        IconButton(
          onPressed: onBack,
          icon: const Icon(Icons.arrow_back_rounded, color: Colors.white),
        ),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 20,
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: 2),
              Text(
                subtitle,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(color: _tMuted, fontSize: 12),
              ),
            ],
          ),
        ),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
          decoration: BoxDecoration(
            color: _tCard,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: _tBorder),
          ),
          child: const Text(
            'Waslny',
            style: TextStyle(
              color: _tGreen,
              fontWeight: FontWeight.w800,
              fontSize: 12,
            ),
          ),
        ),
        const SizedBox(width: 8),
        IconButton(
          onPressed: onRefresh,
          tooltip: 'تحديث',
          icon: const Icon(Icons.refresh_rounded, color: Colors.white),
        ),
        if (kChatEnabled)
          IconButton(
            onPressed: onOpenChat,
            tooltip: 'فتح الدردشة',
            icon: const Icon(Icons.chat, color: Colors.white),
          ),
      ],
    ),
  );
}

class _TLoadingState extends StatelessWidget {
  const _TLoadingState({required this.error, required this.onRetry});
  final String? error;
  final VoidCallback onRetry;
  @override
  Widget build(BuildContext context) {
    if (error == null) {
      return const Center(child: CircularProgressIndicator(color: _tGreen));
    }
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.cloud_off_outlined, color: _tMuted, size: 44),
            const SizedBox(height: 12),
            Text(
              error!,
              textAlign: TextAlign.center,
              style: const TextStyle(color: Colors.white, fontSize: 14),
            ),
            const SizedBox(height: 16),
            ElevatedButton.icon(
              onPressed: onRetry,
              style: ElevatedButton.styleFrom(
                backgroundColor: _tGreen,
                foregroundColor: _tBg,
              ),
              icon: const Icon(Icons.refresh_rounded, size: 18),
              label: const Text(
                'إعادة المحاولة',
                style: TextStyle(fontWeight: FontWeight.w800),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _TMap extends StatefulWidget {
  const _TMap({
    required this.order,
    required this.mapController,
    required this.captainPoint,
    required this.captainSeenAt,
    required this.route,
  });
  final Map<String, dynamic> order;
  final MapController mapController;
  final Map<String, double>? captainPoint;
  final DateTime? captainSeenAt;
  final RoutePreview? route;

  @override
  State<_TMap> createState() => _TMapState();
}

class _TMapState extends State<_TMap> {
  /// FlutterMap has attached its camera; `fitCamera` before this throws.
  bool _ready = false;

  @override
  Widget build(BuildContext context) {
    final order = widget.order;
    final pickup = _tLatLng(order['pickupLatitude'], order['pickupLongitude']);
    final delivery = _tLatLng(
      order['deliveryLatitude'],
      order['deliveryLongitude'],
    );
    if (pickup == null || delivery == null) {
      return Container(
        margin: const EdgeInsets.fromLTRB(16, 4, 16, 0),
        decoration: BoxDecoration(
          color: _tCard,
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: _tBorder),
        ),
        child: const Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.map_outlined, color: _tMuted, size: 40),
              SizedBox(height: 8),
              Text(
                'تعذر عرض الخريطة: بيانات الموقع ناقصة',
                style: TextStyle(color: _tMuted, fontSize: 13),
              ),
            ],
          ),
        ),
      );
    }
    final captain = validLatLng(
      widget.captainPoint?['lat'],
      widget.captainPoint?['lon'],
    );
    final routePoints = validMapPoints(
      widget.route?.points ?? const <LatLng>[],
    );
    final points = validMapPoints([pickup, delivery, captain, ...routePoints]);
    // A single point or two identical points give a zero-size box, which
    // FlutterMap cannot fit without producing an invalid zoom.
    final bounds = mapBoundsForPoints(points);
    final center = points.isNotEmpty ? points.first : pickup;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(20),
        child: Stack(
          children: [
            MapErrorBoundary(
              dark: true,
              onRetry: () => _ready = false,
              builder: (context, boundary) => FlutterMap(
                key: ValueKey('tracking-map-${boundary.epoch}'),
                mapController: widget.mapController,
                options: MapOptions(
                  initialCenter: center,
                  initialZoom: 13,
                  initialCameraFit: bounds == null
                      ? null
                      : CameraFit.bounds(
                          bounds: bounds,
                          padding: const EdgeInsets.all(32),
                          maxZoom: 15,
                        ),
                  onMapReady: () => _ready = true,
                ),
                children: [
                  osmTileLayer(onError: boundary.reportTileError),
                  if (routePoints.length > 1)
                    PolylineLayer(
                      polylines: [
                        Polyline(
                          points: routePoints,
                          color: _tGreen,
                          strokeWidth: 5,
                          // A straight-line fallback must never look like a road.
                          pattern: routePattern(
                            widget.route?.isFallback ?? true,
                          ),
                        ),
                      ],
                    ),
                  MarkerLayer(
                    markers: [
                      if (captain != null)
                        Marker(
                          key: const ValueKey('live-captain-marker'),
                          point: captain,
                          width: 40,
                          height: 40,
                          child: const Icon(
                            Icons.two_wheeler_rounded,
                            color: Color(0xFF4FA8FF),
                            size: 32,
                          ),
                        ),
                      Marker(
                        point: pickup,
                        width: 36,
                        height: 36,
                        child: const Icon(
                          Icons.circle,
                          color: _tGreen,
                          size: 22,
                        ),
                      ),
                      Marker(
                        point: delivery,
                        width: 40,
                        height: 40,
                        child: const Icon(
                          Icons.location_pin,
                          color: _tDrop,
                          size: 36,
                        ),
                      ),
                    ],
                  ),
                  const RichAttributionWidget(
                    attributions: [
                      TextSourceAttribution('OpenStreetMap contributors'),
                    ],
                  ),
                ],
              ),
            ),
            if (widget.captainSeenAt != null)
              Positioned(
                top: 10,
                right: 10,
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 4,
                  ),
                  decoration: BoxDecoration(
                    color: _tCardLight.withValues(alpha: 0.9),
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Text(
                    'آخر تحديث للموقع ${_tTime(widget.captainSeenAt!)}',
                    style: const TextStyle(color: Colors.white, fontSize: 10),
                  ),
                ),
              ),
            Positioned(
              left: 12,
              bottom: 12,
              child: FloatingActionButton.small(
                heroTag: 'recenter-tracking-map',
                backgroundColor: _tCardLight,
                foregroundColor: Colors.white,
                onPressed: () => safeMapFit(
                  widget.mapController,
                  points,
                  ready: _ready,
                  padding: const EdgeInsets.all(48),
                  maxZoom: 15,
                ),
                child: const Icon(Icons.my_location_rounded),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _TBody extends ConsumerWidget {
  const _TBody({
    required this.order,
    required this.canceling,
    required this.onConfirmDelivery,
    required this.onCaptainTransition,
    required this.onOpenCaptainTrip,
    required this.rating,
    required this.ratingBusy,
    required this.ratingHidden,
    required this.ratingStars,
    required this.ratingComment,
    required this.onRatingStarsChanged,
    required this.onSubmitRating,
    required this.onCallCaptain,
    required this.onChatCaptain,
    required this.route,
    required this.routeLoading,
    required this.routeError,
    required this.locationError,
    required this.captainSeenAt,
    required this.hasCaptainPoint,
    required this.onRetryLocation,
    required this.onRetryRoute,
    required this.pickupProof,
  });
  final Map<String, dynamic> order;
  final bool canceling;
  final VoidCallback onConfirmDelivery;
  final ValueChanged<String> onCaptainTransition;
  final VoidCallback onOpenCaptainTrip;
  final Map<String, dynamic>? rating;
  final bool ratingBusy;
  final bool ratingHidden;
  final int ratingStars;
  final TextEditingController ratingComment;
  final ValueChanged<int> onRatingStarsChanged;
  final VoidCallback onSubmitRating;
  final VoidCallback onCallCaptain;
  final VoidCallback onChatCaptain;
  final RoutePreview? route;
  final bool routeLoading;
  final String? routeError;
  final String? locationError;
  final DateTime? captainSeenAt;
  final bool hasCaptainPoint;
  final VoidCallback onRetryLocation;
  final VoidCallback onRetryRoute;
  final Map<String, dynamic>? pickupProof;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final status = order['status']?.toString() ?? 'PENDING';
    final role = ref.watch(sessionProvider)?['role'];
    final isClient = role == 'CLIENT';
    // Pickup and delivery confirmations go through the shared trip screen,
    // which owns the proof flow; only the pickup invoice photo is mandatory.
    final needsProof = status == 'ARRIVED_AT_PICKUP' || status == 'ON_THE_WAY';
    final captain = _trackCaptain(order);
    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
      children: [
        if (status == 'PENDING' || status == 'SEARCHING_CAPTAIN') ...[
          _TSearchCard(order: order),
          const SizedBox(height: 12),
          _TInfoCard(order: order, status: status),
        ] else if (status == 'ACCEPTED') ...[
          _TAcceptedCard(
            order: order,
            captain: captain,
            onCall: onCallCaptain,
            onChat: onChatCaptain,
          ),
          const SizedBox(height: 12),
          _TInfoCard(order: order, status: status),
        ] else ...[
          _TStatusCard(order: order, status: status),
          if (status == 'PICKED_UP' || status == 'ON_THE_WAY') ...[
            const SizedBox(height: 12),
            _TLiveTripCard(
              route: route,
              loading: routeLoading,
              routeError: routeError,
              locationError: locationError,
              captainSeenAt: captainSeenAt,
              hasCaptainPoint: hasCaptainPoint,
              onRetryLocation: onRetryLocation,
              onRetryRoute: onRetryRoute,
            ),
          ],
          const SizedBox(height: 12),
          _TInfoCard(order: order, status: status),
          if (isClient &&
              pickupProof != null &&
              requiresInvoicePhoto(order['category']?.toString())) ...[
            const SizedBox(height: 12),
            _TPickupInvoiceCard(
              orderId: order['id']?.toString() ?? '',
              proof: pickupProof!,
            ),
          ],
          if (captain != null) ...[
            const SizedBox(height: 12),
            _TCaptainCard(
              captain: captain,
              onCall: onCallCaptain,
              onChat: onChatCaptain,
            ),
          ],
        ],
        if (status == 'CANCELLED') ...[
          const SizedBox(height: 12),
          const _TCancelBanner(),
        ] else ...[
          const SizedBox(height: 12),
          _TTimelineCard(status: status),
        ],
        if (status == 'DELIVERED' && isClient) ...[
          const SizedBox(height: 14),
          SizedBox(
            height: 50,
            width: double.infinity,
            child: ElevatedButton.icon(
              key: const ValueKey('confirm-delivery-button'),
              onPressed: onConfirmDelivery,
              style: ElevatedButton.styleFrom(
                backgroundColor: _tGreen,
                foregroundColor: _tBg,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14),
                ),
              ),
              icon: const Icon(Icons.check_circle_outline_rounded),
              label: const Text(
                'تأكيد استلام الشحنة',
                style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
              ),
            ),
          ),
        ],
        if ((status == 'DELIVERED' || status == 'COMPLETED') &&
            isClient &&
            !ratingHidden) ...[
          const SizedBox(height: 12),
          _TRatingCard(
            rating: rating,
            busy: ratingBusy,
            stars: ratingStars,
            commentController: ratingComment,
            onStarsChanged: onRatingStarsChanged,
            onSubmit: onSubmitRating,
          ),
        ],
        if (role == 'CAPTAIN' && _captainNext.containsKey(status)) ...[
          const SizedBox(height: 14),
          SizedBox(
            height: 50,
            width: double.infinity,
            child: ElevatedButton.icon(
              onPressed: needsProof
                  ? onOpenCaptainTrip
                  : () => onCaptainTransition(_captainNext[status]!.$1),
              style: ElevatedButton.styleFrom(
                backgroundColor: _tGreen,
                foregroundColor: _tBg,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14),
                ),
              ),
              icon: const Icon(Icons.check_circle_outline_rounded),
              label: Text(
                needsProof
                    ? 'إتمام الخطوة في شاشة الرحلة'
                    : _captainNext[status]!.$2,
                style: const TextStyle(
                  fontWeight: FontWeight.w800,
                  fontSize: 15,
                ),
              ),
            ),
          ),
        ],
        if (canceling) const SizedBox(height: 12),
      ],
    );
  }
}

const _captainNext = {
  'ACCEPTED': ('ARRIVED_AT_PICKUP', 'وصلت لموقع الاستلام'),
  'ARRIVED_AT_PICKUP': ('PICKED_UP', 'تأكيد استلام الشحنة'),
  'PICKED_UP': ('ON_THE_WAY', 'بدء التوصيل'),
  'ON_THE_WAY': ('DELIVERED', 'تأكيد التسليم'),
};

class _TRatingCard extends StatelessWidget {
  const _TRatingCard({
    required this.rating,
    required this.busy,
    required this.stars,
    required this.commentController,
    required this.onStarsChanged,
    required this.onSubmit,
  });

  final Map<String, dynamic>? rating;
  final bool busy;
  final int stars;
  final TextEditingController commentController;
  final ValueChanged<int> onStarsChanged;
  final VoidCallback onSubmit;

  @override
  Widget build(BuildContext context) {
    final saved = rating != null;
    final savedStars = saved
        ? (rating!['stars'] ?? rating!['score'])?.toString() ?? '—'
        : '';
    return Container(
      padding: const EdgeInsets.all(15),
      decoration: BoxDecoration(
        color: _tCard,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: _tBorder),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            saved ? 'تقييمك لهذه الرحلة' : 'قيّم رحلتك',
            style: const TextStyle(
              color: Colors.white,
              fontSize: 15,
              fontWeight: FontWeight.w800,
            ),
          ),
          const SizedBox(height: 8),
          if (saved) ...[
            Row(
              children: [
                const Icon(Icons.star_rounded, color: _tGreen, size: 22),
                const SizedBox(width: 6),
                Text(
                  '$savedStars من 5',
                  style: const TextStyle(
                    color: _tGreen,
                    fontWeight: FontWeight.w800,
                    fontSize: 15,
                  ),
                ),
              ],
            ),
            if (rating!['comment'] != null &&
                '${rating!['comment']}'.isNotEmpty) ...[
              const SizedBox(height: 6),
              Text(
                '${rating!['comment']}',
                style: const TextStyle(color: _tMuted, fontSize: 12),
              ),
            ],
          ] else
            RatingInput(
              stars: stars,
              onStarsChanged: onStarsChanged,
              commentController: commentController,
              busy: busy,
              onSubmit: onSubmit,
              foregroundColor: Colors.white,
              mutedColor: _tMuted,
              accentColor: _tGreen,
              fieldFillColor: _tCardLight,
              buttonForegroundColor: _tBg,
            ),
        ],
      ),
    );
  }
}

class _TStatusCard extends StatelessWidget {
  const _TStatusCard({required this.order, required this.status});
  final Map<String, dynamic> order;
  final String status;
  @override
  Widget build(BuildContext context) {
    final searching = status == 'PENDING' || status == 'SEARCHING_CAPTAIN';
    final cancelled = status == 'CANCELLED';
    final color = cancelled ? _tDanger : _tGreen;
    return Container(
      padding: const EdgeInsets.all(15),
      decoration: BoxDecoration(
        color: _tCard,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: _tBorder),
      ),
      child: Row(
        children: [
          Container(
            width: 52,
            height: 52,
            decoration: BoxDecoration(
              color: color.withValues(alpha: 0.13),
              borderRadius: BorderRadius.circular(16),
            ),
            child: searching
                ? const Padding(
                    padding: EdgeInsets.all(14),
                    child: CircularProgressIndicator(
                      strokeWidth: 2.5,
                      color: _tGreen,
                    ),
                  )
                : Icon(_tStatusIcon(status), color: color, size: 30),
          ),
          const SizedBox(width: 13),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  trackStatusAr(status),
                  style: TextStyle(
                    color: cancelled ? _tDanger : Colors.white,
                    fontSize: 17,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  _tStatusDesc(status),
                  style: const TextStyle(color: _tMuted, fontSize: 12),
                ),
              ],
            ),
          ),
          const SizedBox(width: 10),
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              const Text(
                'رسوم التوصيل',
                style: TextStyle(color: _tMuted, fontSize: 11),
              ),
              const SizedBox(height: 4),
              Text(
                _tEgp(order['price']),
                style: const TextStyle(
                  color: _tGreen,
                  fontSize: 16,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// Live trip panel: real ETA (only from a provider route), last known captain
/// update and Arabic retry states for the location/route requests.
class _TLiveTripCard extends StatelessWidget {
  const _TLiveTripCard({
    required this.route,
    required this.loading,
    required this.routeError,
    required this.locationError,
    required this.captainSeenAt,
    required this.hasCaptainPoint,
    required this.onRetryLocation,
    required this.onRetryRoute,
  });

  final RoutePreview? route;
  final bool loading;
  final String? routeError;
  final String? locationError;
  final DateTime? captainSeenAt;
  final bool hasCaptainPoint;
  final VoidCallback onRetryLocation;
  final VoidCallback onRetryRoute;

  @override
  Widget build(BuildContext context) {
    final preview = route;
    final hasRealEta =
        preview != null &&
        !preview.isFallback &&
        preview.durationSeconds > 0 &&
        preview.points.length > 1;
    final minutes = hasRealEta ? (preview.durationSeconds / 60).ceil() : 0;
    final km = hasRealEta ? preview.distanceMeters / 1000 : 0.0;
    return Container(
      key: const ValueKey('live-trip-card'),
      padding: const EdgeInsets.all(15),
      decoration: BoxDecoration(
        color: _tCard,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: _tBorder),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.navigation_rounded, color: _tGreen, size: 22),
              const SizedBox(width: 8),
              const Expanded(
                child: Text(
                  'تتبع مباشر',
                  style: TextStyle(
                    color: Colors.white,
                    fontSize: 15,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              if (loading)
                const SizedBox(
                  width: 16,
                  height: 16,
                  child: CircularProgressIndicator(
                    strokeWidth: 2,
                    color: _tGreen,
                  ),
                ),
            ],
          ),
          const SizedBox(height: 8),
          if (hasRealEta)
            Text(
              'الوقت المتوقع للوصول: $minutes دقيقة • '
              '${km.toStringAsFixed(1)} كم',
              key: const ValueKey('live-eta'),
              style: const TextStyle(
                color: _tGreen,
                fontSize: 14,
                fontWeight: FontWeight.w800,
              ),
            )
          else
            Text(
              loading
                  ? 'جارٍ حساب المسار والوقت المتوقع…'
                  : 'الوقت المتوقع غير متاح حاليًا',
              key: const ValueKey('live-eta-unavailable'),
              style: const TextStyle(color: _tMuted, fontSize: 12),
            ),
          if (captainSeenAt != null) ...[
            const SizedBox(height: 6),
            Text(
              'آخر تحديث لموقع المندوب: ${_tTime(captainSeenAt!)}',
              key: const ValueKey('live-location-updated-at'),
              style: const TextStyle(color: _tMuted, fontSize: 11),
            ),
          ],
          if (!hasCaptainPoint && locationError == null) ...[
            const SizedBox(height: 6),
            const Text(
              'بانتظار موقع المندوب…',
              style: TextStyle(color: _tMuted, fontSize: 12),
            ),
          ],
          if (locationError != null) ...[
            const SizedBox(height: 8),
            Text(
              locationError!,
              key: const ValueKey('location-error'),
              style: const TextStyle(color: _tDanger, fontSize: 12),
            ),
            TextButton.icon(
              key: const ValueKey('retry-location-button'),
              onPressed: onRetryLocation,
              style: TextButton.styleFrom(foregroundColor: _tGreen),
              icon: const Icon(Icons.refresh_rounded, size: 18),
              label: const Text('إعادة محاولة الموقع'),
            ),
          ],
          if (routeError != null) ...[
            const SizedBox(height: 8),
            Text(
              routeError!,
              key: const ValueKey('route-error'),
              style: const TextStyle(color: _tDanger, fontSize: 12),
            ),
            TextButton.icon(
              key: const ValueKey('retry-route-button'),
              onPressed: onRetryRoute,
              style: TextButton.styleFrom(foregroundColor: _tGreen),
              icon: const Icon(Icons.alt_route_rounded, size: 18),
              label: const Text('إعادة حساب المسار'),
            ),
          ],
        ],
      ),
    );
  }
}

class _TInfoCard extends StatelessWidget {
  const _TInfoCard({required this.order, required this.status});
  final Map<String, dynamic> order;
  final String status;
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 15, vertical: 6),
    decoration: BoxDecoration(
      color: _tCard,
      borderRadius: BorderRadius.circular(20),
      border: Border.all(color: _tBorder),
    ),
    child: Column(
      children: [
        _TInfoRow(label: 'رقم الطلب', value: '${order['reference'] ?? '—'}'),
        const Divider(color: _tBorder, height: 1),
        _TInfoRow(label: 'من', value: '${order['pickupLabel'] ?? '—'}'),
        const Divider(color: _tBorder, height: 1),
        _TInfoRow(label: 'إلى', value: '${order['deliveryLabel'] ?? '—'}'),
        const Divider(color: _tBorder, height: 1),
        _TInfoRow(label: 'وقت الإنشاء', value: _tDate(order['createdAt'])),
      ],
    ),
  );
}

class _TInfoRow extends StatelessWidget {
  const _TInfoRow({required this.label, required this.value});
  final String label;
  final String value;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 10),
    child: Row(
      children: [
        Text(label, style: const TextStyle(color: _tMuted, fontSize: 13)),
        const SizedBox(width: 12),
        Expanded(
          child: Text(
            value,
            textAlign: TextAlign.end,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              color: Colors.white,
              fontSize: 13,
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
      ],
    ),
  );
}

/// Owner-visible pickup proof for invoice-required categories: the captain's
/// purchase invoice. The thumbnail opens full-screen; the bearer token is
/// attached explicitly because `Image.network` bypasses the Dio interceptor.
class _TPickupInvoiceCard extends ConsumerWidget {
  const _TPickupInvoiceCard({required this.orderId, required this.proof});

  final String orderId;
  final Map<String, dynamic> proof;

  void _open(BuildContext context, String url, Map<String, String>? headers) {
    showDialog<void>(
      context: context,
      barrierColor: Colors.black,
      builder: (dialogContext) => Dialog.fullscreen(
        backgroundColor: _tBg,
        child: SafeArea(
          child: Column(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(12, 8, 12, 4),
                child: Row(
                  children: [
                    const Expanded(
                      child: Text(
                        'فاتورة المندوب',
                        style: TextStyle(
                          color: Colors.white,
                          fontSize: 17,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                    ),
                    IconButton(
                      key: const ValueKey('pickup-invoice-close'),
                      onPressed: () => Navigator.of(dialogContext).pop(),
                      icon: const Icon(
                        Icons.close_rounded,
                        color: Colors.white,
                      ),
                    ),
                  ],
                ),
              ),
              Expanded(
                child: InteractiveViewer(
                  child: Center(
                    child: Image.network(
                      url,
                      key: const ValueKey('pickup-invoice-fullscreen-image'),
                      headers: headers,
                      fit: BoxFit.contain,
                      loadingBuilder: (context, child, progress) =>
                          progress == null
                          ? child
                          : const Center(
                              child: CircularProgressIndicator(color: _tGreen),
                            ),
                      errorBuilder: (_, _, _) => const Padding(
                        padding: EdgeInsets.all(24),
                        child: Text(
                          'غير متاح',
                          style: TextStyle(color: _tMuted),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final token = ref.watch(preferencesProvider).getString('access_token');
    final headers = token == null || token.isEmpty
        ? null
        : {'Authorization': 'Bearer $token'};
    final url = ApiClient.mediaUrl('/orders/$orderId/proof/pickup/photo');
    final hasPhoto = proof['hasPhoto'] == true;
    return Container(
      key: const ValueKey('pickup-invoice-card'),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: _tCard,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: _tBorder),
      ),
      child: Row(
        children: [
          Container(
            width: 44,
            height: 44,
            decoration: BoxDecoration(
              color: _tCardLight,
              borderRadius: BorderRadius.circular(13),
            ),
            child: const Icon(
              Icons.receipt_long_rounded,
              color: _tGreen,
              size: 24,
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'فاتورة المندوب',
                  style: TextStyle(
                    color: Colors.white,
                    fontSize: 14.5,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                const SizedBox(height: 3),
                Text(
                  hasPhoto ? 'اضغط لعرض صورة الفاتورة' : 'لم تُرفق صورة للفاتورة',
                  style: const TextStyle(color: _tMuted, fontSize: 12),
                ),
              ],
            ),
          ),
          if (hasPhoto) ...[
            const SizedBox(width: 10),
            GestureDetector(
              key: const ValueKey('pickup-invoice-thumbnail'),
              onTap: () => _open(context, url, headers),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(11),
                child: Image.network(
                  url,
                  headers: headers,
                  width: 58,
                  height: 58,
                  fit: BoxFit.cover,
                  errorBuilder: (_, _, _) => Container(
                    width: 58,
                    height: 58,
                    color: _tCardLight,
                    alignment: Alignment.center,
                    child: const Text(
                      'غير متاح',
                      textAlign: TextAlign.center,
                      style: TextStyle(color: _tMuted, fontSize: 10),
                    ),
                  ),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _TSearchCard extends StatelessWidget {
  const _TSearchCard({required this.order});
  final Map<String, dynamic> order;

  @override
  Widget build(BuildContext context) {
    return Container(
      key: const ValueKey('captain-search-card'),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: _tCard,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: _tBorder),
      ),
      child: Row(
        children: [
          SizedBox(
            width: 54,
            height: 54,
            child: TweenAnimationBuilder<double>(
              tween: Tween(begin: 0.88, end: 1),
              duration: const Duration(milliseconds: 850),
              curve: Curves.easeInOut,
              onEnd: () {},
              builder: (context, scale, child) => Transform.scale(
                scale: scale,
                child: Container(
                  decoration: BoxDecoration(
                    color: _tGreen.withValues(alpha: 0.13),
                    shape: BoxShape.circle,
                  ),
                  child: const Padding(
                    padding: EdgeInsets.all(12),
                    child: CircularProgressIndicator(
                      key: ValueKey('captain-search-indicator'),
                      strokeWidth: 2.5,
                      color: _tGreen,
                    ),
                  ),
                ),
              ),
            ),
          ),
          const SizedBox(width: 13),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'جاري البحث عن مندوب قريب',
                  style: TextStyle(
                    color: Colors.white,
                    fontSize: 16,
                    fontWeight: FontWeight.w900,
                  ),
                ),
                const SizedBox(height: 5),
                Text(
                  'رقم الطلب: ${order['reference'] ?? '—'}',
                  style: const TextStyle(color: _tMuted, fontSize: 12),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _TAcceptedCard extends StatelessWidget {
  const _TAcceptedCard({
    required this.order,
    required this.captain,
    required this.onCall,
    required this.onChat,
  });

  final Map<String, dynamic> order;
  final Map<String, dynamic>? captain;
  final VoidCallback onCall;
  final VoidCallback onChat;

  @override
  Widget build(BuildContext context) {
    final name = captain?['name']?.toString().trim();
    final phone = captain?['phone']?.toString().trim();
    final displayName = name == null || name.isEmpty ? 'المندوب' : name;
    final rating = captain?['rating'];
    final vehicleParts = <String>[
      if (captain?['vehicleType']?.toString().trim().isNotEmpty == true)
        captain!['vehicleType'].toString().trim(),
      if (captain?['vehicleMake']?.toString().trim().isNotEmpty == true)
        captain!['vehicleMake'].toString().trim(),
      if (captain?['vehicleModel']?.toString().trim().isNotEmpty == true)
        captain!['vehicleModel'].toString().trim(),
    ];
    final photoUrl =
        captain?['profilePhotoUrl']?.toString().trim() ??
        captain?['avatarUrl']?.toString().trim();

    return Container(
      key: const ValueKey('captain-accepted-card'),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: _tCard,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: _tGreen.withValues(alpha: 0.55)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Row(
            children: [
              Icon(Icons.check_circle_rounded, color: _tGreen, size: 22),
              SizedBox(width: 8),
              Text(
                'تم قبول طلبك',
                style: TextStyle(
                  color: Colors.white,
                  fontSize: 17,
                  fontWeight: FontWeight.w900,
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              _TCaptainAvatar(name: displayName, photoUrl: photoUrl, size: 52),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      displayName,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 15,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    if (rating != null) ...[
                      const SizedBox(height: 4),
                      Row(
                        children: [
                          const Icon(
                            Icons.star_rounded,
                            color: _tGreen,
                            size: 17,
                          ),
                          const SizedBox(width: 4),
                          Text(
                            '$rating',
                            style: const TextStyle(
                              color: _tMuted,
                              fontSize: 12,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ],
                      ),
                    ],
                    if (vehicleParts.isNotEmpty) ...[
                      const SizedBox(height: 4),
                      Text(
                        vehicleParts.join(' • '),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(color: _tMuted, fontSize: 12),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Text(
            'رقم الطلب: ${order['reference'] ?? '—'}',
            style: const TextStyle(color: _tMuted, fontSize: 12),
          ),
          if ((phone != null && phone.isNotEmpty) || kChatEnabled) ...[
            const SizedBox(height: 12),
            Row(
              children: [
                if (phone != null && phone.isNotEmpty)
                  Expanded(
                    child: ElevatedButton.icon(
                      key: const ValueKey('call-captain-button'),
                      onPressed: onCall,
                      style: ElevatedButton.styleFrom(
                        backgroundColor: _tGreen,
                        foregroundColor: _tBg,
                        minimumSize: const Size.fromHeight(48),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(14),
                        ),
                      ),
                      icon: const Icon(Icons.call_rounded),
                      label: const Text('اتصال'),
                    ),
                  ),
                if ((phone != null && phone.isNotEmpty) && kChatEnabled)
                  const SizedBox(width: 10),
                if (kChatEnabled)
                  Expanded(
                    child: OutlinedButton.icon(
                      key: const ValueKey('chat-captain-button'),
                      onPressed: onChat,
                      style: OutlinedButton.styleFrom(
                        foregroundColor: Colors.white,
                        side: const BorderSide(color: _tBorder),
                        minimumSize: const Size.fromHeight(48),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(14),
                        ),
                      ),
                      icon: const Icon(Icons.chat_outlined),
                      label: const Text('محادثة'),
                    ),
                  ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

/// Captain avatar served by the authenticated `/orders/:id/captain/photo`
/// endpoint. `Image.network` does not inherit the Dio interceptor, so the
/// bearer token is attached explicitly; a failed/absent photo falls back to
/// the captain's initial.
class _TCaptainAvatar extends ConsumerWidget {
  const _TCaptainAvatar({
    required this.name,
    required this.photoUrl,
    this.size = 52,
  });

  final String name;
  final String? photoUrl;
  final double size;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final displayName = name.trim().isEmpty ? '؟' : name.trim();
    final raw = photoUrl?.trim() ?? '';
    final url = raw.isEmpty ? null : ApiClient.mediaUrl(raw);
    final token = ref.watch(preferencesProvider).getString('access_token');
    final headers = token == null || token.isEmpty
        ? null
        : {'Authorization': 'Bearer $token'};
    return Container(
      width: size,
      height: size,
      decoration: const BoxDecoration(
        color: _tCardLight,
        shape: BoxShape.circle,
      ),
      clipBehavior: Clip.antiAlias,
      child: url == null
          ? _initial(displayName)
          : Image.network(
              url,
              key: const ValueKey('captain-photo-image'),
              headers: headers,
              fit: BoxFit.cover,
              errorBuilder: (_, _, _) => _initial(displayName),
            ),
    );
  }

  Widget _initial(String displayName) => Center(
    child: Text(
      displayName.characters.first,
      style: const TextStyle(
        color: _tGreen,
        fontSize: 20,
        fontWeight: FontWeight.w900,
      ),
    ),
  );
}

class _TCaptainCard extends StatelessWidget {
  const _TCaptainCard({
    required this.captain,
    required this.onCall,
    required this.onChat,
  });
  final Map<String, dynamic> captain;
  final VoidCallback onCall;
  final VoidCallback onChat;
  @override
  Widget build(BuildContext context) {
    final name = captain['name']?.toString() ?? '—';
    final phone = captain['phone']?.toString();
    final photoUrl =
        captain['profilePhotoUrl']?.toString().trim() ??
        captain['avatarUrl']?.toString().trim();
    final hasPhone = phone != null && phone.isNotEmpty;
    return Container(
      key: const ValueKey('trip-captain-card'),
      padding: const EdgeInsets.all(15),
      decoration: BoxDecoration(
        color: _tCard,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: _tBorder),
      ),
      child: Column(
        children: [
          Row(
            children: [
              _TCaptainAvatar(name: name, photoUrl: photoUrl, size: 48),
              const SizedBox(width: 13),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'المندوب',
                      style: TextStyle(color: _tMuted, fontSize: 11),
                    ),
                    const SizedBox(height: 3),
                    Text(
                      name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 15,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    if (hasPhone) ...[
                      const SizedBox(height: 3),
                      Text(
                        phone,
                        style: const TextStyle(color: _tMuted, fontSize: 12),
                      ),
                    ],
                  ],
                ),
              ),
              const Icon(Icons.two_wheeler_outlined, color: _tGreen, size: 28),
            ],
          ),
          if (hasPhone || kChatEnabled) ...[
            const SizedBox(height: 12),
            Row(
              children: [
                if (hasPhone)
                  Expanded(
                    child: ElevatedButton.icon(
                      key: const ValueKey('call-captain-button'),
                      onPressed: onCall,
                      style: ElevatedButton.styleFrom(
                        backgroundColor: _tGreen,
                        foregroundColor: _tBg,
                        minimumSize: const Size.fromHeight(44),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(12),
                        ),
                      ),
                      icon: const Icon(Icons.call_rounded),
                      label: const Text('اتصال'),
                    ),
                  ),
                if (hasPhone && kChatEnabled) const SizedBox(width: 10),
                if (kChatEnabled)
                  Expanded(
                    child: OutlinedButton.icon(
                      key: const ValueKey('chat-captain-button'),
                      onPressed: onChat,
                      style: OutlinedButton.styleFrom(
                        foregroundColor: Colors.white,
                        side: const BorderSide(color: _tBorder),
                        minimumSize: const Size.fromHeight(44),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(12),
                        ),
                      ),
                      icon: const Icon(Icons.chat_outlined),
                      label: const Text('محادثة'),
                    ),
                  ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

class _TCancelBanner extends StatelessWidget {
  const _TCancelBanner();
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(15),
    decoration: BoxDecoration(
      color: _tDanger.withValues(alpha: 0.1),
      borderRadius: BorderRadius.circular(20),
      border: Border.all(color: _tDanger.withValues(alpha: 0.5)),
    ),
    child: const Row(
      children: [
        Icon(Icons.cancel_outlined, color: _tDanger, size: 30),
        SizedBox(width: 12),
        Expanded(
          child: Text(
            'تم إلغاء هذا الطلب ولا يمكن متابعته',
            style: TextStyle(
              color: _tDanger,
              fontSize: 14,
              fontWeight: FontWeight.w800,
            ),
          ),
        ),
      ],
    ),
  );
}

class _TTimelineCard extends StatelessWidget {
  const _TTimelineCard({required this.status});
  final String status;
  @override
  Widget build(BuildContext context) {
    final index = _tStepIndex(status);
    return Container(
      padding: const EdgeInsets.fromLTRB(15, 15, 15, 5),
      decoration: BoxDecoration(
        color: _tCard,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: _tBorder),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text(
            'مراحل الطلب',
            style: TextStyle(
              color: Colors.white,
              fontSize: 16,
              fontWeight: FontWeight.w800,
            ),
          ),
          const SizedBox(height: 12),
          for (var i = 0; i < _tSteps.length; i++)
            _TStep(
              title: _tSteps[i].$1,
              subtitle: _tSteps[i].$2,
              done: i < index || (index == 0 && i == 0),
              current: i == index && index > 0,
              last: i == _tSteps.length - 1,
            ),
        ],
      ),
    );
  }
}

const _tSteps = [
  ('تم إنشاء الطلب', 'استلمنا طلبك بنجاح'),
  ('تم قبول المندوب', 'المندوب في الطريق لموقع الاستلام'),
  ('المندوب في موقع الاستلام', 'بانتظار استلام الشحنة'),
  ('تم استلام الشحنة', 'الشحنة مع المندوب الآن'),
  ('الشحنة في الطريق', 'التوصيل جارٍ إلى وجهتك'),
  ('تم التسليم', 'وصلت الشحنة لوجهتها'),
  ('اكتمل الطلب', 'شكرًا لاستخدام وصلني'),
];

class _TStep extends StatelessWidget {
  const _TStep({
    required this.title,
    required this.subtitle,
    required this.done,
    required this.current,
    required this.last,
  });
  final String title;
  final String subtitle;
  final bool done;
  final bool current;
  final bool last;
  @override
  Widget build(BuildContext context) {
    final color = done || current ? _tGreen : _tBorder;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Column(
          children: [
            Container(
              width: 26,
              height: 26,
              decoration: BoxDecoration(
                color: done
                    ? _tGreen
                    : current
                    ? _tGreen.withValues(alpha: 0.15)
                    : Colors.transparent,
                shape: BoxShape.circle,
                border: Border.all(color: color, width: 1.5),
              ),
              child: done
                  ? const Icon(Icons.check_rounded, color: _tBg, size: 16)
                  : current
                  ? Container(
                      margin: const EdgeInsets.all(7),
                      decoration: const BoxDecoration(
                        color: _tGreen,
                        shape: BoxShape.circle,
                      ),
                    )
                  : null,
            ),
            if (!last) Container(width: 1.5, height: 26, color: color),
          ],
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Padding(
            padding: EdgeInsets.only(bottom: last ? 10 : 4),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: TextStyle(
                    color: done || current ? Colors.white : _tMuted,
                    fontSize: 14,
                    fontWeight: done || current
                        ? FontWeight.w800
                        : FontWeight.w500,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  subtitle,
                  style: const TextStyle(color: _tMuted, fontSize: 11),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

class _TCancelBar extends StatelessWidget {
  const _TCancelBar({required this.canceling, required this.onCancel});
  final bool canceling;
  final VoidCallback onCancel;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
    child: SizedBox(
      key: const ValueKey('cancel-order-button'),
      width: double.infinity,
      height: 48,
      child: OutlinedButton.icon(
        onPressed: canceling ? null : onCancel,
        style: OutlinedButton.styleFrom(
          foregroundColor: _tDanger,
          side: const BorderSide(color: _tDanger),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
          ),
        ),
        icon: canceling
            ? const SizedBox(
                width: 16,
                height: 16,
                child: CircularProgressIndicator(strokeWidth: 2),
              )
            : const Icon(Icons.close_rounded),
        label: Text(canceling ? 'جارٍ إلغاء الطلب…' : 'إلغاء الطلب'),
      ),
    ),
  );
}

int _tStepIndex(String status) => switch (status) {
  'ACCEPTED' => 1,
  'ARRIVED_AT_PICKUP' => 2,
  'PICKED_UP' => 3,
  'ON_THE_WAY' => 4,
  'DELIVERED' => 5,
  'COMPLETED' => 6,
  'CANCELLED' => -1,
  _ => 0,
};

String trackStatusAr(String status) => switch (status) {
  'PENDING' || 'SEARCHING_CAPTAIN' => 'جارٍ البحث عن مندوب',
  'ACCEPTED' => 'تم قبول الطلب',
  'ARRIVED_AT_PICKUP' => 'المندوب عند الاستلام',
  'PICKED_UP' => 'تم استلام الشحنة',
  'ON_THE_WAY' => 'المندوب في الطريق',
  'DELIVERED' => 'تم توصيل الشحنة',
  'COMPLETED' => 'اكتمل الطلب',
  'CANCELLED' => 'ملغي',
  _ => status,
};

String _tStatusDesc(String status) => switch (status) {
  'PENDING' || 'SEARCHING_CAPTAIN' => 'نبحث الآن عن أقرب مندوب متاح',
  'ACCEPTED' => 'المندوب في الطريق إلى موقع الاستلام',
  'ARRIVED_AT_PICKUP' => 'المندوب وصل وينتظر استلام الشحنة',
  'PICKED_UP' => 'الشحنة مع المندوب وفي الطريق إليك',
  'ON_THE_WAY' => 'المندوب في الطريق إليك الآن',
  'DELIVERED' => 'تم تسليم الشحنة، بانتظار تأكيدك',
  'COMPLETED' => 'اكتمل الطلب وتم إغلاقه بنجاح',
  'CANCELLED' => 'تم إلغاء هذا الطلب',
  _ => '',
};

IconData _tStatusIcon(String status) => switch (status) {
  'ACCEPTED' => Icons.person_pin_circle_outlined,
  'ARRIVED_AT_PICKUP' => Icons.location_on_outlined,
  'PICKED_UP' => Icons.inventory_2_outlined,
  'ON_THE_WAY' => Icons.local_shipping_outlined,
  'DELIVERED' || 'COMPLETED' => Icons.check_circle_outline_rounded,
  'CANCELLED' => Icons.cancel_outlined,
  _ => Icons.search_outlined,
};

/// Returns the assigned captain map, or null when no captain is assigned yet.
Map<String, dynamic>? _trackCaptain(Map<String, dynamic> order) {
  if (order['captainId'] == null) return null;
  final captain = order['captain'];
  if (captain is! Map<String, dynamic>) return null;
  if ('${captain['name'] ?? ''}'.isEmpty) return null;
  return captain;
}

LatLng? _tLatLng(Object? lat, Object? lon) => validLatLng(lat, lon);

double _tNum(Object? value) => asDouble(value);

String _tEgp(Object? value) => '${_tNum(value).toStringAsFixed(2)} ج.م';

String _tDate(Object? value) {
  final dt = DateTime.tryParse('${value ?? ''}');
  if (dt == null) return '—';
  final local = dt.toLocal();
  String p(int n) => n.toString().padLeft(2, '0');
  return '${local.year}-${p(local.month)}-${p(local.day)} ${p(local.hour)}:${p(local.minute)}';
}

String _tTime(DateTime value) {
  final local = value.toLocal();
  String p(int n) => n.toString().padLeft(2, '0');
  return '${p(local.hour)}:${p(local.minute)}';
}

void _showTrackMessage(BuildContext context, String text) =>
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
