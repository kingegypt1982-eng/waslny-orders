import 'dart:convert';
import 'dart:typed_data';

import 'package:firebase_messaging/firebase_messaging.dart'
    show AuthorizationStatus;
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/api_client.dart';
import '../core/app_settings_service.dart';
import '../core/captain_document_upload.dart';
import '../core/captain_documents.dart';
import '../core/captain_profile.dart';
import '../core/fcm_service.dart';
import '../core/map_diagnostics.dart';
import '../core/phone_validation.dart';
import '../core/texts.dart';
import '../core/trip_alert_event_log.dart';
import '../core/trip_alert_feedback.dart';
import 'set_password.dart';

const _pBg = Color(0xFF03151D);
const _pCard = Color(0xFF092630);
const _pGreen = Color(0xFF00D875);
const _pMuted = Color(0xFF9FB5BD);
const _pBorder = Color(0xFF24515B);

/// Customer/captain account screen: dark Arabic RTL.
class ProfileScreen extends ConsumerWidget {
  const ProfileScreen({super.key});

  Future<void> _signOut(BuildContext context, WidgetRef ref) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        backgroundColor: _pCard,
        title: Text(
          tr(ar: 'تسجيل الخروج؟', en: 'Sign out?'),
          style: TextStyle(color: Colors.white, fontWeight: FontWeight.w800),
        ),
        content: Text(
          tr(
            ar: 'هل تريد تسجيل الخروج من حسابك؟',
            en: 'Sign out of your account?',
          ),
          style: TextStyle(color: _pMuted),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: Text(
              tr(ar: 'رجوع', en: 'Cancel'),
              style: const TextStyle(color: _pMuted),
            ),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: _pGreen),
            onPressed: () => Navigator.pop(dialogContext, true),
            child: Text(tr(ar: 'تسجيل الخروج', en: 'Sign out')),
          ),
        ],
      ),
    );
    if (confirmed != true || !context.mounted) return;
    // Clear the device token while the JWT is still valid, before the session
    // is dropped by clearSession(). Both roles can receive support replies.
    final role = ref.read(sessionProvider)?['role']?.toString().toUpperCase();
    if (role == 'CAPTAIN' || role == 'CLIENT') {
      await ref.read(fcmServiceProvider).clearTokenOnLogout();
    }
    await ref.read(apiClientProvider).clearSession();
    ref.read(sessionProvider.notifier).state = null;
    if (context.mounted) context.go('/auth');
  }

  void _showPolicy(BuildContext context) {
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: _pCard,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (_) => const _PolicySheet(),
    );
  }

  Future<void> _editProfile(
    BuildContext context,
    WidgetRef ref, {
    required String name,
    required String phone,
  }) async {
    final update = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (_) => _EditProfileDialog(name: name, phone: phone),
    );
    if (update == null || !context.mounted) return;

    try {
      final user = await ref
          .read(apiClientProvider)
          .patch('/auth/profile', data: update);
      final current = ref.read(sessionProvider) ?? {};
      final updated = {...current, ...user};
      await ref
          .read(preferencesProvider)
          .setString('session_user', jsonEncode(updated));
      ref.read(sessionProvider.notifier).state = updated;
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              tr(ar: 'تم تحديث بيانات الحساب', en: 'Account details updated'),
            ),
          ),
        );
      }
    } catch (error) {
      if (context.mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(ApiClient.errorMessage(error))));
      }
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final user = ref.watch(sessionProvider) ?? {};
    final name = user['name']?.toString() ?? '';
    final email = user['email']?.toString() ?? '';
    final phone = user['phone']?.toString() ?? '';
    final isArabic = deviceIsArabic();
    final isCaptain = user['role']?.toString().toUpperCase() == 'CAPTAIN';
    final captainProfile = isCaptain
        ? ref.watch(captainProfileProvider).valueOrNull
        : null;
    final docsNeedAttention =
        captainProfile != null &&
        captainDocumentsNeedAttention(
          captainProfile['documentStates'],
          captainProfile['documentReviews'],
        );
    final role = switch (user['role']?.toString()) {
      'CAPTAIN' => tr(ar: 'مندوب', en: 'Captain'),
      'ADMIN' => tr(ar: 'مدير', en: 'Admin'),
      _ => tr(ar: 'عميل', en: 'Customer'),
    };
    return Directionality(
      textDirection: isArabic ? TextDirection.rtl : TextDirection.ltr,
      child: Scaffold(
        backgroundColor: _pBg,
        body: SafeArea(
          child: ListView(
            padding: const EdgeInsets.all(20),
            children: [
              const SizedBox(height: 8),
              _ProfileAvatar(
                name: name,
                canEdit: isCaptain,
                revision: captainProfile?['updatedAt']?.toString(),
              ),
              const SizedBox(height: 12),
              Text(
                name,
                textAlign: TextAlign.center,
                style: const TextStyle(
                  fontSize: 19,
                  color: Colors.white,
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                email,
                textAlign: TextAlign.center,
                style: const TextStyle(color: _pMuted, fontSize: 13),
              ),
              const SizedBox(height: 6),
              Center(
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 14,
                    vertical: 5,
                  ),
                  decoration: BoxDecoration(
                    color: _pGreen.withValues(alpha: 0.13),
                    borderRadius: BorderRadius.circular(20),
                    border: Border.all(color: _pGreen),
                  ),
                  child: Text(
                    role,
                    style: const TextStyle(
                      color: _pGreen,
                      fontSize: 12,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 22),
              _PTile(
                icon: Icons.person_outline_rounded,
                title: tr(ar: 'بيانات الحساب', en: 'Account details'),
                subtitle: phone.isEmpty
                    ? tr(ar: 'أضف رقم الهاتف', en: 'Add a phone number')
                    : phone,
                onTap: () =>
                    _editProfile(context, ref, name: name, phone: phone),
              ),
              const SizedBox(height: 10),
              _PTile(
                icon: Icons.lock_outline_rounded,
                title: tr(ar: 'كلمة المرور', en: 'Password'),
                subtitle: tr(
                  ar: 'إضافة كلمة مرور أو تغييرها',
                  en: 'Add or change your password',
                ),
                onTap: () => showSetPasswordDialog(context),
              ),
              if (isCaptain) ...[
                const SizedBox(height: 10),
                _PTile(
                  icon: Icons.folder_copy_outlined,
                  title: tr(ar: 'مستنداتي', en: 'My documents'),
                  subtitle: tr(
                    ar: 'عرض مستنداتك ورفع البديل',
                    en: 'View and replace your documents',
                  ),
                  alert: docsNeedAttention,
                  onTap: () => context.push(captainDocumentsRoute),
                ),
                const SizedBox(height: 10),
                _PTile(
                  icon: Icons.history_outlined,
                  title: tr(ar: 'سجل الرحلات', en: 'Trip history'),
                  subtitle: tr(
                    ar: 'كل رحلاتك السابقة',
                    en: 'All your previous trips',
                  ),
                  onTap: () => context.push('/history'),
                ),
              ],
              const SizedBox(height: 10),
              _PTile(
                icon: Icons.notifications_none_rounded,
                title: tr(ar: 'الإشعارات', en: 'Notifications'),
                subtitle: tr(
                  ar: 'عرض تحديثات طلباتك',
                  en: 'View order updates',
                ),
                onTap: () => context.push('/notifications'),
              ),
              const SizedBox(height: 10),
              _PTile(
                icon: Icons.description_outlined,
                title: tr(ar: 'السياسات والشروط', en: 'Policies and terms'),
                subtitle: tr(
                  ar: 'اطلع على الشروط والأحكام',
                  en: 'Read the terms and conditions',
                ),
                onTap: () => _showPolicy(context),
              ),
              const SizedBox(height: 10),
              _PTile(
                icon: Icons.help_outline_rounded,
                title: tr(ar: 'المساعدة والدعم', en: 'Help and support'),
                subtitle: tr(ar: 'تواصل معنا', en: 'Contact us'),
                onTap: () => context.push('/support'),
              ),
              const SizedBox(height: 16),
              const _NotificationDiagnostics(),
              const SizedBox(height: 10),
              const _MapDiagnosticsCard(),
              const SizedBox(height: 20),
              Text(
                tr(ar: 'اللغة', en: 'Language'),
                style: const TextStyle(
                  color: Colors.white,
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: 8),
              ValueListenableBuilder<String>(
                valueListenable: appLanguage,
                builder: (context, language, _) => SegmentedButton<String>(
                  segments: const [
                    ButtonSegment(value: 'ar', label: Text('العربية')),
                    ButtonSegment(value: 'en', label: Text('English')),
                  ],
                  selected: {language},
                  onSelectionChanged: (selection) => setAppLanguage(
                    ref.read(preferencesProvider),
                    selection.first,
                  ),
                ),
              ),
              const SizedBox(height: 20),
              SizedBox(
                height: 50,
                width: double.infinity,
                child: OutlinedButton.icon(
                  onPressed: () => _signOut(context, ref),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: Colors.white,
                    side: const BorderSide(color: _pBorder),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(14),
                    ),
                  ),
                  icon: const Icon(Icons.logout_rounded),
                  label: Text(
                    tr(ar: 'تسجيل الخروج', en: 'Sign out'),
                    style: TextStyle(fontWeight: FontWeight.w700),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Small self-check card: OS notification permission, whether the current
/// device token is stored on the server, and the usual battery-optimization
/// advice for phones that kill background services.
class _NotificationDiagnostics extends ConsumerStatefulWidget {
  const _NotificationDiagnostics();

  @override
  ConsumerState<_NotificationDiagnostics> createState() =>
      _NotificationDiagnosticsState();
}

class _NotificationDiagnosticsState
    extends ConsumerState<_NotificationDiagnostics> {
  AuthorizationStatus? _permission;
  bool? _registered;
  NotificationHealth? _health;
  List<TripAlertEvent> _events = const [];
  bool _loading = true;
  bool _testingAlert = false;
  bool? _testSucceeded;
  String? _testResult;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    if (!kFcmEnabled || kIsWeb) {
      if (mounted) setState(() => _loading = false);
      return;
    }
    if (mounted) setState(() => _loading = true);
    final fcm = ref.read(fcmServiceProvider);
    final permission = await fcm.notificationPermissionStatus();
    final registered = await fcm.isTokenRegisteredOnServer();
    final events = await TripAlertEventLog.recent();
    if (!mounted) return;
    // Stop the spinner before the native probe: a test binding with no platform
    // handler never answers the method channel, and the card must still settle
    // with the checks it already has.
    setState(() {
      _permission = permission;
      _registered = registered;
      _events = events;
      _loading = false;
    });
    final health = await AppSettingsService.notificationHealth();
    if (!mounted) return;
    setState(() => _health = health);
  }

  Future<void> _retryRegistration() async {
    setState(() => _loading = true);
    await ref.read(fcmServiceProvider).registerTokenOnAppOpen();
    await _load();
  }

  /// Runs the exact in-app loop a real offer uses and reports whether the
  /// sound actually started. A server test push is also attempted so the full
  /// FCM → channel path is exercised; it uses the same test order id, so the
  /// loop ignores the duplicate and never rings twice.
  Future<void> _testTripAlert() async {
    if (_testingAlert) return;
    setState(() {
      _testingAlert = true;
      _testResult = null;
      _testSucceeded = null;
    });
    final soundStarted = await tripAlertLoop.start(
      orderId: kTripAlertTestOrderId,
      duration: const Duration(seconds: 30),
    );
    try {
      await ref.read(apiClientProvider).post('/notifications/test-trip-alert');
    } catch (_) {
      // The server push is best-effort; the local loop already verified sound.
    }
    await TripAlertEventLog.record(
      type: 'test',
      context: 'foreground',
      localNotificationShown: false,
      soundStarted: soundStarted,
      failure: soundStarted ? null : 'test_sound_failed',
    );
    final events = await TripAlertEventLog.recent();
    if (!mounted) return;
    setState(() {
      _testingAlert = false;
      _testSucceeded = soundStarted;
      _testResult = soundStarted
          ? tr(ar: 'تم تشغيل الصوت', en: 'Sound started')
          : '${tr(ar: 'فشل', en: 'Failed')}: '
                '${tr(ar: 'تعذر تشغيل الصوت', en: 'could not start sound')}';
      _events = events;
    });
  }

  Future<void> _clearEvents() async {
    await TripAlertEventLog.clear();
    if (!mounted) return;
    setState(() => _events = const []);
  }

  Widget _buildEventRow(TripAlertEvent event) {
    final details = <String>[
      '${_eventTypeLabel(event.type)} · ${_eventContextLabel(event.context)}',
    ];
    if (event.localNotificationShown != null) {
      details.add(
        event.localNotificationShown!
            ? tr(ar: 'إشعار محلي: ظهر', en: 'Local notification: shown')
            : tr(ar: 'إشعار محلي: لم يظهر', en: 'Local notification: none'),
      );
    }
    if (event.soundStarted != null) {
      details.add(
        event.soundStarted!
            ? tr(ar: 'الصوت: بدأ', en: 'Sound: started')
            : tr(ar: 'الصوت: فشل', en: 'Sound: failed'),
      );
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 84,
            child: Text(
              _formatEventTime(event.at),
              style: const TextStyle(color: _pMuted, fontSize: 10),
            ),
          ),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  details.join(' • '),
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 11,
                    height: 1.4,
                  ),
                ),
                if (event.failure != null)
                  Text(
                    event.failure!,
                    style: const TextStyle(
                      color: Color(0xFFFF6B6B),
                      fontSize: 10,
                      height: 1.4,
                    ),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  String get _permissionLabel {
    switch (_permission) {
      case AuthorizationStatus.authorized:
        return tr(ar: 'مسموح', en: 'Allowed');
      case AuthorizationStatus.provisional:
        return tr(ar: 'مسموح مؤقتًا', en: 'Provisional');
      case AuthorizationStatus.denied:
        return tr(ar: 'مرفوض', en: 'Denied');
      case AuthorizationStatus.notDetermined:
        return tr(ar: 'لم يُطلب بعد', en: 'Not requested');
      case null:
        return tr(ar: 'غير متاح', en: 'Unavailable');
    }
  }

  Color get _permissionColor {
    switch (_permission) {
      case AuthorizationStatus.authorized:
      case AuthorizationStatus.provisional:
        return _pGreen;
      case AuthorizationStatus.denied:
        return const Color(0xFFFF6B6B);
      default:
        return _pMuted;
    }
  }

  String get _registeredLabel {
    if (_registered == true) return tr(ar: 'نعم', en: 'Yes');
    if (_registered == false) return tr(ar: 'لا', en: 'No');
    return tr(ar: 'تعذر التحقق', en: 'Could not verify');
  }

  Color get _registeredColor {
    if (_registered == true) return _pGreen;
    if (_registered == false) return const Color(0xFFFF6B6B);
    return _pMuted;
  }

  bool get _canOpenSettings =>
      _permission == AuthorizationStatus.denied ||
      _permission == AuthorizationStatus.notDetermined;

  /// First reason the alert would not reach the captain, or null when every
  /// check passes. Permission and registration are the hard blockers; the OS
  /// checks (channel, DND, battery) are read natively.
  String? get _blockingReason {
    if (_permission == null) return null;
    if (_permission != AuthorizationStatus.authorized &&
        _permission != AuthorizationStatus.provisional) {
      return _permission == AuthorizationStatus.denied
          ? 'permission_denied'
          : 'permission_not_requested';
    }
    if (_registered == false) return 'token_not_registered';
    final health = _health;
    if (health == null) return null;
    return health.blockingReason;
  }

  bool get _healthy =>
      _permission != null && _blockingReason == null && !_loading;

  String get _overallLabel {
    if (_loading) return tr(ar: 'جارٍ الفحص', en: 'Checking');
    if (_permission == null) return tr(ar: 'تعذر الفحص', en: 'Could not check');
    if (_healthy) return tr(ar: 'تعمل', en: 'Working');
    return '${tr(ar: 'لا تعمل', en: 'Not working')}: ${_reasonLabel(_blockingReason)}';
  }

  Color get _overallColor {
    if (_loading || _permission == null) return _pMuted;
    return _healthy ? _pGreen : const Color(0xFFFF6B6B);
  }

  IconData get _overallIcon {
    if (_loading) return Icons.hourglass_empty_rounded;
    return _healthy ? Icons.check_circle_rounded : Icons.error_outline_rounded;
  }

  String _reasonLabel(String? reason) {
    switch (reason) {
      case 'permission_denied':
        return tr(
          ar: 'إذن الإشعارات مرفوض',
          en: 'notification permission denied',
        );
      case 'permission_not_requested':
        return tr(
          ar: 'إذن الإشعارات لم يُطلب بعد',
          en: 'notification permission not requested',
        );
      case 'token_not_registered':
        return tr(
          ar: 'الرمز غير مسجَّل على الخادم',
          en: 'token not registered on the server',
        );
      case 'notifications_disabled':
        return tr(
          ar: 'الإشعارات معطلة من إعدادات الهاتف',
          en: 'notifications disabled in phone settings',
        );
      case 'channel_missing':
        return tr(
          ar: 'قناة تنبيهات الرحلات غير موجودة',
          en: 'trip alert channel missing',
        );
      case 'channel_blocked':
        return tr(
          ar: 'قناة تنبيهات الرحلات محظورة',
          en: 'trip alert channel blocked',
        );
      case 'channel_sound_off':
        return tr(
          ar: 'صوت قناة تنبيهات الرحلات مغلق',
          en: 'trip alert channel sound off',
        );
      case 'dnd_on':
        return tr(ar: 'وضع عدم الإزعاج مفعّل', en: 'Do Not Disturb is on');
      case 'battery_optimization':
        return tr(
          ar: 'تحسين البطارية قد يوقف الإشعارات',
          en: 'battery optimization may stop notifications',
        );
      default:
        return tr(ar: 'سبب غير معروف', en: 'unknown reason');
    }
  }

  String get _channelLabel {
    final health = _health;
    if (health == null) return tr(ar: 'غير متاح', en: 'Unavailable');
    if (!health.channelExists) return tr(ar: 'غير موجودة', en: 'Missing');
    if (health.channelImportance <= 0) {
      return tr(ar: 'محظورة', en: 'Blocked');
    }
    if (!health.channelSound) return tr(ar: 'بلا صوت', en: 'No sound');
    return tr(ar: 'جاهزة', en: 'Ready');
  }

  Color get _channelColor {
    final health = _health;
    if (health == null) return _pMuted;
    return health.channelExists &&
            health.channelImportance > 0 &&
            health.channelSound
        ? _pGreen
        : const Color(0xFFFF6B6B);
  }

  String get _dndLabel {
    final health = _health;
    if (health == null) return tr(ar: 'غير متاح', en: 'Unavailable');
    return health.dnd ? tr(ar: 'مفعّل', en: 'On') : tr(ar: 'متوقف', en: 'Off');
  }

  Color get _dndColor {
    final health = _health;
    if (health == null) return _pMuted;
    return health.dnd ? const Color(0xFFFFB020) : _pGreen;
  }

  String get _batteryLabel {
    final health = _health;
    if (health == null) return tr(ar: 'غير متاح', en: 'Unavailable');
    return health.batteryOptimizationsIgnored
        ? tr(ar: 'غير مقيّد', en: 'Unrestricted')
        : tr(ar: 'قد يوقف الإشعارات', en: 'May stop alerts');
  }

  Color get _batteryColor {
    final health = _health;
    if (health == null) return _pMuted;
    return health.batteryOptimizationsIgnored
        ? _pGreen
        : const Color(0xFFFFB020);
  }

  String _eventTypeLabel(String type) {
    switch (type) {
      case 'trip_alert':
        return tr(ar: 'طلب جديد', en: 'New order');
      case 'trip_cancel':
        return tr(ar: 'إلغاء طلب', en: 'Order cancelled');
      case 'test':
        return tr(ar: 'اختبار', en: 'Test');
      case 'app_update':
        return tr(ar: 'تحديث التطبيق', en: 'App update');
      case 'support_reply':
        return tr(ar: 'رد الدعم', en: 'Support reply');
      case 'captain_status':
        return tr(ar: 'حالة الحساب', en: 'Account status');
      default:
        return type;
    }
  }

  String _eventContextLabel(String context) {
    switch (context) {
      case 'foreground':
        return tr(ar: 'أمام التطبيق', en: 'Foreground');
      case 'background':
        return tr(ar: 'في الخلفية', en: 'Background');
      case 'terminated':
        return tr(ar: 'التطبيق مغلق', en: 'Terminated');
      default:
        return context;
    }
  }

  String _formatEventTime(DateTime at) {
    final local = at.toLocal();
    String two(int value) => value.toString().padLeft(2, '0');
    return '${two(local.day)}/${two(local.month)} '
        '${two(local.hour)}:${two(local.minute)}';
  }

  @override
  Widget build(BuildContext context) {
    if (!kFcmEnabled || kIsWeb) return const SizedBox.shrink();
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: _pCard,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: _pBorder),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.troubleshoot_rounded, color: _pGreen, size: 20),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  tr(ar: 'تشخيص الإشعارات', en: 'Notification diagnostics'),
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 14,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              if (_loading)
                const SizedBox(
                  width: 16,
                  height: 16,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              else
                IconButton(
                  onPressed: _load,
                  visualDensity: VisualDensity.compact,
                  icon: const Icon(
                    Icons.refresh_rounded,
                    color: _pMuted,
                    size: 20,
                  ),
                ),
            ],
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Icon(_overallIcon, color: _overallColor, size: 18),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  _overallLabel,
                  style: TextStyle(
                    color: _overallColor,
                    fontSize: 12,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          _DiagnosticRow(
            label: tr(ar: 'إذن الإشعارات', en: 'Notification permission'),
            value: _permissionLabel,
            color: _permissionColor,
          ),
          const SizedBox(height: 6),
          _DiagnosticRow(
            label: tr(ar: 'الرمز مسجَّل على الخادم', en: 'Token on server'),
            value: _registeredLabel,
            color: _registeredColor,
          ),
          if (_health != null) ...[
            const SizedBox(height: 6),
            _DiagnosticRow(
              label: tr(ar: 'قناة تنبيهات الرحلات', en: 'Trip alert channel'),
              value: _channelLabel,
              color: _channelColor,
            ),
            const SizedBox(height: 6),
            _DiagnosticRow(
              label: tr(ar: 'وضع عدم الإزعاج', en: 'Do Not Disturb'),
              value: _dndLabel,
              color: _dndColor,
            ),
            const SizedBox(height: 6),
            _DiagnosticRow(
              label: tr(ar: 'تحسين البطارية', en: 'Battery optimization'),
              value: _batteryLabel,
              color: _batteryColor,
            ),
          ],
          if (_canOpenSettings) ...[
            const SizedBox(height: 4),
            TextButton.icon(
              onPressed: AppSettingsService.openAppSettings,
              icon: const Icon(Icons.settings_rounded, size: 18),
              label: Text(
                tr(ar: 'فتح إعدادات التطبيق', en: 'Open app settings'),
              ),
            ),
          ],
          if (_registered == false) ...[
            const SizedBox(height: 4),
            TextButton.icon(
              onPressed: _loading ? null : _retryRegistration,
              icon: const Icon(Icons.sync_rounded, size: 18),
              label: Text(
                tr(ar: 'إعادة تسجيل الرمز', en: 'Register token again'),
              ),
            ),
          ],
          if (ref.read(sessionProvider)?['role']?.toString().toUpperCase() ==
              'CAPTAIN') ...[
            const SizedBox(height: 4),
            FilledButton.icon(
              onPressed: _testingAlert ? null : _testTripAlert,
              icon: _testingAlert
                  ? const SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.notifications_active_rounded, size: 18),
              label: Text(tr(ar: 'اختبار تنبيه الرحلة', en: 'Test trip alert')),
            ),
            if (_testResult != null) ...[
              const SizedBox(height: 6),
              Text(
                _testResult!,
                style: TextStyle(
                  color: _testSucceeded == true
                      ? _pGreen
                      : const Color(0xFFFF6B6B),
                  fontSize: 12,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ],
          ],
          const SizedBox(height: 12),
          const Divider(color: _pBorder, height: 1),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: Text(
                  tr(ar: 'آخر أحداث الإشعارات', en: 'Recent alert events'),
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 12,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              if (_events.isNotEmpty)
                TextButton(
                  onPressed: _clearEvents,
                  style: TextButton.styleFrom(
                    foregroundColor: _pMuted,
                    visualDensity: VisualDensity.compact,
                  ),
                  child: Text(
                    tr(ar: 'مسح', en: 'Clear'),
                    style: const TextStyle(fontSize: 11),
                  ),
                ),
            ],
          ),
          if (_events.isEmpty)
            Text(
              tr(
                ar: 'لا توجد أحداث بعد. سيظهر هنا آخر ١٠ تنبيهات.',
                en: 'No events yet. The last 10 alerts will appear here.',
              ),
              style: const TextStyle(color: _pMuted, fontSize: 11, height: 1.5),
            )
          else
            ..._events.map(_buildEventRow),
          const SizedBox(height: 8),
          Text(
            tr(
              ar: 'إذا توقفت الإشعارات عند إغلاق التطبيق، فعّل التشغيل التلقائي وأوقف تحسين البطارية لهذا التطبيق من إعدادات الهاتف (خصوصًا Xiaomi وHuawei وOppo وSamsung).',
              en: 'If notifications stop when the app is closed, enable autostart and disable battery optimization for this app in the phone settings (especially Xiaomi, Huawei, Oppo and Samsung).',
            ),
            style: const TextStyle(color: _pMuted, fontSize: 11, height: 1.5),
          ),
        ],
      ),
    );
  }
}

class _MapDiagnosticsCard extends StatefulWidget {
  const _MapDiagnosticsCard();

  @override
  State<_MapDiagnosticsCard> createState() => _MapDiagnosticsCardState();
}

/// General map health card: the last map/tile/route/location breadcrumbs.
///
/// It deliberately shows no coordinate, order id or token — only a category,
/// a short message, an optional sanitized stack and the time — so it can be
/// shared for support safely.
class _MapDiagnosticsCardState extends State<_MapDiagnosticsCard> {
  List<MapDiagnosticEvent> _events = const [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    if (mounted) setState(() => _loading = true);
    final events = await MapDiagnostics.recent();
    if (!mounted) return;
    setState(() {
      _events = events;
      _loading = false;
    });
  }

  Future<void> _clear() async {
    await MapDiagnostics.clear();
    await _load();
  }

  String _label(MapDiagnosticEvent event) => switch (event.message) {
    'tile_load_failed' => tr(
      ar: 'فشل تحميل بلاطة الخريطة',
      en: 'Map tile failed',
    ),
    'map_move_failed' => tr(ar: 'فشل تحريك الخريطة', en: 'Map move failed'),
    'map_fit_failed' => tr(ar: 'فشل ضبط الخريطة', en: 'Map fit failed'),
    'map_render_failed' => tr(ar: 'فشل عرض الخريطة', en: 'Map render failed'),
    'framework_error' => tr(ar: 'خطأ في الواجهة', en: 'UI error'),
    'uncaught_async_error' => tr(ar: 'خطأ غير معالج', en: 'Uncaught error'),
    'uncaught_platform_error' => tr(ar: 'خطأ من النظام', en: 'Platform error'),
    'tracking_route_failed' => tr(
      ar: 'فشل مسار التتبع',
      en: 'Tracking route failed',
    ),
    'offer_route_failed' => tr(ar: 'فشل مسار العرض', en: 'Offer route failed'),
    'trip_eta_failed' => tr(ar: 'فشل حساب الوصول', en: 'ETA failed'),
    'captain_location_unavailable' => tr(
      ar: 'الموقع غير متاح',
      en: 'Location unavailable',
    ),
    _ => event.message,
  };

  String _time(DateTime at) {
    final local = at.toLocal();
    String two(int value) => value.toString().padLeft(2, '0');
    return '${two(local.day)}/${two(local.month)} '
        '${two(local.hour)}:${two(local.minute)}';
  }

  @override
  Widget build(BuildContext context) {
    // The card is most useful on client/captain devices; hide it on web.
    if (kIsWeb) return const SizedBox.shrink();
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: _pCard,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: _pBorder),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.map_outlined, color: _pGreen, size: 20),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  tr(ar: 'تشخيص الخرائط', en: 'Map diagnostics'),
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 14,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              if (_loading)
                const SizedBox(
                  width: 16,
                  height: 16,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              else
                IconButton(
                  onPressed: _load,
                  visualDensity: VisualDensity.compact,
                  tooltip: tr(ar: 'تحديث', en: 'Refresh'),
                  icon: const Icon(
                    Icons.refresh_rounded,
                    color: _pMuted,
                    size: 20,
                  ),
                ),
            ],
          ),
          const SizedBox(height: 6),
          if (_events.isEmpty)
            Text(
              tr(
                ar: 'لا توجد أخطاء خرائط مسجلة. يُحفظ آخر ٢٠ حدثًا هنا.',
                en: 'No map errors recorded. The last 20 events are kept here.',
              ),
              style: const TextStyle(color: _pMuted, fontSize: 11, height: 1.5),
            )
          else ...[
            for (final event in _events.take(8))
              Padding(
                padding: const EdgeInsets.only(bottom: 6),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(
                      event.error == null
                          ? Icons.info_outline_rounded
                          : Icons.error_outline_rounded,
                      color: event.error == null
                          ? _pMuted
                          : const Color(0xFFFFB020),
                      size: 16,
                    ),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            _label(event),
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 12,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          if (event.error != null)
                            Text(
                              event.error!,
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                color: _pMuted,
                                fontSize: 10.5,
                                height: 1.4,
                              ),
                            ),
                          if (event.stack != null)
                            Text(
                              event.stack!,
                              maxLines: 5,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                color: _pMuted,
                                fontSize: 9.5,
                                height: 1.3,
                                fontFamily: 'monospace',
                              ),
                            ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 6),
                    Text(
                      _time(event.at),
                      style: const TextStyle(color: _pMuted, fontSize: 10),
                    ),
                  ],
                ),
              ),
            if (_events.length > 8)
              Text(
                tr(
                  ar: 'ويُحفظ آخر ٢٠ حدثًا على الجهاز.',
                  en: 'The last 20 events are kept on the device.',
                ),
                style: const TextStyle(color: _pMuted, fontSize: 10.5),
              ),
          ],
          const SizedBox(height: 4),
          TextButton(
            onPressed: _loading ? null : _clear,
            style: TextButton.styleFrom(
              foregroundColor: _pMuted,
              visualDensity: VisualDensity.compact,
            ),
            child: Text(
              tr(ar: 'مسح السجل', en: 'Clear history'),
              style: const TextStyle(fontSize: 11),
            ),
          ),
        ],
      ),
    );
  }
}

class _DiagnosticRow extends StatelessWidget {
  const _DiagnosticRow({
    required this.label,
    required this.value,
    required this.color,
  });

  final String label;
  final String value;
  final Color color;

  @override
  Widget build(BuildContext context) => Row(
    children: [
      Expanded(
        child: Text(
          label,
          style: const TextStyle(color: _pMuted, fontSize: 12),
        ),
      ),
      Text(
        value,
        style: TextStyle(
          color: color,
          fontSize: 12,
          fontWeight: FontWeight.w800,
        ),
      ),
    ],
  );
}

class _EditProfileDialog extends StatefulWidget {
  const _EditProfileDialog({required this.name, required this.phone});

  final String name;
  final String phone;

  @override
  State<_EditProfileDialog> createState() => _EditProfileDialogState();
}

class _EditProfileDialogState extends State<_EditProfileDialog> {
  final _formKey = GlobalKey<FormState>();
  late final _nameController = TextEditingController(text: widget.name);
  late final _phoneController = TextEditingController(text: widget.phone);

  @override
  void dispose() {
    _nameController.dispose();
    _phoneController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    backgroundColor: _pCard,
    title: Text(
      tr(ar: 'تعديل بيانات الحساب', en: 'Edit account details'),
      style: TextStyle(color: Colors.white, fontWeight: FontWeight.w800),
    ),
    content: Form(
      key: _formKey,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          TextFormField(
            controller: _nameController,
            decoration: InputDecoration(
              labelText: tr(ar: 'الاسم', en: 'Name'),
            ),
            validator: (value) => (value?.trim().length ?? 0) < 2
                ? tr(
                    ar: 'اكتب اسمًا من حرفين على الأقل',
                    en: 'Enter at least 2 characters',
                  )
                : null,
          ),
          TextFormField(
            controller: _phoneController,
            keyboardType: TextInputType.phone,
            decoration: InputDecoration(
              labelText: tr(ar: 'رقم الهاتف', en: 'Phone number'),
            ),
            validator: (value) {
              final phone = value?.trim() ?? '';
              if (phone.isEmpty) return null;
              return isValidEgyptianPhone(phone)
                  ? null
                  : tr(
                      ar: 'أدخل رقم هاتف مصري صحيح (مثال: 01012345678)',
                      en: 'Enter a valid Egyptian phone (e.g. 01012345678)',
                    );
            },
          ),
        ],
      ),
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: Text(tr(ar: 'إلغاء', en: 'Cancel')),
      ),
      FilledButton(
        onPressed: () {
          if (!_formKey.currentState!.validate()) return;
          final phone = _phoneController.text.trim();
          Navigator.pop(context, {
            'name': _nameController.text.trim(),
            'phone': phone.isEmpty ? null : phone,
          });
        },
        child: Text(tr(ar: 'حفظ', en: 'Save')),
      ),
    ],
  );
}

class _PTile extends StatelessWidget {
  const _PTile({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.onTap,
    this.alert = false,
  });
  final IconData icon;
  final String title;
  final String subtitle;
  final VoidCallback? onTap;
  final bool alert;
  @override
  Widget build(BuildContext context) => Material(
    color: _pCard,
    borderRadius: BorderRadius.circular(16),
    child: InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(16),
      child: Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: _pBorder),
        ),
        child: Row(
          children: [
            Container(
              width: 44,
              height: 44,
              decoration: BoxDecoration(
                color: _pGreen.withValues(alpha: 0.13),
                borderRadius: BorderRadius.circular(13),
              ),
              child: Icon(icon, color: _pGreen, size: 24),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 14,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  const SizedBox(height: 3),
                  Text(
                    subtitle,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(color: _pMuted, fontSize: 12),
                  ),
                ],
              ),
            ),
            if (alert)
              Container(
                width: 10,
                height: 10,
                margin: const EdgeInsets.only(right: 8),
                decoration: BoxDecoration(
                  color: const Color(0xFFFF6B6B),
                  shape: BoxShape.circle,
                  border: Border.all(color: _pCard, width: 1.5),
                ),
              ),
            if (onTap != null)
              Icon(
                deviceIsArabic()
                    ? Icons.arrow_back_ios_new_rounded
                    : Icons.arrow_forward_ios_rounded,
                color: _pMuted,
                size: 16,
              ),
          ],
        ),
      ),
    ),
  );
}

/// Captain profile photo: the `profile-photo` document rendered as an avatar.
///
/// The image is downloaded as authenticated bytes and kept in memory only; it
/// is never cached on disk. When it cannot be loaded (missing document, offline
/// or a storage outage) the captain's name initial is shown instead. Tapping a
/// captain avatar opens the same image picker/upload flow as the documents
/// screen, restricted to JPG/PNG.
class _ProfileAvatar extends ConsumerStatefulWidget {
  const _ProfileAvatar({
    required this.name,
    required this.canEdit,
    this.revision,
  });

  final String name;
  final bool canEdit;

  /// Changes whenever the captain profile is written (for example after a
  /// profile-photo re-upload from the documents screen), so a cached image is
  /// re-downloaded instead of staying stale.
  final String? revision;

  @override
  ConsumerState<_ProfileAvatar> createState() => _ProfileAvatarState();
}

class _ProfileAvatarState extends ConsumerState<_ProfileAvatar> {
  Uint8List? _bytes;
  bool _uploading = false;

  @override
  void initState() {
    super.initState();
    if (widget.canEdit) _load();
  }

  @override
  void didUpdateWidget(covariant _ProfileAvatar oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.canEdit &&
        (!oldWidget.canEdit || oldWidget.revision != widget.revision)) {
      _load();
    }
  }

  Future<void> _load() async {
    try {
      final bytes = await ref
          .read(apiClientProvider)
          .getBytes('/captains/me/documents/profile-photo');
      if (!mounted) return;
      setState(() => _bytes = isImageBytes(bytes) ? bytes : null);
    } catch (_) {
      // No photo yet, offline, or the file is gone: keep the initial.
    }
  }

  Future<void> _pickAndUpload() async {
    if (_uploading) return;
    final source = await showModalBottomSheet<DocumentSource>(
      context: context,
      backgroundColor: _pCard,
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
                  color: _pGreen,
                ),
                title: Text(
                  tr(ar: 'التقاط صورة', en: 'Take a photo'),
                  style: const TextStyle(color: Colors.white),
                ),
                onTap: () => Navigator.pop(sheetContext, DocumentSource.camera),
              ),
            ListTile(
              leading: const Icon(Icons.photo_library_outlined, color: _pGreen),
              title: Text(
                tr(ar: 'اختيار من المعرض', en: 'Choose from gallery'),
                style: const TextStyle(color: Colors.white),
              ),
              onTap: () => Navigator.pop(sheetContext, DocumentSource.gallery),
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
        imagesOnly: true,
        onError: (error) => _snack(_pickErrorMessage(error)),
      );
    } catch (_) {
      if (mounted) {
        _snack(
          tr(
            ar: 'تعذر قراءة الصورة المحددة.',
            en: 'Could not read the selected image.',
          ),
        );
      }
      return;
    }
    if (picked == null || !mounted) return;

    setState(() => _uploading = true);
    try {
      await ref
          .read(apiClientProvider)
          .uploadFile(
            '/captains/documents/profile-photo',
            picked.bytes,
            picked.name,
          );
      if (!mounted) return;
      ref.invalidate(captainProfileProvider);
      await _load();
      if (mounted) {
        _snack(
          tr(ar: 'تم تحديث الصورة الشخصية.', en: 'Profile photo updated.'),
        );
      }
    } catch (error) {
      if (mounted) _snack(captainDocumentErrorMessage(error));
    } finally {
      if (mounted) setState(() => _uploading = false);
    }
  }

  String _pickErrorMessage(DocumentPickError error) => switch (error) {
    DocumentPickError.unsupportedType => tr(
      ar: 'اختر صورة JPG أو PNG.',
      en: 'Choose a JPG or PNG image.',
    ),
    DocumentPickError.tooLarge => tr(
      ar: 'حجم الصورة أكبر من 8 ميجابايت.',
      en: 'The image is larger than 8MB.',
    ),
    DocumentPickError.unreadable => tr(
      ar: 'تعذر قراءة الصورة المحددة.',
      en: 'Could not read the selected image.',
    ),
  };

  void _snack(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(message)));
  }

  @override
  Widget build(BuildContext context) {
    final bytes = _bytes;
    final trimmed = widget.name.trim();
    final initial = trimmed.isEmpty
        ? '؟'
        : trimmed.characters.first.toUpperCase();
    return Semantics(
      button: widget.canEdit,
      label: tr(ar: 'الصورة الشخصية', en: 'Profile photo'),
      child: GestureDetector(
        onTap: widget.canEdit && !_uploading ? _pickAndUpload : null,
        child: Stack(
          alignment: AlignmentDirectional.bottomEnd,
          children: [
            CircleAvatar(
              radius: 34,
              backgroundColor: _pCard,
              child: ClipOval(
                child: bytes != null
                    ? Image.memory(
                        bytes,
                        width: 68,
                        height: 68,
                        fit: BoxFit.cover,
                        cacheWidth: 204,
                        // A corrupted/unknown image falls back to the initial.
                        errorBuilder: (_, _, _) => _initial(initial),
                      )
                    : _initial(initial),
              ),
            ),
            if (widget.canEdit)
              Container(
                padding: const EdgeInsets.all(4),
                decoration: BoxDecoration(
                  color: _pGreen,
                  shape: BoxShape.circle,
                  border: Border.all(color: _pBg, width: 2),
                ),
                child: _uploading
                    ? const SizedBox(
                        width: 12,
                        height: 12,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: _pBg,
                        ),
                      )
                    : const Icon(
                        Icons.camera_alt_rounded,
                        size: 12,
                        color: _pBg,
                      ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _initial(String initial) => Text(
    initial,
    style: const TextStyle(
      color: _pGreen,
      fontSize: 26,
      fontWeight: FontWeight.w800,
    ),
  );
}

/// Bottom sheet showing GET /policies/TERMS_CLIENT with loading/error states.
class _PolicySheet extends ConsumerStatefulWidget {
  const _PolicySheet();
  @override
  ConsumerState<_PolicySheet> createState() => _PolicySheetState();
}

class _PolicySheetState extends ConsumerState<_PolicySheet> {
  Map<String, dynamic>? _policy;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final policy = await ref
          .read(apiClientProvider)
          .getMap('/policies/TERMS_CLIENT');
      if (mounted) {
        setState(() {
          _policy = policy;
          _error = null;
        });
      }
    } catch (error) {
      if (mounted) setState(() => _error = ApiClient.errorMessage(error));
    }
  }

  @override
  Widget build(BuildContext context) {
    final policy = _policy;
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 14, 20, 24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Center(
              child: Container(
                width: 40,
                height: 4,
                decoration: BoxDecoration(
                  color: _pBorder,
                  borderRadius: BorderRadius.circular(2),
                ),
              ),
            ),
            const SizedBox(height: 14),
            if (policy == null && _error == null)
              const Center(
                child: Padding(
                  padding: EdgeInsets.symmetric(vertical: 20),
                  child: CircularProgressIndicator(color: _pGreen),
                ),
              )
            else if (policy == null)
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'تعذر تحميل السياسة',
                    style: TextStyle(
                      color: Colors.white,
                      fontSize: 16,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    '$_error',
                    style: const TextStyle(color: _pMuted, fontSize: 13),
                  ),
                  const SizedBox(height: 12),
                  ElevatedButton.icon(
                    onPressed: _load,
                    style: ElevatedButton.styleFrom(
                      backgroundColor: _pGreen,
                      foregroundColor: _pBg,
                    ),
                    icon: const Icon(Icons.refresh_rounded, size: 18),
                    label: const Text('إعادة المحاولة'),
                  ),
                ],
              )
            else ...[
              Text(
                '${policy['title'] ?? 'شروط الاستخدام'}',
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 17,
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: 8),
              Text(
                '${policy['text'] ?? ''}',
                style: const TextStyle(
                  color: _pMuted,
                  fontSize: 14,
                  height: 1.7,
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
