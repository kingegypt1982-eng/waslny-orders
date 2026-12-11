import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:wasalny_orders/core/api_client.dart';
import 'package:wasalny_orders/core/captain_document_upload.dart';
import 'package:wasalny_orders/core/captain_documents.dart';
import 'package:wasalny_orders/core/texts.dart';
import 'package:wasalny_orders/screens/captain_my_documents_screen.dart';

void main() {
  setUp(() => appLanguage.value = 'en');
  tearDown(() => appLanguage.value = 'ar');

  group('isCaptainDocumentsNotification', () {
    test('a re-upload push targets the live documents screen', () {
      expect(
        isCaptainDocumentsNotification({
          'screen': 'CAPTAIN_REVIEW',
          'docType': 'identity',
        }),
        isTrue,
      );
    });

    test('approval pushes and missing docType are not re-upload taps', () {
      expect(
        isCaptainDocumentsNotification({'screen': 'CAPTAIN_REVIEW'}),
        isFalse,
      );
      expect(
        isCaptainDocumentsNotification({
          'screen': 'DELETE_ACCOUNT',
          'docType': 'identity',
        }),
        isFalse,
      );
      expect(isCaptainDocumentsNotification({}), isFalse);
    });
  });

  group('captainReviewRoute', () {
    test('an ACTIVE captain re-upload opens the live documents screen', () {
      expect(
        captainReviewRoute(
          {'screen': 'CAPTAIN_REVIEW', 'docType': 'license'},
          isCaptain: true,
          captainStatus: 'ACTIVE',
        ),
        captainDocumentsRoute,
      );
    });

    test('a re-upload request without a document keeps the wizard', () {
      expect(
        captainReviewRoute(
          {'screen': 'CAPTAIN_REVIEW'},
          isCaptain: true,
          captainStatus: 'ACTIVE',
        ),
        legacyCaptainDocumentsRoute,
      );
    });

    test('pending or suspended captains always finish registration', () {
      for (final status in ['PENDING', 'REJECTED', 'SUSPENDED', null]) {
        expect(
          captainReviewRoute(
            {'screen': 'CAPTAIN_REVIEW', 'docType': 'identity'},
            isCaptain: true,
            captainStatus: status,
          ),
          legacyCaptainDocumentsRoute,
          reason: 'status=$status',
        );
      }
    });

    test('document approvals keep the wizard', () {
      expect(
        captainReviewRoute(
          {'screen': 'DOCUMENT_APPROVED', 'docType': 'identity'},
          isCaptain: true,
          captainStatus: 'ACTIVE',
        ),
        legacyCaptainDocumentsRoute,
      );
    });

    test('non-captains never navigate', () {
      expect(
        captainReviewRoute(
          {'screen': 'CAPTAIN_REVIEW', 'docType': 'identity'},
          isCaptain: false,
          captainStatus: 'ACTIVE',
        ),
        isNull,
      );
    });
  });

  group('captainDocumentsNeedAttention', () {
    test('a missing document needs attention', () {
      expect(
        captainDocumentsNeedAttention({'identity': 'missing'}, null),
        isTrue,
      );
    });

    test('an open re-upload request needs attention', () {
      expect(
        captainDocumentsNeedAttention(
          {'license': 'uploaded'},
          {
            'license': {'status': 'REQUESTED', 'reason': 'blurry'},
          },
        ),
        isTrue,
      );
    });

    test('approved and fully uploaded documents are calm', () {
      expect(
        captainDocumentsNeedAttention(
          {for (final type in captainDocumentLabels.keys) type: 'uploaded'},
          {
            'license': {'status': 'APPROVED', 'reason': null},
            'vehicle': {'status': 'SUBMITTED', 'reason': null},
          },
        ),
        isFalse,
      );
    });

    test('malformed payloads never raise', () {
      expect(captainDocumentsNeedAttention(null, 'nope'), isFalse);
      expect(captainDocumentsNeedAttention([], 42), isFalse);
    });
  });

  group('document picker validation', () {
    Uint8List bytesOf(int length) => Uint8List(length);

    test('accepts the supported document formats', () {
      for (final name in ['a.pdf', 'b.JPG', 'c.jpeg', 'd.png']) {
        expect(validateCaptainDocument(bytesOf(10), name), isNull);
      }
    });

    test('rejects an unsupported extension', () {
      expect(
        validateCaptainDocument(bytesOf(10), 'notes.txt'),
        DocumentPickError.unsupportedType,
      );
    });

    test('imagesOnly refuses a PDF', () {
      expect(
        validateCaptainDocument(bytesOf(10), 'a.pdf', imagesOnly: true),
        DocumentPickError.unsupportedType,
      );
      expect(
        validateCaptainDocument(bytesOf(10), 'a.png', imagesOnly: true),
        isNull,
      );
    });

    test('rejects a file larger than 8MB', () {
      expect(
        validateCaptainDocument(bytesOf(captainDocumentMaxBytes + 1), 'a.jpg'),
        DocumentPickError.tooLarge,
      );
      expect(
        validateCaptainDocument(bytesOf(captainDocumentMaxBytes), 'a.jpg'),
        isNull,
      );
    });

    test('sniffs image and PDF magic bytes', () {
      expect(
        isImageBytes(Uint8List.fromList([0x89, 0x50, 0x4E, 0x47])),
        isTrue,
      );
      expect(
        isImageBytes(Uint8List.fromList([0xFF, 0xD8, 0xFF, 0xE0])),
        isTrue,
      );
      expect(
        isImageBytes(Uint8List.fromList([0x25, 0x50, 0x44, 0x46])),
        isFalse,
      );
      expect(
        isPdfBytes(Uint8List.fromList([0x25, 0x50, 0x44, 0x46, 0x2D])),
        isTrue,
      );
      expect(isPdfBytes(Uint8List.fromList([0x89, 0x50, 0x4E, 0x47])), isFalse);
    });
  });

  group('captainDocumentErrorMessage', () {
    DioException failure(int? status, {DioExceptionType? type}) {
      final options = RequestOptions(path: '/captains/me/documents/identity');
      return DioException(
        requestOptions: options,
        type: type ?? DioExceptionType.badResponse,
        response: status == null
            ? null
            : Response(requestOptions: options, statusCode: status),
      );
    }

    test('404 asks for a fresh upload', () {
      expect(
        captainDocumentErrorMessage(failure(404)),
        contains('upload it again'),
      );
    });

    test('503 tells the captain to retry later', () {
      expect(
        captainDocumentErrorMessage(failure(503)),
        contains('Try again later'),
      );
    });

    test('400 means the document is not uploaded yet', () {
      expect(
        captainDocumentErrorMessage(failure(400)),
        contains('not been uploaded yet'),
      );
    });

    test('a network failure asks to check the connection', () {
      expect(
        captainDocumentErrorMessage(
          failure(null, type: DioExceptionType.connectionError),
        ),
        contains('Check your connection'),
      );
    });
  });

  testWidgets('my documents screen lists every document and review reason', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(900, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    SharedPreferences.setMockInitialValues({});
    final api = _DocumentsApiClient(
      await SharedPreferences.getInstance(),
      profile: {
        'status': 'ACTIVE',
        'documentStates': {
          'identity': 'uploaded',
          'identity-back': 'uploaded',
          'license': 'uploaded',
          'license-back': 'missing',
          'vehicle': 'uploaded',
          'vehicle-back': 'uploaded',
          'vehicle-photo': 'uploaded',
          'profile-photo': 'uploaded',
        },
        'documentReviews': {
          'license': {
            'status': 'REQUESTED',
            'reason': 'The photo is blurry',
            'requestedAt': DateTime.now().toIso8601String(),
            'submittedAt': null,
          },
        },
      },
      files: {
        'identity': Uint8List.fromList([0x25, 0x50, 0x44, 0x46, 0x2D]),
      },
    );
    final container = ProviderContainer(
      overrides: [apiClientProvider.overrideWithValue(api)],
    );
    addTearDown(container.dispose);

    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: const MaterialApp(home: CaptainMyDocumentsScreen()),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('My documents'), findsOneWidget);
    for (final label in captainDocumentLabels.values) {
      expect(find.text(label), findsOneWidget);
    }
    expect(find.text('Request reason: The photo is blurry'), findsOneWidget);
    expect(find.text('Missing'), findsOneWidget);
    expect(
      find.textContaining('Some documents are missing or need a re-upload'),
      findsOneWidget,
    );

    // Opening an uploaded PDF explains that the file is stored server-side.
    // The View button shows a spinner while the dialog is open, so pump a few
    // frames instead of waiting for the animated dialog to settle.
    await tester.tap(find.text('View').first);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));
    expect(find.text('PDF file'), findsOneWidget);
    expect(api.downloaded, contains('/captains/me/documents/identity'));

    await tester.tap(find.text('Close'));
    await tester.pumpAndSettle();
  });
}

class _DocumentsApiClient extends ApiClient {
  _DocumentsApiClient(
    super.preferences, {
    required this.profile,
    required this.files,
  });

  final Map<String, dynamic> profile;
  final Map<String, Uint8List> files;
  final List<String> downloaded = [];

  @override
  Future<Map<String, dynamic>> getMap(
    String path, {
    Map<String, dynamic>? query,
  }) async => Map<String, dynamic>.from(profile);

  @override
  Future<Uint8List> getBytes(String path) async {
    downloaded.add(path);
    final type = path.split('/').last;
    return files[type] ?? Uint8List(0);
  }
}
