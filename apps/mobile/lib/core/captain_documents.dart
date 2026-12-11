import 'api_client.dart';
import 'texts.dart';

/// The eight captain documents, in the same order the API uses.
///
/// The labels are the existing Arabic names from the registration wizard; the
/// keys are the short document types accepted by
/// `GET /captains/me/documents/:type` and `POST /captains/documents/:type`.
const captainDocumentLabels = <String, String>{
  'identity': 'بطاقة الرقم القومي (الوجه)',
  'identity-back': 'بطاقة الرقم القومي (الظهر)',
  'license': 'رخصة القيادة (الوجه)',
  'license-back': 'رخصة القيادة (الظهر)',
  'vehicle': 'رخصة المركبة (الوجه)',
  'vehicle-back': 'رخصة المركبة (الظهر)',
  'vehicle-photo': 'صورة الموتوسيكل',
  'profile-photo': 'الصورة الشخصية',
};

const captainDocumentsRoute = '/captain/documents';
const legacyCaptainDocumentsRoute = '/captain-documents';

String captainDocumentStateLabel(Object? state) =>
    switch (state?.toString().toLowerCase()) {
      'uploaded' => tr(ar: 'تم الرفع', en: 'Uploaded'),
      'pending' => tr(ar: 'قيد المراجعة', en: 'Pending review'),
      'missing' => tr(ar: 'مفقود', en: 'Missing'),
      _ => tr(ar: 'غير معروف', en: 'Unknown'),
    };

String captainDocumentReviewLabel(Object? status) =>
    switch (status?.toString().toUpperCase()) {
      'REQUESTED' => tr(ar: 'مطلوب إعادة الرفع', en: 'Re-upload requested'),
      'SUBMITTED' => tr(
        ar: 'تم الإرسال، بانتظار المراجعة',
        en: 'Submitted for review',
      ),
      'APPROVED' => tr(ar: 'تمت الموافقة', en: 'Approved'),
      _ => '',
    };

/// A document needs the captain's attention when it is missing or an admin
/// explicitly asked for a re-upload.
bool captainDocumentsNeedAttention(Object? states, Object? reviews) {
  if (states is Map) {
    for (final type in captainDocumentLabels.keys) {
      if (states[type]?.toString().toLowerCase() == 'missing') return true;
    }
  }
  if (reviews is Map) {
    for (final review in reviews.values) {
      if (review is Map &&
          review['status']?.toString().toUpperCase() == 'REQUESTED') {
        return true;
      }
    }
  }
  return false;
}

/// Arabic/English message for a document download or upload failure.
///
/// 404/503 are the two storage-specific answers the API documents; a missing
/// network is called out separately so the captain knows to retry.
String captainDocumentErrorMessage(Object error) {
  final status = ApiClient.statusCodeOf(error);
  if (status == 404) {
    return tr(
      ar: 'الملف مفقود على الخادم، يرجى إعادة رفعه.',
      en: 'The file is missing on the server; please upload it again.',
    );
  }
  if (status == 503) {
    return tr(
      ar: 'خدمة الملفات غير متاحة الآن. حاول لاحقًا.',
      en: 'The file service is unavailable right now. Try again later.',
    );
  }
  if (status == 400) {
    return tr(
      ar: 'لم يتم رفع هذا المستند بعد.',
      en: 'This document has not been uploaded yet.',
    );
  }
  if (ApiClient.isRetryable(error)) {
    return tr(
      ar: 'تعذر الاتصال بالخادم. تحقق من اتصالك وحاول مجددًا.',
      en: 'Could not reach the server. Check your connection and try again.',
    );
  }
  return ApiClient.errorMessage(error);
}

/// Whether a push payload asks a captain to re-upload one specific document.
///
/// FCM taps carry the same `screen`/`docType` metadata as the in-app inbox.
/// Those notifications belong to the live "my documents" screen, never to the
/// registration wizard the legacy approval notifications still use.
bool isCaptainDocumentsNotification(Map<String, dynamic> data) {
  final screen = data['screen']?.toString().toUpperCase();
  final docType = data['docType']?.toString().trim() ?? '';
  return screen == 'CAPTAIN_REVIEW' && docType.isNotEmpty;
}

/// Destination for a captain-review notification.
///
/// A re-upload request (`docType`) for an ACTIVE captain opens the new
/// "my documents" screen. Every other review/approval notification keeps the
/// legacy registration wizard, exactly as before.
String? captainReviewRoute(
  Map<String, dynamic> metadata, {
  required bool isCaptain,
  required String? captainStatus,
}) {
  final screen = metadata['screen']?.toString().toUpperCase();
  final isReview =
      screen == 'CAPTAIN_REVIEW' ||
      screen == 'DOCUMENT_APPROVED' ||
      screen == 'DOCUMENT_REJECTED';
  if (!isReview || !isCaptain) return null;
  final docType = metadata['docType']?.toString();
  final active = captainStatus?.toUpperCase() == 'ACTIVE';
  if (screen == 'CAPTAIN_REVIEW' &&
      active &&
      docType != null &&
      docType.isNotEmpty) {
    return captainDocumentsRoute;
  }
  return legacyCaptainDocumentsRoute;
}
