import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:wasalny_orders/core/api_client.dart';
import 'package:wasalny_orders/core/app_update.dart';
import 'package:wasalny_orders/core/url_opener.dart';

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
    expect(
      isSafeDownloadUrl('https://user:pass@files.supabase.co/app.apk'),
      isFalse,
    );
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

  test(
    'the emergency kill switch turns a forced update into an optional one',
    () {
      expect(
        decideAppUpdate(
          currentVersion: '1.0.0',
          info: info(forceUpdateDisabled: true),
        ),
        AppUpdatePrompt.optional,
      );
    },
  );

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

  testWidgets(
    'an app-update notification never prompts for the current build',
    (tester) async {
      SharedPreferences.setMockInitialValues({});
      final preferences = await SharedPreferences.getInstance();
      final api = _NoFetchApiClient(preferences);
      Uri? opened;

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            preferencesProvider.overrideWithValue(preferences),
            apiClientProvider.overrideWithValue(api),
            currentVersionReaderProvider.overrideWithValue(() async => '1.0.2'),
            urlOpenerProvider.overrideWithValue((uri) async {
              opened = uri;
              return true;
            }),
          ],
          child: MaterialApp(
            home: Consumer(
              builder: (context, ref, _) => Scaffold(
                body: TextButton(
                  onPressed: () => ref
                      .read(appUpdateServiceProvider)
                      .showFromNotification(
                        context,
                        version: '1.0.2',
                        downloadUrl: 'https://files.example.com/app.apk',
                      ),
                  child: const Text('show'),
                ),
              ),
            ),
          ),
        ),
      );

      await tester.tap(find.text('show'));
      await tester.pumpAndSettle();

      expect(find.byType(AlertDialog), findsNothing);
      expect(opened, isNull);
      expect(api.gets, 0);
    },
  );

  testWidgets('an app-update notification opens the payload link directly', (
    tester,
  ) async {
    SharedPreferences.setMockInitialValues({});
    final preferences = await SharedPreferences.getInstance();
    final api = _NoFetchApiClient(preferences);
    Uri? opened;

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          preferencesProvider.overrideWithValue(preferences),
          apiClientProvider.overrideWithValue(api),
          currentVersionReaderProvider.overrideWithValue(() async => '1.0.2'),
          urlOpenerProvider.overrideWithValue((uri) async {
            opened = uri;
            return true;
          }),
        ],
        child: MaterialApp(
          home: Consumer(
            builder: (context, ref, _) => Scaffold(
              body: TextButton(
                onPressed: () => ref
                    .read(appUpdateServiceProvider)
                    .showFromNotification(
                      context,
                      version: '2.0.0',
                      downloadUrl: 'https://files.example.com/app.apk',
                    ),
                child: const Text('show'),
              ),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('show'));
    await tester.pumpAndSettle();
    expect(find.text('الإصدار 2.0.0 متاح الآن.'), findsOneWidget);

    await tester.tap(find.text('تحميل التحديث'));
    await tester.pumpAndSettle();
    expect(opened, Uri.parse('https://files.example.com/app.apk'));
    expect(
      api.gets,
      0,
      reason: 'The notification payload URL must win over GET /app/version.',
    );

    await tester.tap(find.text('لاحقاً'));
    await tester.pumpAndSettle();
  });
}

class _NoFetchApiClient extends ApiClient {
  _NoFetchApiClient(super.preferences);

  int gets = 0;

  @override
  Future<Map<String, dynamic>> getMap(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    gets++;
    throw StateError('showFromNotification must not fetch $path');
  }
}
