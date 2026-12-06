import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:latlong2/latlong.dart';

import '../core/location_service.dart';
import '../core/map_geo.dart';
import '../core/routing_service.dart';
import '../core/texts.dart';
import '../widgets/map_error_boundary.dart';
import 'notifications_screen.dart';

class WaslnyHomeScreen extends ConsumerStatefulWidget {
  const WaslnyHomeScreen({
    super.key,
    required this.onNavigate,
    required this.loadOrders,
  });

  final ValueChanged<int> onNavigate;
  final Future<List<dynamic>> Function() loadOrders;

  @override
  ConsumerState<WaslnyHomeScreen> createState() => _WaslnyHomeScreenState();
}

class _WaslnyHomeScreenState extends ConsumerState<WaslnyHomeScreen> {
  static const Color bg = Color(0xFF03151D);
  static const Color card = Color(0xFF092630);
  static const Color cardLight = Color(0xFF103640);
  static const Color green = Color(0xFF00D875);
  static const Color muted = Color(0xFF9FB5BD);
  static const Color border = Color(0xFF24515B);

  int selectedTab = 0;
  bool _loadingOrders = false;
  bool _locating = true;
  String? _locationError;
  LatLng? _clientLocation;
  LatLng? _pickupLocation;
  LatLng? _deliveryLocation;
  String _pickupLabel = 'حدد موقع الاستلام';
  String _deliveryLabel = 'حدد موقع التسليم';
  final MapController _mapController = MapController();

  /// True only after FlutterMap has attached to [_mapController]; calling
  /// `move` before that throws and used to reach the zone handler.
  bool _mapReady = false;

  final List<Map<String, dynamic>> parcelTypes = [
    {
      'title': 'مشتريات',
      'titleEn': 'Purchases',
      'category': 'PURCHASES',
      'icon': Icons.shopping_bag_rounded,
      'color': Color(0xFF269BFF),
    },
    {
      'title': 'طعام ومشروبات',
      'titleEn': 'Food and drinks',
      'category': 'FOOD',
      'icon': Icons.lunch_dining_rounded,
      'color': Color(0xFFFFA72B),
    },
    {
      'title': 'طرود وطلبات',
      'titleEn': 'Packages and orders',
      'category': 'PACKAGE',
      'icon': Icons.inventory_2_rounded,
      'color': Color(0xFFFFB45A),
    },
    {
      'title': 'مستندات وأوراق',
      'titleEn': 'Documents and papers',
      'category': 'PAPERS',
      'icon': Icons.description_rounded,
      'color': Color(0xFF8ECFFF),
    },
    {
      'title': 'أدوية',
      'titleEn': 'Medicines',
      'category': 'MEDICINES',
      'icon': Icons.medical_services_rounded,
      'color': Color(0xFF55E2BC),
    },
    {
      'title': 'إلكترونيات',
      'titleEn': 'Electronics',
      'category': 'ELECTRONICS',
      'icon': Icons.devices_rounded,
      'color': Color(0xFF7FA8FF),
    },
    {
      'title': 'هدايا',
      'titleEn': 'Gifts',
      'category': 'GOODS',
      'icon': Icons.card_giftcard_rounded,
      'color': Color(0xFFFF697C),
    },
  ];

  @override
  void initState() {
    super.initState();
    unawaited(_loadCurrentLocation());
  }

  @override
  void dispose() {
    _mapController.dispose();
    super.dispose();
  }

  Future<void> _loadCurrentLocation() async {
    final result = await ref.read(locationServiceProvider).current();
    if (!mounted) return;
    setState(() {
      _locating = false;
      if (result.ok && isValidPoint(result.point)) {
        _clientLocation = result.point;
        _pickupLocation ??= result.point;
        _pickupLabel = 'موقع الاستلام الحالي';
        _locationError = null;
      } else {
        _locationError = LocationService.message(
          result.failure ?? LocationFailure.unknown,
        );
      }
    });
    final point = result.point;
    if (isValidPoint(point)) {
      safeMapMove(_mapController, point!, ready: _mapReady, zoom: 14);
    }
  }

  Future<void> _pickLocation(bool pickup) async {
    final result = await context.push<Map<String, dynamic>>(
      '/map-picker?title=${Uri.encodeComponent(pickup ? 'اختيار موقع الاستلام' : 'اختيار موقع التسليم')}',
    );
    if (result == null || !mounted) return;

    // A malformed picker result used to become a fake (0, 0) point.
    final point = validLatLng(result['lat'], result['lon']);
    if (point == null) return;
    String label =
        '${point.latitude.toStringAsFixed(4)}، ${point.longitude.toStringAsFixed(4)}';
    try {
      final readable = await ref.read(routingClientProvider).reverse(point);
      if (readable != null && readable.trim().isNotEmpty) label = readable;
    } catch (_) {}
    if (!mounted) return;

    setState(() {
      if (pickup) {
        _pickupLocation = point;
        _pickupLabel = label;
      } else {
        _deliveryLocation = point;
        _deliveryLabel = label;
      }
    });
    safeMapMove(_mapController, point, ready: _mapReady, zoom: 14);
  }

  void showMessage(String message) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        backgroundColor: cardLight,
        behavior: SnackBarBehavior.floating,
      ),
    );
  }

  void startOrder({String? category}) {
    final extra = <String, dynamic>{};
    if (category != null) extra['category'] = category;
    if (_pickupLocation != null) extra['pickup'] = _pickupLocation;
    if (_pickupLabel != 'حدد موقع الاستلام') {
      extra['pickupLabel'] = _pickupLabel;
    }
    if (_deliveryLocation != null) extra['delivery'] = _deliveryLocation;
    if (_deliveryLabel != 'حدد موقع التسليم') {
      extra['deliveryLabel'] = _deliveryLabel;
    }
    context.push(
      '/new-order${category == null ? '' : '?category=${Uri.encodeComponent(category)}'}',
      extra: extra,
    );
  }

  Future<void> _openActiveOrder() async {
    if (_loadingOrders) return;
    setState(() => _loadingOrders = true);
    try {
      final orders = await widget.loadOrders();
      const terminalStatuses = {'DELIVERED', 'COMPLETED', 'CANCELLED'};
      final activeOrders = orders.where((item) {
        if (item is! Map) return false;
        return !terminalStatuses.contains(item['status']?.toString());
      }).toList();
      if (!mounted) return;
      if (activeOrders.length == 1) {
        final order = activeOrders.single as Map;
        final orderId = order['id']?.toString();
        if (orderId == null || orderId.isEmpty) {
          showMessage(
            tr(
              ar: 'تعذر تحميل الطلبات الآن',
              en: 'Could not load orders right now',
            ),
          );
        } else {
          context.push('/track/$orderId');
        }
      } else if (activeOrders.length > 1) {
        widget.onNavigate(1);
      } else {
        showMessage(
          tr(ar: 'لا توجد طلبات جارية الآن', en: 'There are no active orders'),
        );
      }
    } catch (_) {
      if (mounted) {
        showMessage(
          tr(
            ar: 'تعذر تحميل الطلبات الآن',
            en: 'Could not load orders right now',
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _loadingOrders = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Directionality(
      textDirection: deviceIsArabic() ? TextDirection.rtl : TextDirection.ltr,
      child: Scaffold(
        backgroundColor: bg,
        body: SafeArea(
          child: CustomScrollView(
            slivers: [
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(18, 12, 18, 24),
                sliver: SliverList(
                  delegate: SliverChildListDelegate([
                    buildHeader(),
                    buildRequestMap(),
                    const SizedBox(height: 16),
                    buildLocationFields(),
                    const SizedBox(height: 18),
                    const SizedBox(height: 23),
                    buildSectionTitle(
                      tr(ar: 'اختر نوع الطرد', en: 'Choose a delivery type'),
                    ),
                    const SizedBox(height: 13),
                    buildParcelGrid(),
                    const SizedBox(height: 20),
                    buildSafetyBanner(),
                  ]),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget buildHeader() {
    return Row(
      children: [
        Container(
          height: 49,
          width: 49,
          decoration: BoxDecoration(
            color: cardLight,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: border),
          ),
          child: const Icon(Icons.location_on_rounded, color: green, size: 32),
        ),
        const SizedBox(width: 11),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Waslny',
                style: TextStyle(
                  fontSize: 24,
                  fontWeight: FontWeight.w900,
                  height: 1,
                  color: Colors.white,
                ),
              ),
              SizedBox(height: 4),
              Text(
                tr(ar: 'طلبات', en: 'Orders'),
                style: TextStyle(
                  fontSize: 16,
                  color: green,
                  fontWeight: FontWeight.w600,
                  letterSpacing: 1.1,
                ),
              ),
            ],
          ),
        ),
        const NotificationBell(iconColor: Colors.white),
        Container(
          height: 43,
          width: 43,
          decoration: BoxDecoration(
            color: cardLight,
            shape: BoxShape.circle,
            border: Border.all(color: border),
          ),
          child: IconButton(
            padding: EdgeInsets.zero,
            onPressed: () => widget.onNavigate(2),
            icon: const Icon(Icons.person_outline_rounded, color: Colors.white),
          ),
        ),
      ],
    );
  }

  Widget buildRequestMap() {
    final center = _clientLocation ?? _pickupLocation ?? _deliveryLocation;
    return Container(
      height: 238,
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        color: card,
        borderRadius: BorderRadius.circular(22),
        border: Border.all(color: border),
      ),
      child: Stack(
        children: [
          if (center != null)
            MapErrorBoundary(
              dark: true,
              builder: (context, boundary) => FlutterMap(
                key: ValueKey('home-map-${boundary.epoch}'),
                mapController: _mapController,
                options: MapOptions(
                  initialCenter: center,
                  initialZoom: 14,
                  onMapReady: () => _mapReady = true,
                  onTap: (tapPosition, point) async {
                    await _pickLocation(_pickupLocation == null);
                  },
                ),
                children: [
                  osmTileLayer(onError: boundary.reportTileError),
                  MarkerLayer(
                    markers: [
                      if (_clientLocation != null)
                        Marker(
                          key: const ValueKey('client-location-marker'),
                          point: _clientLocation!,
                          width: 42,
                          height: 42,
                          child: const Icon(
                            Icons.my_location_rounded,
                            color: Color(0xFF4FA8FF),
                            size: 34,
                          ),
                        ),
                      if (_pickupLocation != null)
                        Marker(
                          point: _pickupLocation!,
                          width: 42,
                          height: 42,
                          child: const Icon(
                            Icons.trip_origin_rounded,
                            color: green,
                            size: 34,
                          ),
                        ),
                      if (_deliveryLocation != null)
                        Marker(
                          point: _deliveryLocation!,
                          width: 42,
                          height: 42,
                          child: const Icon(
                            Icons.location_pin,
                            color: Color(0xFFFF697C),
                            size: 40,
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
            )
          else
            Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (_locating)
                      const CircularProgressIndicator(color: green)
                    else
                      const Icon(
                        Icons.location_off_rounded,
                        color: muted,
                        size: 38,
                      ),
                    const SizedBox(height: 10),
                    Text(
                      _locating
                          ? 'جارٍ تحديد موقعك الحالي'
                          : (_locationError ?? 'تعذر تحديد موقعك'),
                      textAlign: TextAlign.center,
                      style: const TextStyle(color: Colors.white70),
                    ),
                    if (!_locating) ...[
                      const SizedBox(height: 8),
                      TextButton(
                        onPressed: _loadCurrentLocation,
                        child: const Text('إعادة المحاولة'),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          Positioned(
            right: 12,
            top: 12,
            child: Material(
              color: cardLight,
              shape: const CircleBorder(),
              child: IconButton(
                tooltip: 'موقعي الحالي',
                onPressed: _locating ? null : _loadCurrentLocation,
                color: Colors.white,
                icon: const Icon(Icons.my_location_rounded),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget buildLocationFields() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _HomeLocationButton(
          label: 'الاستلام',
          value: _pickupLabel,
          icon: Icons.trip_origin_rounded,
          iconColor: green,
          onTap: () => _pickLocation(true),
        ),
        const SizedBox(height: 10),
        _HomeLocationButton(
          label: 'التسليم',
          value: _deliveryLabel,
          icon: Icons.location_on_outlined,
          iconColor: const Color(0xFFFF697C),
          onTap: () => _pickLocation(false),
        ),
        const SizedBox(height: 12),
        SizedBox(
          height: 54,
          child: ElevatedButton.icon(
            onPressed: () => startOrder(),
            style: ElevatedButton.styleFrom(
              backgroundColor: green,
              foregroundColor: bg,
              elevation: 0,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(16),
              ),
            ),
            icon: const Icon(Icons.delivery_dining_rounded),
            label: const Text(
              'اطلب مندوب الآن',
              style: TextStyle(fontSize: 16, fontWeight: FontWeight.w900),
            ),
          ),
        ),
      ],
    );
  }

  Widget buildHeroBanner() {
    return Container(
      height: 260,
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(23),
        border: Border.all(color: border),
        gradient: const LinearGradient(
          begin: Alignment.topRight,
          end: Alignment.bottomLeft,
          colors: [Color(0xFF124A4B), Color(0xFF06252E), Color(0xFF03151D)],
        ),
      ),
      child: Stack(
        children: [
          Positioned(
            left: 10,
            right: 10,
            top: 5,
            bottom: 5,
            child: Image.asset(
              'assets/images/waslny_home_banner.png',
              fit: BoxFit.contain,
              alignment: Alignment.centerLeft,
              opacity: const AlwaysStoppedAnimation(0.75),
            ),
          ),
          Positioned(
            left: 14,
            top: 17,
            child: Icon(
              Icons.location_on_rounded,
              size: 45,
              color: green.withValues(alpha: 0.65),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(19, 23, 19, 19),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  tr(ar: 'كل احتياجاتك', en: 'Everything you need'),
                  style: TextStyle(
                    color: Colors.white,
                    fontSize: 25,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  tr(ar: 'في مكان واحد', en: 'in one place'),
                  style: TextStyle(
                    color: green,
                    fontSize: 29,
                    fontWeight: FontWeight.w900,
                  ),
                ),
                const SizedBox(height: 10),
                Text(
                  tr(
                    ar: 'اطلب مندوب الآن واستلم طلبك\nمن مكانك إلى وجهتك.',
                    en: 'Request a captain and get your order delivered\nfrom pickup to destination.',
                  ),
                  style: TextStyle(
                    color: Color(0xFFD0E0E0),
                    fontSize: 13,
                    height: 1.7,
                  ),
                ),
                const Spacer(),
                SizedBox(
                  height: 48,
                  child: ElevatedButton(
                    onPressed: () => startOrder(),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: green,
                      foregroundColor: bg,
                      elevation: 0,
                      padding: const EdgeInsets.symmetric(horizontal: 20),
                      shape: const StadiumBorder(),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(Icons.arrow_forward_rounded, size: 20),
                        SizedBox(width: 9),
                        Text(
                          tr(ar: 'اطلب مندوب', en: 'Request a captain'),
                          style: TextStyle(
                            fontWeight: FontWeight.w800,
                            fontSize: 15,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget buildSectionTitle(String title) {
    return Row(
      children: [
        Expanded(
          child: Text(
            title,
            style: const TextStyle(
              color: Colors.white,
              fontSize: 21,
              fontWeight: FontWeight.w800,
            ),
          ),
        ),
        const Icon(Icons.widgets_outlined, color: green, size: 22),
      ],
    );
  }

  Widget buildParcelGrid() {
    return LayoutBuilder(
      builder: (context, constraints) {
        final columns = constraints.maxWidth < 390
            ? 2
            : constraints.maxWidth < 650
            ? 3
            : 4;
        final itemWidth = (constraints.maxWidth - 9 * (columns - 1)) / columns;
        return Wrap(
          alignment: WrapAlignment.center,
          spacing: 9,
          runSpacing: 10,
          children: [
            for (final item in parcelTypes)
              SizedBox(
                width: itemWidth,
                height: 128,
                child: Material(
                  color: card,
                  borderRadius: BorderRadius.circular(17),
                  child: InkWell(
                    onTap: () {
                      final category = item['category'] as String;
                      startOrder(category: category);
                    },
                    borderRadius: BorderRadius.circular(17),
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 4,
                        vertical: 11,
                      ),
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(17),
                        border: Border.all(color: border),
                      ),
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          Container(
                            height: 45,
                            width: 45,
                            decoration: BoxDecoration(
                              color: (item['color'] as Color).withValues(
                                alpha: 0.12,
                              ),
                              borderRadius: BorderRadius.circular(14),
                            ),
                            child: Icon(
                              item['icon'] as IconData,
                              color: item['color'] as Color,
                              size: 29,
                            ),
                          ),
                          const SizedBox(height: 10),
                          Text(
                            item[deviceIsArabic() ? 'title' : 'titleEn']
                                as String,
                            textAlign: TextAlign.center,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 10.5,
                              fontWeight: FontWeight.w700,
                              height: 1.4,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
          ],
        );
      },
    );
  }

  Widget buildSafetyBanner() {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: _openActiveOrder,
        borderRadius: BorderRadius.circular(20),
        child: Container(
          padding: const EdgeInsets.all(15),
          decoration: BoxDecoration(
            gradient: const LinearGradient(
              colors: [Color(0xFF0B3035), Color(0xFF08242D)],
            ),
            borderRadius: BorderRadius.circular(20),
            border: Border.all(color: border),
          ),
          child: Row(
            children: [
              Container(
                width: 54,
                height: 54,
                decoration: BoxDecoration(
                  color: green.withValues(alpha: 0.13),
                  borderRadius: BorderRadius.circular(17),
                ),
                child: const Icon(
                  Icons.verified_user_outlined,
                  color: green,
                  size: 31,
                ),
              ),
              const SizedBox(width: 13),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      tr(ar: 'أمان في التوصيل', en: 'Safe delivery'),
                      style: TextStyle(
                        color: Colors.white,
                        fontSize: 15,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    SizedBox(height: 6),
                    Text(
                      tr(
                        ar: 'تابع طلبك من الاستلام حتى التسليم',
                        en: 'Track your order from pickup to delivery',
                      ),
                      style: TextStyle(color: muted, fontSize: 11),
                    ),
                  ],
                ),
              ),
              if (_loadingOrders)
                const SizedBox(
                  width: 17,
                  height: 17,
                  child: CircularProgressIndicator(
                    color: green,
                    strokeWidth: 2,
                  ),
                )
              else
                const Icon(
                  Icons.arrow_back_ios_new_rounded,
                  color: Colors.white,
                  size: 17,
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _HomeLocationButton extends StatelessWidget {
  const _HomeLocationButton({
    required this.label,
    required this.value,
    required this.icon,
    required this.iconColor,
    required this.onTap,
  });

  final String label;
  final String value;
  final IconData icon;
  final Color iconColor;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: const Color(0xFF092630),
      borderRadius: BorderRadius.circular(16),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(16),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          constraints: const BoxConstraints(minHeight: 68),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: const Color(0xFF24515B)),
          ),
          child: Row(
            children: [
              Icon(icon, color: iconColor, size: 28),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      label,
                      style: const TextStyle(
                        color: Color(0xFF9FB5BD),
                        fontSize: 12,
                      ),
                    ),
                    const SizedBox(height: 3),
                    Text(
                      value,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 14,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ],
                ),
              ),
              const Icon(Icons.chevron_left_rounded, color: Colors.white70),
            ],
          ),
        ),
      ),
    );
  }
}
