import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/location_service.dart';
import '../core/sos_service.dart';
import '../core/url_opener.dart';

/// Opens the SOS confirmation flow above the current screen.
Future<void> showSosFlow(BuildContext context, {String? orderId}) {
  return showDialog<void>(
    context: context,
    barrierDismissible: false,
    builder: (_) => SosFlowDialog(orderId: orderId),
  );
}

/// Sends the alert with the current position, then keeps retrying until the
/// server confirms it. The emergency call buttons stay usable the whole time,
/// including while offline.
class SosFlowDialog extends ConsumerStatefulWidget {
  const SosFlowDialog({super.key, this.orderId});

  final String? orderId;

  @override
  ConsumerState<SosFlowDialog> createState() => _SosFlowDialogState();
}

class _SosFlowDialogState extends ConsumerState<SosFlowDialog> {
  SosSettings _settings = SosSettings.defaults;
  bool _locating = true;
  bool _sending = false;
  bool _delivered = false;
  bool _busy = false;
  String? _localId;
  String? _alertId;
  String? _error;
  Timer? _retryTimer;

  @override
  void initState() {
    super.initState();
    unawaited(_start());
  }

  @override
  void dispose() {
    _retryTimer?.cancel();
    super.dispose();
  }

  Future<void> _start() async {
    final service = ref.read(sosServiceProvider);
    final settingsFuture = service.loadSettings();
    final location = await ref.read(locationServiceProvider).current();
    final settings = await settingsFuture;
    if (!mounted) return;
    setState(() {
      _settings = settings;
      _locating = false;
      _sending = true;
    });

    final result = await service.send(
      orderId: widget.orderId,
      latitude: location.point?.latitude,
      longitude: location.point?.longitude,
    );
    if (!mounted) return;
    _localId = result.localId;
    setState(() {
      _sending = false;
      _delivered = result.delivered;
      _alertId = result.alertId;
    });
    if (!result.delivered) _startRetrying();
  }

  void _startRetrying() {
    _retryTimer?.cancel();
    _retryTimer = Timer.periodic(const Duration(seconds: 5), (_) {
      unawaited(_retryNow(silent: true));
    });
  }

  Future<void> _retryNow({bool silent = false}) async {
    final localId = _localId;
    if (localId == null || _delivered || _busy) return;
    if (!silent) setState(() => _busy = true);
    final result = await ref.read(sosServiceProvider).retry(localId);
    if (!mounted) return;
    if (!result.delivered) {
      if (!silent) setState(() => _busy = false);
      return;
    }
    _retryTimer?.cancel();
    setState(() {
      _busy = false;
      _delivered = true;
      _alertId = result.alertId;
    });
  }

  Future<void> _call(String number) async {
    try {
      await ref.read(urlOpenerProvider)(telephoneUri(number));
    } catch (_) {
      if (!mounted) return;
      setState(
        () => _error = 'تعذّر فتح تطبيق الهاتف. اتصل بالرقم $number يدويًا.',
      );
    }
  }

  /// "I am safe / false alarm": cancels the server alert when it was
  /// delivered, or drops the queued alert when it never reached the API.
  Future<void> _withdraw() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    final service = ref.read(sosServiceProvider);
    if (!_delivered) {
      final localId = _localId;
      if (localId != null) await service.discard(localId);
      if (!mounted) return;
      Navigator.of(context).pop();
      return;
    }
    final alertId = _alertId;
    if (alertId == null) {
      if (!mounted) return;
      Navigator.of(context).pop();
      return;
    }
    final ok = await service.cancel(alertId);
    if (!mounted) return;
    if (!ok) {
      setState(() {
        _busy = false;
        _error =
            'تعذّر إبلاغ فريق الدعم بأنك بخير. حاول مجددًا أو اتصل بالطوارئ.';
      });
      return;
    }
    Navigator.of(context).pop();
  }

  void _close() => Navigator.of(context).pop();

  @override
  Widget build(BuildContext context) {
    final canWithdraw = !_busy && !_locating && !_sending;
    return Directionality(
      textDirection: TextDirection.rtl,
      child: PopScope(
        canPop: canWithdraw,
        child: AlertDialog(
          icon: const Icon(
            Icons.sos_rounded,
            color: Color(0xFFD32F2F),
            size: 34,
          ),
          title: const Text(
            'استغاثة طارئة',
            textAlign: TextAlign.center,
            style: TextStyle(fontWeight: FontWeight.w900),
          ),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _statusBox(),
                const SizedBox(height: 14),
                const Text(
                  'اتصل بالطوارئ مباشرة الآن',
                  textAlign: TextAlign.center,
                  style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13),
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(child: _callButton(_settings.number1)),
                    const SizedBox(width: 10),
                    Expanded(child: _callButton(_settings.number2)),
                  ],
                ),
                if (_error != null) ...[
                  const SizedBox(height: 10),
                  Text(
                    _error!,
                    style: const TextStyle(
                      color: Color(0xFFB3261E),
                      fontSize: 12,
                    ),
                  ),
                ],
              ],
            ),
          ),
          actionsAlignment: MainAxisAlignment.center,
          actions: [
            if (!_delivered && !_sending && !_locating)
              TextButton(
                onPressed: _busy ? null : () => _retryNow(),
                child: const Text('إعادة المحاولة الآن'),
              ),
            TextButton(
              onPressed: canWithdraw ? _close : null,
              child: const Text('إغلاق'),
            ),
            FilledButton(
              style: FilledButton.styleFrom(
                backgroundColor: _delivered
                    ? const Color(0xFF19785F)
                    : const Color(0xFF6B7B72),
              ),
              onPressed: canWithdraw ? _withdraw : null,
              child: Text(
                _delivered
                    ? 'أنا بخير / إنذار خاطئ'
                    : 'أنا بخير / إلغاء التنبيه',
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _callButton(String number) => FilledButton.icon(
    style: FilledButton.styleFrom(
      backgroundColor: const Color(0xFFB71C1C),
      foregroundColor: Colors.white,
      padding: const EdgeInsets.symmetric(vertical: 12),
    ),
    onPressed: () => _call(number),
    icon: const Icon(Icons.phone_in_talk_rounded, size: 18),
    label: Text(
      number,
      style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w900),
    ),
  );

  Widget _statusBox() {
    if (_locating || _sending) {
      return _StatusCard(
        color: const Color(0xFF7A5B18),
        background: const Color(0xFFFFF7E6),
        icon: const SizedBox(
          width: 18,
          height: 18,
          child: CircularProgressIndicator(strokeWidth: 2.2),
        ),
        title: _locating ? 'جارٍ تحديد موقعك…' : 'جارٍ إرسال التنبيه…',
        body: 'لا تغلق الشاشة. أزرار الاتصال بالطوارئ تعمل الآن.',
      );
    }
    if (_delivered) {
      return const _StatusCard(
        color: Color(0xFF16624C),
        background: Color(0xFFE7F4EC),
        icon: Icon(Icons.check_circle, color: Color(0xFF19785F), size: 22),
        title: 'وصل التنبيه لفريق الدعم',
        body:
            'فريق الدعم يعرف موقعك الآن. اتصل بالطوارئ فورًا إذا كان الخطر وشيكًا.',
      );
    }
    return _StatusCard(
      color: const Color(0xFF8A3A00),
      background: const Color(0xFFFFEFE3),
      icon: const Icon(
        Icons.cloud_off_rounded,
        color: Color(0xFFB45309),
        size: 22,
      ),
      title: 'لم يصل بعد، جارٍ إعادة المحاولة',
      body:
          'سنواصل المحاولة تلقائيًا. اتصل بالطوارئ الآن ولا تعتمد على الإرسال وحده.',
    );
  }
}

class _StatusCard extends StatelessWidget {
  const _StatusCard({
    required this.color,
    required this.background,
    required this.icon,
    required this.title,
    required this.body,
  });

  final Color color;
  final Color background;
  final Widget icon;
  final String title;
  final String body;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(12),
    decoration: BoxDecoration(
      color: background,
      borderRadius: BorderRadius.circular(10),
    ),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        icon,
        const SizedBox(width: 9),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: TextStyle(
                  color: color,
                  fontWeight: FontWeight.w800,
                  fontSize: 13,
                ),
              ),
              const SizedBox(height: 3),
              Text(
                body,
                style: TextStyle(color: color, fontSize: 11.5, height: 1.35),
              ),
            ],
          ),
        ),
      ],
    ),
  );
}
