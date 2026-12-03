// Firebase configuration options for Waslny orders app.
// These values can be overridden via --dart-define during build:
//   flutter run --dart-define=FIREBASE_API_KEY=... --dart-define=FIREBASE_AUTH_DOMAIN=...
//               --dart-define=FIREBASE_DATABASE_URL=... --dart-define=FIREBASE_PROJECT_ID=...
//               --dart-define=FIREBASE_STORAGE_BUCKET=... --dart-define=FIREBASE_MESSAGING_SENDER_ID=...
//               --dart-define=FIREBASE_APP_ID=...
import 'package:firebase_core/firebase_core.dart' show FirebaseOptions;
import 'package:flutter/foundation.dart'
    show TargetPlatform, defaultTargetPlatform, kIsWeb;

/// Platform-specific Firebase options used by `Firebase.initializeApp`.
///
/// Android and Web are separate Firebase apps with different application IDs
/// and API keys. Reusing the Web app ID on Android makes Firebase Installations
/// (and therefore `FirebaseMessaging.getToken()`) target an app that is not the
/// registered Android client, so the device token is never created. The values
/// below mirror `android/app/google-services.json` and the Web app config.
class DefaultFirebaseOptions {
  static FirebaseOptions get currentPlatform {
    if (kIsWeb) return _web;
    switch (defaultTargetPlatform) {
      case TargetPlatform.android:
        return _android;
      default:
        // Only Android and Web are configured for this project. Keep the Web
        // values as a safe fallback instead of crashing desktop builds.
        return _web;
    }
  }

  static FirebaseOptions get _android => FirebaseOptions(
    apiKey: const String.fromEnvironment(
      'FIREBASE_API_KEY',
      defaultValue: 'AIzaSyDmkL6OBqnvbHOAmSiSyp9k9eF1h5aJUdE',
    ),
    authDomain: const String.fromEnvironment(
      'FIREBASE_AUTH_DOMAIN',
      defaultValue: 'waslny-c6ffb.firebaseapp.com',
    ),
    databaseURL: const String.fromEnvironment(
      'FIREBASE_DATABASE_URL',
      defaultValue:
          'https://waslny-c6ffb-default-rtdb.europe-west1.firebasedatabase.app',
    ),
    projectId: const String.fromEnvironment(
      'FIREBASE_PROJECT_ID',
      defaultValue: 'waslny-c6ffb',
    ),
    storageBucket: const String.fromEnvironment(
      'FIREBASE_STORAGE_BUCKET',
      defaultValue: 'waslny-c6ffb.firebasestorage.app',
    ),
    messagingSenderId: const String.fromEnvironment(
      'FIREBASE_MESSAGING_SENDER_ID',
      defaultValue: '999658624457',
    ),
    appId: const String.fromEnvironment(
      'FIREBASE_APP_ID',
      defaultValue: '1:999658624457:android:651e86de6918fd971bc418',
    ),
  );

  static FirebaseOptions get _web => FirebaseOptions(
    apiKey: const String.fromEnvironment(
      'FIREBASE_API_KEY',
      defaultValue: 'AIzaSyC-CuSCiHGrls_Ho3bhLpml4X9BHwPPCk',
    ),
    authDomain: const String.fromEnvironment(
      'FIREBASE_AUTH_DOMAIN',
      defaultValue: 'waslny-c6ffb.firebaseapp.com',
    ),
    databaseURL: const String.fromEnvironment(
      'FIREBASE_DATABASE_URL',
      defaultValue:
          'https://waslny-c6ffb-default-rtdb.europe-west1.firebasedatabase.app',
    ),
    projectId: const String.fromEnvironment(
      'FIREBASE_PROJECT_ID',
      defaultValue: 'waslny-c6ffb',
    ),
    storageBucket: const String.fromEnvironment(
      'FIREBASE_STORAGE_BUCKET',
      defaultValue: 'waslny-c6ffb.firebasestorage.app',
    ),
    messagingSenderId: const String.fromEnvironment(
      'FIREBASE_MESSAGING_SENDER_ID',
      defaultValue: '999658624457',
    ),
    appId: const String.fromEnvironment(
      'FIREBASE_APP_ID',
      defaultValue: '1:999658624457:web:d16b77d780cd82521bc418',
    ),
  );
}
