import 'package:flutter_test/flutter_test.dart';
import 'package:wasalny_orders/core/phone_validation.dart';

void main() {
  group('isValidEgyptianPhone', () {
    test('accepts national mobile numbers', () {
      expect(isValidEgyptianPhone('01012345678'), isTrue);
      expect(isValidEgyptianPhone('01112345678'), isTrue);
      expect(isValidEgyptianPhone('01212345678'), isTrue);
      expect(isValidEgyptianPhone('01512345678'), isTrue);
    });

    test('accepts international and spaced forms', () {
      expect(isValidEgyptianPhone('+201012345678'), isTrue);
      expect(isValidEgyptianPhone('00201012345678'), isTrue);
      expect(isValidEgyptianPhone('+20 101 234 5678'), isTrue);
      expect(isValidEgyptianPhone('010-1234-5678'), isTrue);
    });

    test('rejects numbers the API would reject', () {
      expect(isValidEgyptianPhone(''), isFalse);
      expect(isValidEgyptianPhone('12345678'), isFalse);
      expect(isValidEgyptianPhone('0101234567'), isFalse);
      expect(isValidEgyptianPhone('010123456789'), isFalse);
      expect(isValidEgyptianPhone('02012345678'), isFalse);
      expect(isValidEgyptianPhone('+15551234567'), isFalse);
    });
  });
}
