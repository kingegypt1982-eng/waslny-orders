import 'package:flutter/foundation.dart' show defaultTargetPlatform, kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:package_info_plus/package_info_plus.dart';

import 'api_client.dart';
import 'texts.dart';
import 'url_opener.dart';

/// Release metadata returned by the public GET /app/version endpoint.
class AppVersionInfo {
  const AppVersionInfo({
    required this.latestVersion,
    required this.minimumVersion,
    required this.downloadUrl,
    required this.releaseNotes,
    required this.updateAvailable,
    required this.updateRequired,
    required this.forceUpdateDisabled,
  });

  factory AppVersionInfo.fromJson(Map<String, dynamic> json) {
    return AppVersionInfo(
      latestVersion: json['latestVersion']?.toString() ?? '',
      minimumVersion: json['minimumVersion']?.toString() ?? '',
      downloadUrl: json['downloadUrl']?.toString(),
      releaseNotes: json['releaseNotes']?.toString(),
      updateAvailable: json['updateAvailable'] == true,
      updateRequired: json['updateRequired'] == true,
      forceUpdateDisabled: json['forceUpdateDisabled'] == true,
    );
  }

  final String latestVersion;
  final String minimumVersion;
  final String? downloadUrl;
  final String? releaseNotes;
  final bool updateAvailable;
  final bool updateRequired;
  final bool forceUpdateDisabled;
}

enum AppUpdatePrompt { none, optional, forced }

/// Compares release strings such as `1.0.2`, `v1.2` and `1.0.2+4`.
/// Build metadata and pre-release suffixes are ignored.
int compareAppVersions(String a, String b) {
  List<int> parts(String value) {
    final release = value
        .trim()
        .replaceFirst(RegExp(r'^[vV]'), '')
        .split('+')
        .first
        .split('-')
        .first;
    return release.split('.').map((part) {
      final parsed = int.tryParse(part);
      return parsed ?? 0;
    }).toList();
  }

  final left = parts(a);
  final right = parts(b);
  final length = left.length > right.length ? left.length : right.length;
  for (var index = 0; index < length; index++) {
    final l = index < left.length ? left[index] : 0;
    final r = index < right.length ? right[index] : 0;
    if (l != r) return l < r ? -1 : 1;
  }
  return 0;
}

/// A download link is only safe when it is HTTPS and points at a real host.
/// The server additionally enforces APP_DOWNLOAD_ALLOWED_HOSTS.
bool isSafeDownloadUrl(String? value) {
  final raw = value?.trim() ?? '';
  if (raw.isEmpty) return false;
  final uri = Uri.tryParse(raw);
  if (uri == null || uri.scheme.toLowerCase() != 'https') return false;
  if (uri.host.isEmpty || uri.userInfo.isNotEmpty) return false;
  const loopback = {'localhost', '127.0.0.1', '::1'};
  return !loopback.contains(uri.host.toLowerCase());
}

/// Decides whether the app should show the update dialog.
///
/// A missing response (network failure) always means [AppUpdatePrompt.none]:
/// an update check must never block the app. The forced dialog is shown only
/// when the installed version is below `minimumVersion` and the download URL
/// is safe; the server-side kill switch turns it into an optional prompt.
AppUpdatePrompt decideAppUpdate({
  required String currentVersion,
  required AppVersionInfo? info,
  String? dismissedVersion,
}) {
  if (info == null) return AppUpdatePrompt.none;
  if (!isSafeDownloadUrl(info.downloadUrl)) return AppUpdatePrompt.none;

  final belowLatest =
      compareAppVersions(currentVersion, info.latestVersion) < 0;
  if (!belowLatest) return AppUpdatePrompt.none;

  final belowMinimum =
      compareAppVersions(currentVersion, info.minimumVersion) < 0;
  if (!info.forceUpdateDisabled && belowMinimum) return AppUpdatePrompt.forced;

  if (dismissedVersion != null &&
      dismissedVersion.trim().isNotEmpty &&
      compareAppVersions(dismissedVersion, info.latestVersion) == 0) {
    return AppUpdatePrompt.none;
  }
  return AppUpdatePrompt.optional;
}

/// Reads the installed app version. Overridable so widget tests can avoid the
/// `package_info_plus` platform channel, which never answers in a test binding.
typedef CurrentVersionReader = Future<String> Function();

Future<String> _installedVersion() async {
  try {
    final info = await PackageInfo.fromPlatform().timeout(
      const Duration(seconds: 3),
    );
    if (info.version.trim().isNotEmpty) return info.version.trim();
  } catch (_) {
    // Fall through to the compile-time default below.
  }
  return const String.fromEnvironment('APP_VERSION', defaultValue: '1.0.2');
}

final currentVersionReaderProvider = Provider<CurrentVersionReader>(
  (ref) => _installedVersion,
);

final appUpdateServiceProvider = Provider<AppUpdateService>(
  (ref) => AppUpdateService(ref),
);

class AppUpdateService {
  AppUpdateService(this._ref);

  final Ref _ref;
  bool _checking = false;
  DateTime? _lastCheckAt;
  static const _dismissedKey = 'app_update_dismissed_version';

  /// Checks the server and shows the dialog when needed. All failures are
  /// swallowed so a broken update check can never block startup or a tap.
  Future<void> checkAndPrompt(
    BuildContext? context, {
    bool ignoreDismissed = false,
  }) async {
    if (context == null || _checking) return;
    _checking = true;
    try {
      // Startup and resume are throttled; an explicit notification tap is not.
      if (!ignoreDismissed &&
          _lastCheckAt != null &&
          DateTime.now().difference(_lastCheckAt!) <
              const Duration(minutes: 5)) {
        return;
      }
      _lastCheckAt = DateTime.now();
      final current = await currentVersion();
      final info = await _fetch(current);
      final dismissed = ignoreDismissed
          ? null
          : _ref.read(preferencesProvider).getString(_dismissedKey);
      final prompt = decideAppUpdate(
        currentVersion: current,
        info: info,
        dismissedVersion: dismissed,
      );
      if (prompt == AppUpdatePrompt.none || !context.mounted) return;
      await _show(context, info!, prompt);
    } catch (_) {
      // Fail open: update checks are best-effort only.
    } finally {
      _checking = false;
    }
  }

  /// Shows the update dialog from an APP_UPDATE push. The notification carries
  /// the admin's download URL, so prefer it over a fresh settings fetch; if the
  /// payload has no safe URL, fall back to the normal server check.
  Future<void> showFromNotification(
    BuildContext? context, {
    String? version,
    String? downloadUrl,
  }) async {
    if (context == null || !context.mounted) return;
    final url = downloadUrl?.trim() ?? '';
    if (!isSafeDownloadUrl(url)) {
      await checkAndPrompt(context, ignoreDismissed: true);
      return;
    }
    // A broadcast can be tapped on a device that already installed that build
    // (or a newer one). The installed version is authoritative: never nag the
    // user to download an update they already have.
    final targetVersion = version?.trim() ?? '';
    if (targetVersion.isNotEmpty &&
        compareAppVersions(await currentVersion(), targetVersion) >= 0) {
      return;
    }
    if (!context.mounted) return;
    final info = AppVersionInfo(
      latestVersion: version?.trim() ?? '',
      minimumVersion: '',
      downloadUrl: url,
      releaseNotes: null,
      updateAvailable: true,
      updateRequired: false,
      forceUpdateDisabled: true,
    );
    await _show(context, info, AppUpdatePrompt.optional);
  }

  Future<String> currentVersion() => _ref.read(currentVersionReaderProvider)();

  Future<AppVersionInfo?> _fetch(String current) async {
    try {
      final platform = kIsWeb ? 'web' : defaultTargetPlatform.name;
      final data = await _ref
          .read(apiClientProvider)
          .getMap(
            '/app/version',
            query: {'version': current, 'platform': platform},
          )
          .timeout(const Duration(seconds: 8));
      return AppVersionInfo.fromJson(data);
    } catch (_) {
      return null;
    }
  }

  Future<void> _show(
    BuildContext context,
    AppVersionInfo info,
    AppUpdatePrompt prompt,
  ) async {
    final forced = prompt == AppUpdatePrompt.forced;
    final rawDownloadUrl = info.downloadUrl?.trim() ?? '';
    final downloadUrl = Uri.tryParse(rawDownloadUrl);
    if (downloadUrl == null) return;

    await showDialog<void>(
      context: context,
      barrierDismissible: !forced,
      builder: (dialogContext) {
        var opening = false;
        var openFailed = false;
        return PopScope(
          canPop: !forced,
          child: StatefulBuilder(
            builder: (context, setState) {
              final notes = info.releaseNotes?.trim() ?? '';
              final version = info.latestVersion.trim();
              return AlertDialog(
                title: Text(
                  forced
                      ? tr(ar: 'تحديث مطلوب', en: 'Update required')
                      : tr(ar: 'تحديث متاح', en: 'Update available'),
                  style: const TextStyle(fontWeight: FontWeight.w800),
                ),
                content: SingleChildScrollView(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        version.isEmpty
                            ? tr(
                                ar: 'يتوفر إصدار جديد من التطبيق الآن.',
                                en: 'A new version of the app is available now.',
                              )
                            : tr(
                                ar: 'الإصدار $version متاح الآن.',
                                en: 'Version $version is available now.',
                              ),
                      ),
                      if (notes.isNotEmpty) ...[
                        const SizedBox(height: 10),
                        Text(notes),
                      ],
                      const SizedBox(height: 12),
                      Text(
                        forced
                            ? tr(
                                ar: 'يجب تحديث التطبيق للمتابعة. لن تفقد بياناتك أو رحلاتك الحالية.',
                                en: 'Please update the app to continue. Your data and current trips are safe.',
                              )
                            : tr(
                                ar: 'ننصح بالتحديث للحصول على آخر التحسينات والإصلاحات.',
                                en: 'Updating gives you the latest improvements and fixes.',
                              ),
                      ),
                      const SizedBox(height: 12),
                      Text(
                        tr(
                          ar: 'إذا لم يفتح المتصفح: انسخ الرابط وافتحه يدويًا، ثم اسمح بالتثبيت من هذا المصدر عند ظهور الطلب.',
                          en: 'If the browser does not open: copy the link, open it manually, then allow installing from this source when prompted.',
                        ),
                        style: const TextStyle(fontSize: 12, height: 1.5),
                      ),
                      if (openFailed) ...[
                        const SizedBox(height: 8),
                        Text(
                          tr(
                            ar: 'تعذر فتح رابط التحميل تلقائيًا. انسخ الرابط وافتحه في المتصفح.',
                            en: 'The download link could not be opened automatically. Copy it and open it in the browser.',
                          ),
                          style: TextStyle(
                            fontSize: 12,
                            height: 1.5,
                            color: Theme.of(context).colorScheme.error,
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
                actions: [
                  if (openFailed)
                    TextButton.icon(
                      onPressed: () async {
                        await Clipboard.setData(
                          ClipboardData(text: rawDownloadUrl),
                        );
                        if (!dialogContext.mounted) return;
                        ScaffoldMessenger.maybeOf(dialogContext)?.showSnackBar(
                          SnackBar(
                            content: Text(
                              tr(
                                ar: 'تم نسخ رابط التحميل.',
                                en: 'Download link copied.',
                              ),
                            ),
                          ),
                        );
                      },
                      icon: const Icon(Icons.copy_rounded, size: 18),
                      label: Text(tr(ar: 'نسخ الرابط', en: 'Copy link')),
                    ),
                  if (!forced)
                    TextButton(
                      onPressed: () async {
                        await _ref
                            .read(preferencesProvider)
                            .setString(_dismissedKey, info.latestVersion);
                        if (dialogContext.mounted) {
                          Navigator.of(dialogContext).pop();
                        }
                      },
                      child: Text(tr(ar: 'لاحقاً', en: 'Later')),
                    ),
                  FilledButton(
                    onPressed: opening
                        ? null
                        : () async {
                            setState(() {
                              opening = true;
                              openFailed = false;
                            });
                            final opened = await _ref.read(urlOpenerProvider)(
                              downloadUrl,
                            );
                            if (!context.mounted) return;
                            setState(() {
                              opening = false;
                              openFailed = !opened;
                            });
                            if (!opened) {
                              ScaffoldMessenger.maybeOf(context)?.showSnackBar(
                                SnackBar(
                                  content: Text(
                                    tr(
                                      ar: 'تعذر فتح رابط التحميل. يمكنك نسخ الرابط وفتحه يدويًا.',
                                      en: 'Could not open the download link. You can copy it and open it manually.',
                                    ),
                                  ),
                                ),
                              );
                            }
                          },
                    child: Text(tr(ar: 'تحميل التحديث', en: 'Download update')),
                  ),
                ],
              );
            },
          ),
        );
      },
    );
  }
}
