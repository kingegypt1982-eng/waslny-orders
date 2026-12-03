import 'package:flutter_test/flutter_test.dart';
import 'package:wasalny_orders/core/app_update.dart';

AppVersionInfo info({
  String latest = '1.0.3',
  String minimum = '1.0.1',
  String? downloadUrl = 'https://files.supabase.co/app.apk',
  bool forceUpdateDisabled = false,
}) {
  return AppVersionInfo(
    latestVersion: latest,
    minimumVersion: minimum,
    downloadUrl: downloadUrl,
    releaseNotes: null,
    updateAvailable: true,
    updateRequired: !forceUpdateDisabled,
    forceUpdateDisabled: forceUpdateDisabled,
  );
}

void main() {
  test('compares numeric version segments, not strings', () {
    expect(compareAppVersions('1.0.2', '1.0.10'), lessThan(0));
    expect(compareAppVersions('1.10.0', '1.9.9'), greaterThan(0));
    expect(compareAppVersions('v1.0.2+4', '1.0.2'), 0);
  });

  test('only HTTPS links with a real host are safe', () {
    expect(isSafeDownloadUrl('https://files.supabase.co/app.apk'), isTrue);
    expect(isSafeDownloadUrl('http://files.supabase.co/app.apk'), isFalse);
    expect(isSafeDownloadUrl('https://user:pass@files.supabase.co/app.apk'),
        isFalse);
    expect(isSafeDownloadUrl('https://localhost/app.apk'), isFalse);
    expect(isSafeDownloadUrl(null), isFalse);
  });

  test('a failed or missing version check never blocks the app', () {
    expect(
      decideAppUpdate(currentVersion: '1.0.0', info: null),
      AppUpdatePrompt.none,
    );
  });

  test('forces the dialog only below minimumVersion with a safe URL', () {
    expect(
      decideAppUpdate(
        currentVersion: '1.0.0',
        info: info(minimum: '1.0.1'),
      ),
      AppUpdatePrompt.forced,
    );
    // Invalid URL: never force, never even offer, because there is nothing to
    // download.
    expect(
      decideAppUpdate(
        currentVersion: '1.0.0',
        info: info(downloadUrl: 'http://files.supabase.co/app.apk'),
      ),
      AppUpdatePrompt.none,
    );
    // Already on the minimum but below latest: optional only.
    expect(
      decideAppUpdate(
        currentVersion: '1.0.2',
        info: info(latest: '1.0.3', minimum: '1.0.1'),
      ),
      AppUpdatePrompt.optional,
    );
    // Up to date.
    expect(
      decideAppUpdate(currentVersion: '1.0.3', info: info()),
      AppUpdatePrompt.none,
    );
  });

  test('the emergency kill switch turns a forced update into an optional one',
      () {
    expect(
      decideAppUpdate(
        currentVersion: '1.0.0',
        info: info(forceUpdateDisabled: true),
      ),
      AppUpdatePrompt.optional,
    );
  });

  test('a deferred optional update stays hidden for the same version', () {
    expect(
      decideAppUpdate(
        currentVersion: '1.0.2',
        info: info(latest: '1.0.3', minimum: '1.0.1'),
        dismissedVersion: '1.0.3',
      ),
      AppUpdatePrompt.none,
    );
  });
}
