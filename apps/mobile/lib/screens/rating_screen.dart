import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/api_client.dart';
import '../widgets/rating_input.dart';

const _rBg = Color(0xFF03151D);
const _rCard = Color(0xFF092630);
const _rCardLight = Color(0xFF103640);
const _rGreen = Color(0xFF00D875);
const _rMuted = Color(0xFF9FB5BD);
const _rBorder = Color(0xFF24515B);
const _rDanger = Color(0xFFFF6B6B);

/// Optional post-trip rating screen for the client.
///
/// Shown after `DELIVERED` or `COMPLETED`, with a skip action. The server is
/// authoritative: a second rating answers 409 and is presented as
/// "already rated" instead of an error. Network/API failures keep the form
/// intact and offer a retry.
class RatingScreen extends ConsumerStatefulWidget {
  const RatingScreen({super.key, required this.orderId});

  final String orderId;

  @override
  ConsumerState<RatingScreen> createState() => _RatingScreenState();
}

class _RatingScreenState extends ConsumerState<RatingScreen> {
  final TextEditingController _comment = TextEditingController();
  int _stars = 5;
  bool _loading = true;
  bool _submitting = false;
  bool _submitted = false;
  bool _ratedAlready = false;
  Map<String, dynamic>? _savedRating;
  String? _loadError;
  String? _submitError;

  @override
  void initState() {
    super.initState();
    _loadRating();
  }

  @override
  void dispose() {
    _comment.dispose();
    super.dispose();
  }

  Future<void> _loadRating() async {
    setState(() {
      _loading = true;
      _loadError = null;
    });
    try {
      final data = await ref
          .read(apiClientProvider)
          .getMap('/orders/${widget.orderId}/rating');
      if (!mounted) return;
      setState(() {
        _savedRating = data.isNotEmpty ? Map<String, dynamic>.from(data) : null;
        _loading = false;
      });
    } catch (error) {
      if (!mounted) return;
      // A failed check must not block a legitimate rating; the POST remains
      // authoritative and will answer 409 when one already exists.
      setState(() {
        _loading = false;
        _loadError = _arabicError(error);
      });
    }
  }

  Future<void> _submit() async {
    if (_submitting || _submitted || _ratedAlready || _savedRating != null) {
      return;
    }
    setState(() {
      _submitting = true;
      _submitError = null;
    });
    try {
      final comment = _comment.text.trim();
      await ref
          .read(apiClientProvider)
          .post(
            '/orders/${widget.orderId}/rating',
            data: {'stars': _stars, if (comment.isNotEmpty) 'comment': comment},
          );
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _submitted = true;
      });
    } catch (error) {
      if (!mounted) return;
      if (ApiClient.isConflict(error)) {
        // Rated already (another session/device): respect the server answer,
        // show the Arabic explanation, and never offer the form again.
        setState(() {
          _submitting = false;
          _ratedAlready = true;
          _submitError = 'لقد قيّمت هذه الرحلة بالفعل. شكرًا لك!';
        });
        await _loadRating();
      } else {
        setState(() {
          _submitting = false;
          _submitError = _arabicError(error);
        });
      }
    }
  }

  String _arabicError(Object error) {
    final status = ApiClient.statusCodeOf(error);
    if (status == null) {
      return 'تعذر الاتصال بالخادم. تحقق من اتصال الإنترنت ثم أعد المحاولة.';
    }
    if (status >= 500) {
      return 'حدث خطأ في الخادم. أعد المحاولة بعد قليل.';
    }
    final message = ApiClient.errorMessage(error).trim();
    if (RegExp(r'[\u0600-\u06FF]').hasMatch(message)) return message;
    return 'تعذر إرسال التقييم. أعد المحاولة.';
  }

  void _skip() {
    if (context.canPop()) {
      context.pop();
    } else {
      context.go('/');
    }
  }

  void _home() => context.go('/');

  @override
  Widget build(BuildContext context) {
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        key: const ValueKey('rating-screen'),
        backgroundColor: _rBg,
        body: SafeArea(
          child: Column(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(8, 8, 16, 0),
                child: Row(
                  children: [
                    IconButton(
                      key: const ValueKey('skip-rating-button'),
                      onPressed: _skip,
                      tooltip: 'تخطي',
                      icon: const Icon(
                        Icons.close_rounded,
                        color: Colors.white,
                      ),
                    ),
                    const Spacer(),
                    TextButton(
                      key: const ValueKey('skip-rating-text-button'),
                      onPressed: _skip,
                      child: const Text(
                        'تخطي',
                        style: TextStyle(
                          color: _rMuted,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              Expanded(
                child: Center(
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.all(20),
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 480),
                      child: _loading
                          ? const Padding(
                              padding: EdgeInsets.all(32),
                              child: CircularProgressIndicator(color: _rGreen),
                            )
                          : _body(),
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

  Widget _body() {
    if (_savedRating != null || _ratedAlready) return _alreadyRated();
    if (_submitted) return _thankYou();
    return _form();
  }

  Widget _form() {
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: _rCard,
        borderRadius: BorderRadius.circular(24),
        border: Border.all(color: _rBorder),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Icon(Icons.star_rounded, color: _rGreen, size: 52),
          const SizedBox(height: 8),
          const Text(
            'قيّم رحلتك',
            textAlign: TextAlign.center,
            style: TextStyle(
              color: Colors.white,
              fontSize: 22,
              fontWeight: FontWeight.w900,
            ),
          ),
          const SizedBox(height: 6),
          const Text(
            'رأيك يساعدنا على تحسين الخدمة. التقييم اختياري ويمكنك تخطيه.',
            textAlign: TextAlign.center,
            style: TextStyle(color: _rMuted, fontSize: 13, height: 1.5),
          ),
          const SizedBox(height: 18),
          RatingInput(
            stars: _stars,
            onStarsChanged: (stars) {
              if (_submitting) return;
              setState(() => _stars = stars);
            },
            commentController: _comment,
            busy: _submitting,
            onSubmit: _submit,
            foregroundColor: Colors.white,
            mutedColor: _rMuted,
            accentColor: _rGreen,
            fieldFillColor: _rCardLight,
            buttonForegroundColor: _rBg,
          ),
          if (_submitError != null) ...[
            const SizedBox(height: 12),
            Text(
              _submitError!,
              key: const ValueKey('rating-error'),
              textAlign: TextAlign.center,
              style: const TextStyle(color: _rDanger, fontSize: 13),
            ),
            const SizedBox(height: 6),
            TextButton.icon(
              key: const ValueKey('retry-rating-button'),
              onPressed: _submitting ? null : _submit,
              icon: const Icon(Icons.refresh_rounded, size: 18),
              label: const Text('إعادة المحاولة'),
              style: TextButton.styleFrom(foregroundColor: _rGreen),
            ),
          ],
          if (_loadError != null) ...[
            const SizedBox(height: 8),
            Text(
              _loadError!,
              key: const ValueKey('rating-load-error'),
              textAlign: TextAlign.center,
              style: const TextStyle(color: _rMuted, fontSize: 12),
            ),
          ],
        ],
      ),
    );
  }

  Widget _thankYou() {
    return Container(
      key: const ValueKey('rating-thank-you'),
      padding: const EdgeInsets.all(24),
      decoration: BoxDecoration(
        color: _rCard,
        borderRadius: BorderRadius.circular(24),
        border: Border.all(color: _rGreen.withValues(alpha: 0.5)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(Icons.check_circle_rounded, color: _rGreen, size: 66),
          const SizedBox(height: 12),
          const Text(
            'شكرًا لتقييمك!',
            textAlign: TextAlign.center,
            style: TextStyle(
              color: Colors.white,
              fontSize: 22,
              fontWeight: FontWeight.w900,
            ),
          ),
          const SizedBox(height: 6),
          const Text(
            'تم إرسال تقييمك بنجاح، ونتمنى لك رحلة سعيدة دائمًا.',
            textAlign: TextAlign.center,
            style: TextStyle(color: _rMuted, fontSize: 13, height: 1.5),
          ),
          const SizedBox(height: 20),
          SizedBox(
            width: double.infinity,
            height: 48,
            child: ElevatedButton.icon(
              key: const ValueKey('home-after-rating-button'),
              onPressed: _home,
              style: ElevatedButton.styleFrom(
                backgroundColor: _rGreen,
                foregroundColor: _rBg,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14),
                ),
              ),
              icon: const Icon(Icons.home_rounded),
              label: const Text(
                'العودة للرئيسية',
                style: TextStyle(fontWeight: FontWeight.w900),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _alreadyRated() {
    final stars =
        (_savedRating?['stars'] ?? _savedRating?['score'])?.toString() ?? '—';
    final comment = _savedRating?['comment']?.toString().trim() ?? '';
    return Container(
      key: const ValueKey('rating-already-card'),
      padding: const EdgeInsets.all(24),
      decoration: BoxDecoration(
        color: _rCard,
        borderRadius: BorderRadius.circular(24),
        border: Border.all(color: _rBorder),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(Icons.star_rounded, color: _rGreen, size: 60),
          const SizedBox(height: 10),
          const Text(
            'لقد قيّمت هذه الرحلة بالفعل',
            textAlign: TextAlign.center,
            style: TextStyle(
              color: Colors.white,
              fontSize: 20,
              fontWeight: FontWeight.w900,
            ),
          ),
          const SizedBox(height: 8),
          Text(
            'تقييمك: $stars من 5',
            style: const TextStyle(
              color: _rGreen,
              fontSize: 15,
              fontWeight: FontWeight.w800,
            ),
          ),
          if (comment.isNotEmpty) ...[
            const SizedBox(height: 6),
            Text(
              comment,
              textAlign: TextAlign.center,
              style: const TextStyle(color: _rMuted, fontSize: 12),
            ),
          ],
          if (_submitError != null) ...[
            const SizedBox(height: 10),
            Text(
              _submitError!,
              key: const ValueKey('rating-error'),
              textAlign: TextAlign.center,
              style: const TextStyle(color: _rDanger, fontSize: 13),
            ),
          ],
          const SizedBox(height: 20),
          SizedBox(
            width: double.infinity,
            height: 48,
            child: ElevatedButton.icon(
              key: const ValueKey('home-after-rating-button'),
              onPressed: _home,
              style: ElevatedButton.styleFrom(
                backgroundColor: _rGreen,
                foregroundColor: _rBg,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14),
                ),
              ),
              icon: const Icon(Icons.home_rounded),
              label: const Text(
                'العودة للرئيسية',
                style: TextStyle(fontWeight: FontWeight.w900),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
