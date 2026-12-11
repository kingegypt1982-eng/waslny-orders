import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:image_picker/image_picker.dart';

/// Shared captain-document pick/validation rules.
///
/// Both the registration wizard and the "my documents" screen must accept the
/// exact same formats and size limit, so the rules live here instead of being
/// copied into each screen.
const captainDocumentMaxBytes = 8 * 1024 * 1024;
const captainDocumentFileExtensions = <String>['pdf', 'jpg', 'jpeg', 'png'];
const captainDocumentImageExtensions = <String>['jpg', 'jpeg', 'png'];

enum DocumentSource { camera, gallery, file }

class PickedDocument {
  const PickedDocument({required this.bytes, required this.name});
  final Uint8List bytes;
  final String name;
}

enum DocumentPickError { unsupportedType, tooLarge, unreadable }

/// Validates a picked file. Returns null when it is acceptable.
DocumentPickError? validateCaptainDocument(
  Uint8List bytes,
  String name, {
  bool imagesOnly = false,
}) {
  final extension = name.toLowerCase().split('.').last;
  final allowed = imagesOnly
      ? captainDocumentImageExtensions
      : captainDocumentFileExtensions;
  if (!allowed.contains(extension)) return DocumentPickError.unsupportedType;
  if (bytes.length > captainDocumentMaxBytes) return DocumentPickError.tooLarge;
  return null;
}

/// Picks a document and validates it. Returns null on cancel or a validation
/// failure; [onError] is called with the reason so the screen can show its own
/// localised message.
///
/// Picker/platform failures are rethrown; the caller decides how to report the
/// "could not read the selected file" case.
Future<PickedDocument?> pickCaptainDocument(
  DocumentSource source, {
  bool imagesOnly = false,
  void Function(DocumentPickError error)? onError,
}) async {
  Uint8List? bytes;
  String? name;
  switch (source) {
    case DocumentSource.camera:
    case DocumentSource.gallery:
      final picker = ImagePicker();
      final image = await picker.pickImage(
        source: source == DocumentSource.camera
            ? ImageSource.camera
            : ImageSource.gallery,
        maxWidth: 1600,
        imageQuality: 85,
      );
      if (image == null) return null;
      bytes = await image.readAsBytes();
      name = image.name;
    case DocumentSource.file:
      final selection = await FilePicker.platform.pickFiles(
        type: FileType.custom,
        allowedExtensions: imagesOnly
            ? captainDocumentImageExtensions
            : captainDocumentFileExtensions,
        withData: true,
      );
      if (selection == null || selection.files.isEmpty) return null;
      final file = selection.files.single;
      bytes = file.bytes;
      name = file.name;
  }
  if (bytes == null) {
    onError?.call(DocumentPickError.unreadable);
    return null;
  }
  final error = validateCaptainDocument(bytes, name, imagesOnly: imagesOnly);
  if (error != null) {
    onError?.call(error);
    return null;
  }
  return PickedDocument(bytes: bytes, name: name);
}

/// PNG or JPEG magic bytes. Used before handing bytes to the image decoder so
/// a non-image (PDF, HTML error page) is never treated as a picture.
bool isImageBytes(Uint8List bytes) {
  if (bytes.length < 4) return false;
  final png =
      bytes[0] == 0x89 &&
      bytes[1] == 0x50 &&
      bytes[2] == 0x4E &&
      bytes[3] == 0x47;
  final jpeg = bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF;
  return png || jpeg;
}

/// A PDF starts with the `%PDF-` marker.
bool isPdfBytes(Uint8List bytes) =>
    bytes.length >= 5 &&
    bytes[0] == 0x25 &&
    bytes[1] == 0x50 &&
    bytes[2] == 0x44 &&
    bytes[3] == 0x46 &&
    bytes[4] == 0x2D;
