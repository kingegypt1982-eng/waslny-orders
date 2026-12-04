import 'dart:convert';

import 'package:firebase_messaging/firebase_messaging.dart'
    show AuthorizationStatus;
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/api_client.dart';
import '../core/app_settings_service.dart';
import '../core/fcm_service.dart';
import '../core/texts.dart';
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
              CircleAvatar(
                radius: 34,
                backgroundColor: _pCard,
                child: Text(
                  name.isEmpty ? '؟' : name.characters.first,
                  style: const TextStyle(
                    color: _pGreen,
                    fontSize: 26,
                    fontWeight: FontWeight.w800,
                  ),
                ),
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
              if (user['role']?.toString() == 'CAPTAIN') ...[
                const SizedBox(height: 10),
                _PTile(
                  icon: Icons.history_outlined,
                  title: 'سجل الرحلات',
                  subtitle: 'كل رحلاتك السابقة',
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
  bool _loading = true;
  bool _testingAlert = false;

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
    if (!mounted) return;
    setState(() {
      _permission = permission;
      _registered = registered;
      _loading = false;
    });
  }

  Future<void> _retryRegistration() async {
    setState(() => _loading = true);
    await ref.read(fcmServiceProvider).registerTokenOnAppOpen();
    await _load();
  }

  /// Sends a real test push through the API so the captain can verify the
  /// trip-alert channel/sound. If the server cannot send (no token, FCM off),
  /// the in-app sound and vibration still run as a local check.
  Future<void> _testTripAlert() async {
    if (_testingAlert) return;
    setState(() => _testingAlert = true);
    var sent = false;
    try {
      final result = await ref
          .read(apiClientProvider)
          .post('/notifications/test-trip-alert');
      sent = result['sent'] == true;
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(ApiClient.errorMessage(error))));
      }
    }
    if (!sent) {
      // Exercise the same repeating loop the offer card drives, for the same
      // offer window, so the diagnostics button verifies repetition too.
      await tripAlertLoop.start(
        orderId: kTripAlertTestOrderId,
        duration: const Duration(seconds: 30),
      );
    }
    if (!mounted) return;
    setState(() => _testingAlert = false);
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          sent
              ? tr(
                  ar: 'تم إرسال تنبيه تجريبي. تحقق من الصوت والاهتزاز.',
                  en: 'Test alert sent. Check sound and vibration.',
                )
              : tr(
                  ar: 'تعذر إرسال إشعار تجريبي؛ شغّلنا التنبيه داخل التطبيق فقط.',
                  en: 'Could not send a test push; the in-app alert was played.',
                ),
        ),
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
          const SizedBox(height: 6),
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
          ],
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
  });
  final IconData icon;
  final String title;
  final String subtitle;
  final VoidCallback? onTap;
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
