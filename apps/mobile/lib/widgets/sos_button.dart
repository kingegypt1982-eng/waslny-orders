import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'sos_flow.dart';

/// Red emergency button. The alert only opens after the captain holds it for
/// two full seconds, which makes an accidental tap harmless while keeping the
/// gesture fast in a real emergency.
class SosButton extends ConsumerStatefulWidget {
  const SosButton({super.key, this.orderId, this.compact = false});

  /// Current order, attached to the alert when the button is on a trip screen.
  final String? orderId;

  /// Compact variant used inside the availability header.
  final bool compact;

  @override
  ConsumerState<SosButton> createState() => _SosButtonState();
}

class _SosButtonState extends ConsumerState<SosButton> {
  static const _hold = Duration(milliseconds: 2000);
  static const _tick = Duration(milliseconds: 50);

  Timer? _timer;
  Duration _elapsed = Duration.zero;
  bool _holding = false;
  bool _opening = false;

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  void _start() {
    if (_opening || _holding) return;
    HapticFeedback.mediumImpact();
    setState(() {
      _holding = true;
      _elapsed = Duration.zero;
    });
    _timer = Timer.periodic(_tick, (_) {
      if (!mounted) return;
      final next = _elapsed + _tick;
      if (next >= _hold) {
        _trigger();
        return;
      }
      setState(() => _elapsed = next);
    });
  }

  void _cancelHold() {
    if (!_holding) return;
    _timer?.cancel();
    _timer = null;
    setState(() {
      _holding = false;
      _elapsed = Duration.zero;
    });
  }

  Future<void> _trigger() async {
    _timer?.cancel();
    _timer = null;
    if (!mounted || _opening) return;
    HapticFeedback.heavyImpact();
    setState(() {
      _holding = false;
      _elapsed = Duration.zero;
      _opening = true;
    });
    await showSosFlow(context, orderId: widget.orderId);
    if (mounted) setState(() => _opening = false);
  }

  @override
  Widget build(BuildContext context) {
    final size = widget.compact ? 42.0 : 66.0;
    final progress = (_elapsed.inMilliseconds / _hold.inMilliseconds).clamp(
      0.0,
      1.0,
    );
    final button = Semantics(
      button: true,
      label: 'زر الاستغاثة: اضغط مطولًا ثانيتين',
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTapDown: (_) => _start(),
        onTapUp: (_) => _cancelHold(),
        onTapCancel: _cancelHold,
        child: SizedBox(
          width: size,
          height: size,
          child: Stack(
            alignment: Alignment.center,
            children: [
              if (_holding)
                SizedBox(
                  width: size,
                  height: size,
                  child: CircularProgressIndicator(
                    value: progress,
                    strokeWidth: 3.4,
                    color: Colors.white,
                    backgroundColor: Colors.white24,
                  ),
                ),
              AnimatedContainer(
                duration: const Duration(milliseconds: 120),
                width: _holding ? size - 8 : size,
                height: _holding ? size - 8 : size,
                decoration: BoxDecoration(
                  color: const Color(0xFFD32F2F),
                  shape: BoxShape.circle,
                  border: Border.all(color: Colors.white, width: 2),
                  boxShadow: const [
                    BoxShadow(
                      color: Color(0x55000000),
                      blurRadius: 10,
                      offset: Offset(0, 4),
                    ),
                  ],
                ),
                alignment: Alignment.center,
                child: Text(
                  'SOS',
                  style: TextStyle(
                    color: Colors.white,
                    fontSize: widget.compact ? 10.5 : 15,
                    fontWeight: FontWeight.w900,
                    letterSpacing: 0.5,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );

    if (widget.compact) return button;
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        button,
        const SizedBox(height: 4),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
          decoration: BoxDecoration(
            color: Colors.black.withValues(alpha: 0.45),
            borderRadius: BorderRadius.circular(6),
          ),
          child: const Text(
            'استغاثة',
            style: TextStyle(
              color: Colors.white,
              fontSize: 10,
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
      ],
    );
  }
}
