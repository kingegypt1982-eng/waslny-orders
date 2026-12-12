import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';

import '../core/map_diagnostics.dart';
import '../core/map_geo.dart';
import '../core/texts.dart';

const _darkGreen = Color(0xFF00D875);
const _darkCard = Color(0xFF092630);
const _darkMuted = Color(0xFF9FB5BD);
const _lightGreen = Color(0xFF19785F);
const _lightInk = Color(0xFF23362C);
const _lightMuted = Color(0xFF829087);

/// Passed to the map builder so tile failures can be reported to the boundary
/// without the screen knowing how the retry UI is implemented.
class MapBoundaryController {
  MapBoundaryController._(this._state);

  final _MapErrorBoundaryState _state;

  /// Increments after a retry so screens can hand FlutterMap a new key and
  /// force a fresh tile layer instead of reusing the failed one.
  int get epoch => _state._epoch;

  /// Call from `TileLayer.errorTileCallback`. Repeated failures replace the
  /// map with a local Arabic error card and a retry button.
  void reportTileError(Object error, [StackTrace? stack]) =>
      _state._onTileError(error, stack);
}

typedef MapBoundaryBuilder =
    Widget Function(BuildContext context, MapBoundaryController controller);

/// A local safety net around a FlutterMap.
///
/// Flutter has no widget-level try/catch. The app-level error handler routes
/// framework failures to the most recent mounted boundary (see
/// [handleFrameworkError]) instead of replacing the whole app with the fatal
/// screen. Tile failures are reported through [MapBoundaryController].
class MapErrorBoundary extends StatefulWidget {
  const MapErrorBoundary({
    super.key,
    required this.builder,
    this.onRetry,
    this.dark = false,
  });

  final MapBoundaryBuilder builder;

  /// Extra work on retry (re-locate, re-fetch the route, ...).
  final VoidCallback? onRetry;

  /// Dark screens (client tracking, captain trip) need a dark card.
  final bool dark;

  static final List<_MapErrorBoundaryState> _active =
      <_MapErrorBoundaryState>[];

  /// Routes a framework error to the latest mounted map boundary.
  ///
  /// Returns true when a boundary took ownership, so the global handler must
  /// not show the app-wide fatal screen.
  static bool handleFrameworkError(FlutterErrorDetails details) {
    if (_active.isEmpty) return false;
    final state = _active.last;
    if (!state.mounted) return false;
    // Do not hijack unrelated widget errors that happen while a map is on
    // screen — only errors that clearly come from the map pipeline.
    final text =
        '${details.library ?? ''} ${details.context ?? ''} '
                '${details.exception}'
            .toLowerCase();
    final mapRelated =
        text.contains('fluttermap') ||
        text.contains('flutter_map') ||
        text.contains('mapcamera') ||
        text.contains('latlng') ||
        text.contains('tile') ||
        text.contains('camera');
    if (!mapRelated) return false;
    unawaited(
      MapDiagnostics.record(
        category: MapDiagnosticCategory.frame,
        message: 'map_render_failed',
        error: details.exception,
        stack: details.stack,
      ),
    );
    state._fail(
      tr(
        ar: 'تعذر عرض الخريطة. أعد المحاولة، ولو تكرر الخطأ أغلق صفحة الخريطة وافتحها من جديد.',
        en: 'The map could not be rendered. Try again, and reopen the map screen if it keeps failing.',
      ),
    );
    return true;
  }

  @override
  State<MapErrorBoundary> createState() => _MapErrorBoundaryState();
}

class _MapErrorBoundaryState extends State<MapErrorBoundary> {
  static const _maxSilentTileErrors = 4;

  bool _failed = false;
  String? _reason;
  int _epoch = 0;
  int _tileErrors = 0;
  bool _tileFailureReported = false;
  bool _failureScheduled = false;

  @override
  void initState() {
    super.initState();
    MapErrorBoundary._active.add(this);
  }

  @override
  void dispose() {
    MapErrorBoundary._active.remove(this);
    super.dispose();
  }

  void _onTileError(Object error, StackTrace? stack) {
    if (!mounted || _failed) return;
    _tileErrors++;
    unawaited(
      MapDiagnostics.record(
        category: MapDiagnosticCategory.tiles,
        message: 'tile_load_failed',
        error: error,
        stack: stack,
      ),
    );
    if (_tileErrors < _maxSilentTileErrors || _tileFailureReported) return;
    _tileFailureReported = true;
    _fail(
      tr(
        ar: 'تعذر تحميل خريطة الشوارع. تحقق من الاتصال ثم أعد المحاولة.',
        en: 'The street map could not load. Check your connection and try again.',
      ),
    );
  }

  void _fail(String reason) {
    if (!mounted || _failed || _failureScheduled) return;
    _failureScheduled = true;
    // Errors are reported during build/paint; rebuilding the boundary from
    // inside that phase is illegal, so wait for the frame to finish.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _failureScheduled = false;
      if (!mounted || _failed) return;
      setState(() {
        _failed = true;
        _reason = reason;
      });
    });
  }

  void _retry() {
    setState(() {
      _failed = false;
      _reason = null;
      _epoch++;
      _tileErrors = 0;
      _tileFailureReported = false;
      _failureScheduled = false;
    });
    widget.onRetry?.call();
  }

  @override
  Widget build(BuildContext context) {
    if (_failed) {
      return MapFailureView(
        dark: widget.dark,
        message: _reason,
        onRetry: _retry,
      );
    }
    return widget.builder(context, MapBoundaryController._(this));
  }
}

/// Arabic/English map failure card with a retry action.
///
/// Deliberately local: the rest of the screen (order details, buttons, bottom
/// sheet) stays usable while the map is retried.
class MapFailureView extends StatelessWidget {
  const MapFailureView({
    super.key,
    required this.onRetry,
    this.message,
    this.dark = false,
    this.compact = false,
  });

  final VoidCallback? onRetry;
  final String? message;
  final bool dark;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final background = dark ? _darkCard : Colors.white;
    final foreground = dark ? Colors.white : _lightInk;
    final muted = dark ? _darkMuted : _lightMuted;
    final green = dark ? _darkGreen : _lightGreen;
    return ColoredBox(
      color: background,
      child: Center(
        child: SingleChildScrollView(
          padding: EdgeInsets.all(compact ? 14 : 24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.map_outlined, color: muted, size: compact ? 30 : 42),
              SizedBox(height: compact ? 6 : 10),
              Text(
                tr(ar: 'تعذر تحميل الخريطة', en: 'Could not load the map'),
                textAlign: TextAlign.center,
                style: TextStyle(
                  color: foreground,
                  fontSize: compact ? 13 : 15,
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                message ??
                    tr(
                      ar: 'بيانات الموقع غير مكتملة أو تعذر الوصول إلى خدمة الخرائط.',
                      en: 'The location data is incomplete or the map service is unreachable.',
                    ),
                textAlign: TextAlign.center,
                style: TextStyle(color: muted, fontSize: compact ? 11 : 12.5),
              ),
              if (onRetry != null) ...[
                SizedBox(height: compact ? 8 : 14),
                FilledButton.icon(
                  key: const ValueKey('map-retry-button'),
                  onPressed: onRetry,
                  style: FilledButton.styleFrom(backgroundColor: green),
                  icon: const Icon(Icons.refresh_rounded, size: 18),
                  label: Text(tr(ar: 'إعادة المحاولة', en: 'Try again')),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// Last-resort placeholder for framework errors that happen outside a map.
///
/// It uses only paint widgets (no Material) so it is safe above MaterialApp.
class AppErrorPlaceholder extends StatelessWidget {
  const AppErrorPlaceholder({super.key});

  @override
  Widget build(BuildContext context) => Directionality(
    textDirection: TextDirection.rtl,
    child: ColoredBox(
      color: const Color(0xFFF7F8F5),
      child: Center(
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Text(
            tr(
              ar: 'تعذر عرض هذا الجزء. ارجع للصفحة السابقة ثم حاول مرة أخرى.',
              en: 'This part could not be displayed. Go back and try again.',
            ),
            textAlign: TextAlign.center,
            style: const TextStyle(color: _lightInk, fontSize: 14, height: 1.5),
          ),
        ),
      ),
    ),
  );
}

/// Shared OpenStreetMap layer with an error hook instead of a silent blank map.
TileLayer osmTileLayer({
  required void Function(Object error) onError,
  String urlTemplate = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
}) => TileLayer(
  urlTemplate: urlTemplate,
  userAgentPackageName: 'com.waslny.orders',
  errorTileCallback: (_, error, _) => onError(error),
);

/// Moves [controller] only once FlutterMap has attached to it.
///
/// `MapController.camera`/`move` throw before the first map frame. Those throws
/// used to escape through the zone handler and close the app.
bool safeMapMove(
  MapController controller,
  LatLng point, {
  required bool ready,
  double? zoom,
}) {
  if (!ready || !isValidPoint(point)) return false;
  try {
    controller.move(point, zoom ?? controller.camera.zoom);
    return true;
  } catch (error, stack) {
    unawaited(
      MapDiagnostics.record(
        category: MapDiagnosticCategory.map,
        message: 'map_move_failed',
        error: error,
        stack: stack,
      ),
    );
    return false;
  }
}

/// Fits [controller] to [points], ignoring empty/degenerate sets.
bool safeMapFit(
  MapController controller,
  Iterable<LatLng?> points, {
  required bool ready,
  EdgeInsets padding = EdgeInsets.zero,
  double maxZoom = 16,
}) {
  if (!ready) return false;
  final fit = cameraFitForPoints(points, padding: padding, maxZoom: maxZoom);
  if (fit == null) return false;
  try {
    controller.fitCamera(fit);
    return true;
  } catch (error, stack) {
    unawaited(
      MapDiagnostics.record(
        category: MapDiagnosticCategory.map,
        message: 'map_fit_failed',
        error: error,
        stack: stack,
      ),
    );
    return false;
  }
}
