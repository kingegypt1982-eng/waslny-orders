/// Validation shared by the phone fields the API checks with
/// `@IsPhoneNumber('EG')`.
///
/// The API accepts an Egyptian number written either nationally
/// (`01012345678`) or internationally (`+201012345678`, `0020...`). The app
/// normalises the same shapes before validating so a number the server would
/// accept is never rejected on the device.
bool isValidEgyptianPhone(String value) {
  var digits = value.replaceAll(RegExp(r'[\s\-()]'), '');
  if (digits.startsWith('+20')) {
    digits = digits.substring(3);
  } else if (digits.startsWith('0020')) {
    digits = digits.substring(4);
  } else if (digits.startsWith('20') && digits.length == 12) {
    digits = digits.substring(2);
  }
  if (digits.startsWith('0')) digits = digits.substring(1);
  // Egyptian mobile prefixes: 010, 011, 012 and 015 followed by 8 digits.
  return RegExp(r'^1[0125]\d{8}$').hasMatch(digits);
}
