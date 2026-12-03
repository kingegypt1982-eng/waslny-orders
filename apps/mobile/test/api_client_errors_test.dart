import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:wasalny_orders/core/api_client.dart';

DioException _conflict(Map<String, dynamic> body) {
  final options = RequestOptions(path: '/support/tickets/t1/messages');
  return DioException(
    requestOptions: options,
    response: Response<dynamic>(
      requestOptions: options,
      statusCode: 409,
      data: body,
    ),
  );
}

DioException _status(int status, [dynamic body]) {
  final options = RequestOptions(path: '/orders/o1');
  return DioException(
    requestOptions: options,
    response: Response<dynamic>(
      requestOptions: options,
      statusCode: status,
      data: body,
    ),
  );
}

void main() {
  group('ApiClient.errorMessage', () {
    test('translates a raw 403 Forbidden into Arabic', () {
      expect(
        ApiClient.errorMessage(_status(403, {'message': 'Forbidden'})),
        'ليس لديك صلاحية للوصول إلى هذا العنصر.',
      );
    });

    test('translates 401, 404 and 5xx when the API has no Arabic text', () {
      expect(
        ApiClient.errorMessage(_status(401, {'message': 'Unauthorized'})),
        contains('سجّل الدخول'),
      );
      expect(
        ApiClient.errorMessage(_status(404, {'message': 'Not Found'})),
        contains('غير موجود'),
      );
      expect(
        ApiClient.errorMessage(_status(500, {'message': 'Internal error'})),
        contains('خطأ في الخادم'),
      );
    });

    test('keeps an Arabic message that the API already provides', () {
      expect(
        ApiClient.errorMessage(_status(404, {'message': 'الطلب غير متاح'})),
        'الطلب غير متاح',
      );
    });

    test('keeps the Arabic message when replying to a closed support ticket', () {
      final message = ApiClient.errorMessage(
        _conflict({
          'code': 'SUPPORT_TICKET_CLOSED',
          'message':
              'هذه التذكرة مغلقة. أرسل تذكرة جديدة إذا كنت بحاجة إلى مساعدة إضافية.',
        }),
      );
      expect(message, contains('هذه التذكرة مغلقة'));
    });

    test('falls back to an Arabic message when the closed reply has none', () {
      final message = ApiClient.errorMessage(
        _conflict({'code': 'SUPPORT_TICKET_CLOSED'}),
      );
      expect(message, contains('هذه التذكرة مغلقة'));
    });

    test('other conflicts keep the generic Arabic message', () {
      final message = ApiClient.errorMessage(
        _conflict({'message': 'State changed'}),
      );
      expect(message, 'تعذر إتمام الطلب بسبب تعارض في الحالة. حاول مجددًا.');
    });
  });
}
