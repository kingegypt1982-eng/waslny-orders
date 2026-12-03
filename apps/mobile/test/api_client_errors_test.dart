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

void main() {
  group('ApiClient.errorMessage', () {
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
