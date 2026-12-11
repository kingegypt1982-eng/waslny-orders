import 'dart:typed_data';

import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/api_client.dart';
import '../core/captain_document_upload.dart';
import '../core/captain_documents.dart';
import '../core/captain_profile.dart';
import '../core/texts.dart';

const _dBig = Color(0xFF03151D);
const _dCard = Color(0xFF092630);
const _dGreen = Color(0xFF00D875);
const _dMuted = Color(0xFF9FB5BD);
const _dBorder = Color(0xFF24515B);
const _dAmber = Color(0xFFFFB020);
const _dRed = Color(0xFFFF6B6B);

/// Live status of the captain's eight documents.
///
/// The list itself comes from `GET /captains/me` (`documentStates` +
/// `documentReviews`); the files are fetched lazily as authenticated bytes and
/// only ever held in memory for the current screen.
class CaptainMyDocumentsScreen extends ConsumerStatefulWidget {
  const CaptainMyDocumentsScreen({super.key});

  @override
  ConsumerState<CaptainMyDocumentsScreen> createState() =>
      _CaptainMyDocumentsScreenState();
}

class _CaptainMyDocumentsScreenState
    extends ConsumerState<CaptainMyDocumentsScreen> {
  Map<String, dynamic> _profile = const {};
  bool _loading = true;
  String? _error;

  final Map<String, Uint8List> _thumbBytes = {};
  final Set<String> _thumbRequested = {};
  final Set<String> _thumbFailed = {};
  final Set<String> _opening = {};

  String? _uploadingType;
  double _uploadProgress = 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  AppLanguageText get _t => AppLanguageText();

  Future<void> _load() async {
    if (mounted) {
      setState(() {
        _loading = _profile.isEmpty;
        _error = null;
      });
    }
    try {
      final profile = await ref.read(apiClientProvider).getMap('/captains/me');
      if (!mounted) return;
      setState(() {
        _profile = profile;
        _loading = false;
        _error = null;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = captainDocumentErrorMessage(error);
      });
    }
  }

  Map<String, dynamic> get _states {
    final value = _profile['documentStates'];
    return value is Map ? Map<String, dynamic>.from(value) : const {};
  }

  Map<String, dynamic> get _reviews {
    final value = _profile['documentReviews'];
    return value is Map ? Map<String, dynamic>.from(value) : const {};
  }

  String _state(String type) =>
      _states[type]?.toString().toLowerCase() ?? 'unknown';

  Map<String, dynamic>? _review(String type) {
    final value = _reviews[type];
    return value is Map ? Map<String, dynamic>.from(value) : null;
  }

  bool get _needsAttention => captainDocumentsNeedAttention(
    _profile['documentStates'],
    _profile['documentReviews'],
  );

  bool _canFetchFile(String type) => _state(type) == 'uploaded';

  void _scheduleThumbnail(String type) {
    if (!_canFetchFile(type)) return;
    if (_thumbBytes.containsKey(type) ||
        _thumbFailed.contains(type) ||
        _thumbRequested.contains(type)) {
      return;
    }
    _thumbRequested.add(type);
    // Only the cards actually built by the list ask for their thumbnail; the
    // request starts after this frame so a setState during build is avoided.
    WidgetsBinding.instance.addPostFrameCallback((_) => _loadThumbnail(type));
  }

  Future<void> _loadThumbnail(String type) async {
    try {
      final bytes = await ref
          .read(apiClientProvider)
          .getBytes('/captains/me/documents/$type');
      if (!mounted) return;
      setState(() {
        if (isImageBytes(bytes)) {
          _thumbBytes[type] = bytes;
        } else {
          _thumbFailed.add(type);
        }
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _thumbFailed.add(type));
    }
  }

  Future<void> _viewDocument(String type) async {
    if (_opening.contains(type)) return;
    setState(() => _opening.add(type));
    try {
      final bytes = await ref
          .read(apiClientProvider)
          .getBytes('/captains/me/documents/$type');
      if (!mounted) return;
      if (isPdfBytes(bytes)) {
        await _showPdf(bytes);
      } else if (isImageBytes(bytes)) {
        await _showImage(bytes);
      } else {
        _snack(
          _t.pick(
            ar: 'نوع الملف غير مدعوم للعرض.',
            en: 'This file type cannot be displayed.',
          ),
        );
      }
    } catch (error) {
      if (mounted) _snack(captainDocumentErrorMessage(error));
    } finally {
      if (mounted) setState(() => _opening.remove(type));
    }
  }

  Future<void> _showPdf(Uint8List bytes) => showDialog<void>(
    context: context,
    builder: (dialogContext) => Directionality(
      textDirection: Directionality.of(context),
      child: AlertDialog(
        backgroundColor: _dCard,
        icon: const Icon(
          Icons.picture_as_pdf_outlined,
          color: _dGreen,
          size: 44,
        ),
        title: Text(
          _t.pick(ar: 'ملف PDF', en: 'PDF file'),
          style: const TextStyle(
            color: Colors.white,
            fontWeight: FontWeight.w800,
          ),
        ),
        content: Text(
          _t.pick(
            ar: 'لا يمكن عرض ملفات PDF داخل التطبيق، لكن الملف محفوظ بأمان على الخادم.',
            en: 'PDF files cannot be opened inside the app, but the file is stored safely on the server.',
          ),
          textAlign: TextAlign.center,
          style: const TextStyle(color: _dMuted, height: 1.5),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext),
            child: Text(_t.pick(ar: 'إغلاق', en: 'Close')),
          ),
        ],
      ),
    ),
  );

  Future<void> _showImage(Uint8List bytes) => showDialog<void>(
    context: context,
    builder: (dialogContext) => Directionality(
      textDirection: Directionality.of(context),
      child: Scaffold(
        backgroundColor: Colors.black,
        appBar: AppBar(
          backgroundColor: Colors.black,
          foregroundColor: Colors.white,
          title: Text(_t.pick(ar: 'عرض المستند', en: 'Document preview')),
          leading: IconButton(
            onPressed: () => Navigator.pop(dialogContext),
            icon: const Icon(Icons.close_rounded),
          ),
        ),
        body: SafeArea(
          child: Center(
            child: InteractiveViewer(
              minScale: 0.5,
              maxScale: 5,
              child: Image.memory(
                bytes,
                fit: BoxFit.contain,
                errorBuilder: (_, _, _) => Padding(
                  padding: const EdgeInsets.all(24),
                  child: Text(
                    _t.pick(
                      ar: 'تعذر عرض الصورة.',
                      en: 'Could not display the image.',
                    ),
                    style: const TextStyle(color: Colors.white),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );

  Future<void> _pickAndUpload(String type) async {
    if (_uploadingType != null) return;
    final source = await showModalBottomSheet<DocumentSource>(
      context: context,
      backgroundColor: _dCard,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (sheetContext) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (!kIsWeb)
              ListTile(
                leading: const Icon(
                  Icons.photo_camera_outlined,
                  color: _dGreen,
                ),
                title: Text(
                  _t.pick(ar: 'التقاط صورة', en: 'Take a photo'),
                  style: const TextStyle(color: Colors.white),
                ),
                onTap: () => Navigator.pop(sheetContext, DocumentSource.camera),
              ),
            ListTile(
              leading: const Icon(Icons.photo_library_outlined, color: _dGreen),
              title: Text(
                _t.pick(ar: 'اختيار من المعرض', en: 'Choose from gallery'),
                style: const TextStyle(color: Colors.white),
              ),
              onTap: () => Navigator.pop(sheetContext, DocumentSource.gallery),
            ),
            ListTile(
              leading: const Icon(
                Icons.picture_as_pdf_outlined,
                color: _dGreen,
              ),
              title: Text(
                _t.pick(
                  ar: 'اختيار ملف (JPG/PNG/PDF)',
                  en: 'Choose a file (JPG/PNG/PDF)',
                ),
                style: const TextStyle(color: Colors.white),
              ),
              onTap: () => Navigator.pop(sheetContext, DocumentSource.file),
            ),
          ],
        ),
      ),
    );
    if (source == null || !mounted) return;

    PickedDocument? picked;
    try {
      picked = await pickCaptainDocument(
        source,
        onError: (error) => _snack(_pickErrorMessage(error)),
      );
    } catch (_) {
      if (mounted) {
        _snack(
          _t.pick(
            ar: 'تعذر قراءة الملف المحدد.',
            en: 'Could not read the selected file.',
          ),
        );
      }
      return;
    }
    if (picked == null || !mounted) return;
    await _upload(type, picked);
  }

  Future<void> _upload(String type, PickedDocument document) async {
    setState(() {
      _uploadingType = type;
      _uploadProgress = 0;
    });
    try {
      await ref
          .read(apiClientProvider)
          .uploadFile(
            '/captains/documents/$type',
            document.bytes,
            document.name,
            onSendProgress: (sent, total) {
              if (!mounted || total <= 0) return;
              setState(() => _uploadProgress = sent / total);
            },
          );
      if (!mounted) return;
      ref.invalidate(captainProfileProvider);
      // Drop any cached copy of the old file; it is replaced by the new one.
      _thumbBytes.remove(type);
      _thumbFailed.remove(type);
      _thumbRequested.remove(type);
      await _load();
      if (mounted) {
        _snack(
          _t.pick(
            ar: 'تم رفع المستند بنجاح.',
            en: 'Document uploaded successfully.',
          ),
        );
      }
    } catch (error) {
      if (mounted) _snack(captainDocumentErrorMessage(error));
    } finally {
      if (mounted) {
        setState(() {
          _uploadingType = null;
          _uploadProgress = 0;
        });
      }
    }
  }

  String _pickErrorMessage(DocumentPickError error) => switch (error) {
    DocumentPickError.unsupportedType => _t.pick(
      ar: 'ارفع ملف PDF أو JPG أو PNG.',
      en: 'Upload a PDF, JPG, or PNG file.',
    ),
    DocumentPickError.tooLarge => _t.pick(
      ar: 'حجم الملف أكبر من 8 ميجابايت.',
      en: 'The file is larger than 8MB.',
    ),
    DocumentPickError.unreadable => _t.pick(
      ar: 'تعذر قراءة الملف المحدد.',
      en: 'Could not read the selected file.',
    ),
  };

  void _snack(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(message)));
  }

  Color _stateColor(String state) => switch (state) {
    'uploaded' => _dGreen,
    'pending' => _dAmber,
    'missing' => _dRed,
    _ => _dMuted,
  };

  Color _reviewColor(String? status) => switch (status?.toUpperCase()) {
    'REQUESTED' => _dRed,
    'SUBMITTED' => _dAmber,
    'APPROVED' => _dGreen,
    _ => _dMuted,
  };

  @override
  Widget build(BuildContext context) {
    return Directionality(
      textDirection: deviceIsArabic() ? TextDirection.rtl : TextDirection.ltr,
      child: Scaffold(
        backgroundColor: _dBig,
        appBar: AppBar(
          backgroundColor: _dBig,
          foregroundColor: Colors.white,
          elevation: 0,
          title: Text(
            _t.pick(ar: 'مستنداتي', en: 'My documents'),
            style: const TextStyle(fontWeight: FontWeight.w800),
          ),
        ),
        body: SafeArea(child: _buildBody()),
      ),
    );
  }

  Widget _buildBody() {
    if (_loading) {
      return const Center(child: CircularProgressIndicator(color: _dGreen));
    }
    if (_error != null && _profile.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.cloud_off_outlined, color: _dMuted, size: 48),
              const SizedBox(height: 12),
              Text(
                _error!,
                textAlign: TextAlign.center,
                style: const TextStyle(color: Colors.white, height: 1.5),
              ),
              const SizedBox(height: 16),
              FilledButton.icon(
                onPressed: _load,
                style: FilledButton.styleFrom(
                  backgroundColor: _dGreen,
                  foregroundColor: _dBig,
                ),
                icon: const Icon(Icons.refresh_rounded, size: 18),
                label: Text(_t.pick(ar: 'إعادة المحاولة', en: 'Try again')),
              ),
            ],
          ),
        ),
      );
    }
    return RefreshIndicator(
      color: _dGreen,
      backgroundColor: _dCard,
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
        children: [
          _buildSummary(),
          const SizedBox(height: 14),
          for (final entry in captainDocumentLabels.entries) ...[
            _buildDocumentCard(entry.key, entry.value),
            const SizedBox(height: 10),
          ],
        ],
      ),
    );
  }

  Widget _buildSummary() {
    final needs = _needsAttention;
    final color = needs ? _dAmber : _dGreen;
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: _dCard,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: _dBorder),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(
            needs ? Icons.warning_amber_rounded : Icons.verified_rounded,
            color: color,
            size: 24,
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              needs
                  ? _t.pick(
                      ar: 'بعض المستندات تحتاج إلى إعادة رفع أو مفقودة. اضغط على «استبدال / رفع» بجانب المستند المطلوب.',
                      en: 'Some documents are missing or need a re-upload. Tap "Replace / upload" next to the requested document.',
                    )
                  : _t.pick(
                      ar: 'جميع مستنداتك محدثة ومكتملة.',
                      en: 'All your documents are complete and up to date.',
                    ),
              style: TextStyle(
                color: needs ? Colors.white : _dMuted,
                height: 1.5,
                fontSize: 12.5,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildDocumentCard(String type, String label) {
    final state = _state(type);
    final review = _review(type);
    final reviewStatus = review?['status']?.toString().toUpperCase();
    final reason = (review?['reason']?.toString() ?? '').trim();
    final opening = _opening.contains(type);
    final uploading = _uploadingType == type;
    final busy = _uploadingType != null;

    _scheduleThumbnail(type);

    return Container(
      padding: const EdgeInsets.all(13),
      decoration: BoxDecoration(
        color: _dCard,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: _dBorder),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              _buildThumbnail(type, state),
              const SizedBox(width: 11),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      label,
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 13.5,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      children: [
                        _chip(
                          captainDocumentStateLabel(state),
                          _stateColor(state),
                        ),
                        if (reviewStatus != null && reviewStatus.isNotEmpty)
                          _chip(
                            captainDocumentReviewLabel(reviewStatus),
                            _reviewColor(reviewStatus),
                          ),
                      ],
                    ),
                    if (reviewStatus == 'REQUESTED') ...[
                      const SizedBox(height: 7),
                      Text(
                        reason.isEmpty
                            ? _t.pick(
                                ar: 'طلب فريق المراجعة إعادة رفع هذا المستند.',
                                en: 'The review team asked for this document to be uploaded again.',
                              )
                            : _t.pick(
                                ar: 'سبب الطلب: $reason',
                                en: 'Request reason: $reason',
                              ),
                        style: const TextStyle(
                          color: _dRed,
                          fontSize: 11.5,
                          height: 1.45,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: busy || opening ? null : () => _viewDocument(type),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: Colors.white,
                    side: const BorderSide(color: _dBorder),
                    visualDensity: VisualDensity.compact,
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                  ),
                  icon: opening
                      ? const SizedBox(
                          width: 15,
                          height: 15,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.visibility_outlined, size: 17),
                  label: Text(
                    _t.pick(ar: 'عرض', en: 'View'),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: FilledButton.icon(
                  onPressed: busy ? null : () => _pickAndUpload(type),
                  style: FilledButton.styleFrom(
                    backgroundColor: _dGreen,
                    foregroundColor: _dBig,
                    visualDensity: VisualDensity.compact,
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                  ),
                  icon: const Icon(Icons.upload_rounded, size: 17),
                  label: Text(
                    _t.pick(ar: 'استبدال / رفع', en: 'Replace / upload'),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
              ),
            ],
          ),
          if (uploading) ...[
            const SizedBox(height: 8),
            LinearProgressIndicator(
              value: _uploadProgress > 0 && _uploadProgress < 1
                  ? _uploadProgress
                  : null,
              color: _dGreen,
              backgroundColor: _dBorder,
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildThumbnail(String type, String state) {
    final bytes = _thumbBytes[type];
    return ClipRRect(
      borderRadius: BorderRadius.circular(12),
      child: Container(
        width: 52,
        height: 52,
        color: _dBig,
        child: bytes != null
            ? Image.memory(
                bytes,
                width: 52,
                height: 52,
                fit: BoxFit.cover,
                // Decode small: the document stays in memory at a bounded size.
                cacheWidth: 156,
                errorBuilder: (_, _, _) => _thumbnailIcon(state),
              )
            : _thumbnailIcon(state),
      ),
    );
  }

  Widget _thumbnailIcon(String state) => Center(
    child: Icon(
      state == 'missing'
          ? Icons.error_outline_rounded
          : Icons.description_outlined,
      color: _stateColor(state),
      size: 24,
    ),
  );

  Widget _chip(String text, Color color) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
    decoration: BoxDecoration(
      color: color.withValues(alpha: 0.14),
      borderRadius: BorderRadius.circular(20),
      border: Border.all(color: color.withValues(alpha: 0.65)),
    ),
    child: Text(
      text,
      style: TextStyle(
        color: color,
        fontSize: 10.5,
        fontWeight: FontWeight.w800,
      ),
    ),
  );
}

/// Minimal localisation switch, mirroring `tr` but readable inside the screen.
class AppLanguageText {
  const AppLanguageText();
  String pick({required String ar, required String en}) =>
      deviceIsArabic() ? ar : en;
}
