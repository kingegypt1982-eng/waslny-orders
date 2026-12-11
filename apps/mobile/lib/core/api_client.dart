import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'firebase_identity.dart';

final preferencesProvider = Provider<SharedPreferences>(
  (ref) => throw UnimplementedError(),
);
final sessionProvider = StateProvider<Map<String, dynamic>?>((ref) {
  final raw = ref.watch(preferencesProvider).getString('session_user');
  if (raw == null) return null;
  try {
    return Map<String, dynamic>.from(jsonDecode(raw) as Map);
  } catch (_) {
    return null;
  }
});

final apiClientProvider = Provider<ApiClient>(
  (ref) => ApiClient(ref.watch(preferencesProvider)),
);

/// Signalled when the API answers 401. `WasalnyApp` listens and returns to
/// /auth. A single top-level instance lets [ApiClient] notify without a ref.
class UnauthorizedBus extends ChangeNotifier {
  void signal() => notifyListeners();
}

final unauthorizedBus = UnauthorizedBus();

final unauthorizedProvider = ChangeNotifierProvider<UnauthorizedBus>(
  (ref) => unauthorizedBus,
);

/// Refreshes GoRouter when the Riverpod session changes (login/logout/401).
class AuthRevision extends ChangeNotifier {
  void bump() => notifyListeners();
}

final authRevisionProvider = ChangeNotifierProvider<AuthRevision>(
  (ref) => AuthRevision(),
);

const productionApiBaseUrl =
    'https://waslny-orders-production.up.railway.app/api/v1';

String resolveApiBaseUrl({
  required String configuredUrl,
  required bool isRelease,
  required bool isWeb,
}) {
  final value = configuredUrl.trim();
  if (value.isNotEmpty) {
    if (isRelease) {
      final uri = Uri.tryParse(value);
      const loopbackHosts = {'localhost', '127.0.0.1', '::1'};
      if (uri == null ||
          uri.scheme.toLowerCase() != 'https' ||
          uri.host.isEmpty ||
          loopbackHosts.contains(uri.host.toLowerCase()) ||
          uri.userInfo.isNotEmpty) {
        throw ArgumentError.value(
          configuredUrl,
          'API_BASE_URL',
          'Release API_BASE_URL must be a non-loopback HTTPS URL.',
        );
      }
    }
    return _withApiPrefix(value);
  }

  if (isRelease) return productionApiBaseUrl;
  if (isWeb) return 'http://localhost:3000/api/v1';
  return 'http://10.0.2.2:3000/api/v1';
}

String _withApiPrefix(String value) {
  final normalized = value.endsWith('/')
      ? value.substring(0, value.length - 1)
      : value;
  return normalized.endsWith('/api/v1') ? normalized : '$normalized/api/v1';
}

class ApiClient {
  ApiClient(this.preferences)
    : dio = Dio(
        BaseOptions(
          baseUrl: _resolveBaseUrl(),
          connectTimeout: const Duration(seconds: 10),
          receiveTimeout: const Duration(seconds: 20),
          headers: {'Content-Type': 'application/json'},
        ),
      ) {
    dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (options, handler) {
          final token = preferences.getString('access_token');
          if (token != null) options.headers['Authorization'] = 'Bearer $token';
          handler.next(options);
        },
        onError: (error, handler) {
          final status = error.response?.statusCode;
          final isAuthCall = error.requestOptions.path.startsWith('/auth/');
          if (status == 401 && !isAuthCall) {
            preferences.remove('access_token');
            preferences.remove('session_user');
            unauthorizedBus.signal();
          }
          handler.reject(error);
        },
      ),
    );
    // Debug-only request timing. Never logs the token, body, query string or
    // concrete ids: the path is reduced to its route template.
    if (kDebugMode) {
      dio.interceptors.add(
        InterceptorsWrapper(
          onRequest: (options, handler) {
            options.extra[_timingKey] = DateTime.now().microsecondsSinceEpoch;
            handler.next(options);
          },
          onResponse: (response, handler) {
            _logTiming(response.requestOptions, response.statusCode);
            handler.next(response);
          },
          onError: (error, handler) {
            _logTiming(error.requestOptions, error.response?.statusCode);
            handler.next(error);
          },
        ),
      );
    }
  }

  static const _timingKey = '__wasalnyApiStartedAt';

  static void _logTiming(RequestOptions options, int? status) {
    final started = options.extra[_timingKey];
    final elapsed = started is int
        ? ((DateTime.now().microsecondsSinceEpoch - started) / 1000).round()
        : 0;
    debugPrint(
      '[API] ${options.method} ${_routeTemplate(options.path)} -> '
      '${status ?? 'ERR'}, ${elapsed}ms',
    );
  }

  /// Replaces concrete ids with `:id` so the debug log cannot leak an order,
  /// user or ticket identifier (or a query string).
  static String _routeTemplate(String path) {
    final withoutQuery = path.split('?').first;
    return withoutQuery
        .split('/')
        .map((segment) {
          if (segment.isEmpty) return segment;
          final looksLikeId =
              RegExp(r'\d').hasMatch(segment) ||
              RegExp(r'^[0-9a-fA-F-]{8,}$').hasMatch(segment) ||
              RegExp(r'^[A-Za-z0-9_-]{20,}$').hasMatch(segment);
          return looksLikeId ? ':id' : segment;
        })
        .join('/');
  }

  static String _resolveBaseUrl() => resolveApiBaseUrl(
    configuredUrl: const String.fromEnvironment('API_BASE_URL'),
    isRelease: kReleaseMode,
    isWeb: kIsWeb,
  );

  /// Turns a server-returned media path into an absolute URL.
  ///
  /// The API may answer `profilePhotoUrl` as `/orders/:id/captain/photo`
  /// (PUBLIC_API_URL unset) or as a full URL. Relative paths are resolved
  /// against the same `/api/v1` base used for API calls.
  static String mediaUrl(String value) {
    final path = value.trim();
    if (path.isEmpty) return path;
    final uri = Uri.tryParse(path);
    if (uri != null && uri.hasScheme) return path;
    final base = _resolveBaseUrl().replaceFirst(RegExp(r'/+$'), '');
    return '$base/${path.replaceFirst(RegExp(r'^/+'), '')}';
  }

  final SharedPreferences preferences;
  final Dio dio;

  Future<Map<String, dynamic>> getMap(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    final response = await dio.get<Map<String, dynamic>>(
      path,
      queryParameters: query,
    );
    return response.data ?? {};
  }

  Future<List<dynamic>> getList(
    String path, {
    Map<String, dynamic>? query,
  }) async {
    final response = await dio.get<List<dynamic>>(path, queryParameters: query);
    return response.data ?? [];
  }

  /// Authenticated binary download (captain documents).
  ///
  /// The response is kept in memory only; callers must never write it to disk
  /// or a log. Auth comes from the same request interceptor as every other
  /// call, so the bearer token is never placed in a URL.
  Future<Uint8List> getBytes(String path) async {
    final response = await dio.get<List<int>>(
      path,
      options: Options(responseType: ResponseType.bytes),
    );
    final data = response.data;
    return data == null ? Uint8List(0) : Uint8List.fromList(data);
  }

  Future<Map<String, dynamic>> post(String path, {Object? data}) async {
    final response = await dio.post<Map<String, dynamic>>(path, data: data);
    return response.data ?? {};
  }

  Future<Map<String, dynamic>> patch(String path, {Object? data}) async {
    final response = await dio.patch<Map<String, dynamic>>(path, data: data);
    return response.data ?? {};
  }

  Future<Map<String, dynamic>> uploadFile(
    String path,
    Uint8List bytes,
    String filename, {
    String field = 'file',
    ProgressCallback? onSendProgress,
  }) async {
    final response = await dio.post<Map<String, dynamic>>(
      path,
      data: FormData.fromMap({
        field: MultipartFile.fromBytes(bytes, filename: filename),
      }),
      onSendProgress: onSendProgress,
    );
    return response.data ?? {};
  }

  Future<void> saveSession(Map<String, dynamic> payload) async {
    final user = Map<String, dynamic>.from(payload['user'] as Map);
    final token = payload['accessToken'] as String;
    await preferences.setString('access_token', token);
    await preferences.setString('session_user', jsonEncode(user));
    // Chat-only custom-token bridge; never blocks the NestJS login.
    unawaited(signInFirebaseWithCustomToken(dio, token));
  }

  Future<Map<String, dynamic>?> refreshSessionFromServer() async {
    final token = preferences.getString('access_token');
    if (token == null) return null;
    try {
      final user = await getMap('/auth/me');
      if (user.isEmpty) return null;
      await preferences.setString('session_user', jsonEncode(user));
      return Map<String, dynamic>.from(user);
    } on DioException catch (error) {
      if (error.response?.statusCode == 401) {
        await clearSession();
        return null;
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  Future<void> clearSession() async {
    await preferences.remove('access_token');
    await preferences.remove('session_user');
    await preferences.remove('selected_role');
    unawaited(signOutFirebase());
  }

  /// Duplicate ratings answer 409; screens treat that as "already rated".
  static bool isConflict(Object error) =>
      error is DioException && error.response?.statusCode == 409;

  /// HTTP status of a failed API call, or null for network/other errors.
  static int? statusCodeOf(Object error) =>
      error is DioException ? error.response?.statusCode : null;

  /// A 403/404 on an order means it was accepted by another captain or is no
  /// longer available, not that the captain did something wrong.
  static bool isUnavailable(Object error) {
    final status = statusCodeOf(error);
    return status == 403 || status == 404;
  }

  /// Network failures and 5xx responses are worth one automatic retry; a 4xx
  /// answer will not change by asking again.
  static bool isRetryable(Object error) {
    if (error is! DioException) return false;
    final status = error.response?.statusCode;
    if (status != null) return status >= 500;
    return switch (error.type) {
      DioExceptionType.connectionError ||
      DioExceptionType.connectionTimeout ||
      DioExceptionType.sendTimeout ||
      DioExceptionType.receiveTimeout => true,
      _ => false,
    };
  }

  static bool _hasArabic(String text) =>
      RegExp(r'[\u0600-\u06FF]').hasMatch(text);

  static String errorMessage(Object error) {
    if (error is DioException) {
      final status = error.response?.statusCode;
      final body = error.response?.data;
      final message = body is Map ? body['message'] : null;
      final text = message is List
          ? message.join('\n')
          : message is String
          ? message
          : '';
      final lower = text.toLowerCase();
      final arabic = _hasArabic(text);

      if (status == 409) {
        // A closed ticket answers with a ready Arabic explanation; keep it
        // instead of collapsing it into the generic conflict message.
        if (body is Map && body['code'] == 'SUPPORT_TICKET_CLOSED') {
          return text.isNotEmpty
              ? text
              : 'هذه التذكرة مغلقة. أرسل تذكرة جديدة إذا كنت بحاجة إلى مساعدة إضافية.';
        }
        if (arabic) return text;
        if (lower.contains('no longer available') ||
            lower.contains('accepted by another') ||
            lower.contains('another captain')) {
          return 'عذرًا، لم يعد هذا الطلب متاحًا.';
        }
        return 'تعذر إتمام الطلب بسبب تعارض في الحالة. حاول مجددًا.';
      }
      if (status == 422) {
        if (arabic) return text;
        if (lower.contains('insufficient wallet balance')) {
          return 'رصيدك غير كافٍ لقبول الطلب. يرجى شحن الرصيد أولًا.';
        }
        if (lower.contains('proof')) {
          return 'يلزم إرفاق صورة لإتمام هذه الخطوة.';
        }
        return 'تعذر إتمام الطلب. تحقق من البيانات وحاول مجددًا.';
      }
      if (status == 403 && body is Map && body['code'] == 'ACK_REQUIRED') {
        return 'يلزم الموافقة على الإقرار قبل إتمام الطلب.';
      }
      if (status == 403 &&
          body is Map &&
          body['code'] == 'PROFILE_INCOMPLETE') {
        final missing = body['missing'];
        final phoneMissing =
            missing is! List ||
            missing.any((item) => item.toString() == 'phone');
        return phoneMissing
            ? 'أكمل رقم هاتف حسابك من تبويب «حسابي» ثم أعد المحاولة.'
            : 'أكمل بيانات حسابك المطلوبة من تبويب «حسابي» ثم أعد المحاولة.';
      }
      if (status == 403 && lower.contains('not approved')) {
        return 'لم تتم الموافقة على حسابك كمندوب بعد.';
      }
      if (status == 401) {
        return arabic
            ? text
            : 'انتهت جلستك أو غير مصرح لك. سجّل الدخول من جديد.';
      }
      if (status == 403) {
        return arabic ? text : 'ليس لديك صلاحية للوصول إلى هذا العنصر.';
      }
      if (status == 404) {
        return arabic ? text : 'العنصر المطلوب غير موجود أو لم يعد متاحًا.';
      }
      if (status != null && status >= 500) {
        return arabic ? text : 'حدث خطأ في الخادم. حاول مجددًا بعد قليل.';
      }
      if (message is List) return message.join('\n');
      if (message is String) return message;
      if (error.type == DioExceptionType.connectionError) {
        return 'Cannot reach the Wasalny API. Check your connection and server.';
      }
    }
    return 'Something went wrong. Please try again.';
  }

  /// Arabic-only errors for the advance-request endpoints.
  ///
  /// The server answers those in English ("You already have a pending advance
  /// request"), which must never reach the captain, so every branch here is a
  /// fixed translated string keyed on the HTTP status alone.
  ///
  /// The eligibility gate is the one exception: it answers 403 with a ready
  /// Arabic explanation (missing trips / required top-up), so that text is
  /// kept as-is instead of replacing it with the generic "inactive account"
  /// message.
  static String advanceErrorMessage(Object error) {
    if (error is DioException) {
      final status = error.response?.statusCode;
      if (status == 403) {
        final body = error.response?.data;
        final raw = body is Map ? body['message'] : null;
        final text = raw is String ? raw.trim() : '';
        if (text.isNotEmpty && RegExp(r'[\u0600-\u06FF]').hasMatch(text)) {
          return text;
        }
        return 'حسابك غير نشط حاليًا؛ لا يمكن طلب السلفة. تواصل مع الإدارة.';
      }
      if (status == 409) {
        return 'لديك بالفعل طلب سلفة قيد المراجعة.';
      }
      if (status == 422) {
        return 'المبلغ يتجاوز الحد المتاح للسلفة. راجع الحد المتاح وحاول مجددًا.';
      }
      if (status == 404) {
        return 'لم يعد طلب السلفة قيد المراجعة.';
      }
      if (status == null ||
          error.type == DioExceptionType.connectionError ||
          error.type == DioExceptionType.connectionTimeout ||
          error.type == DioExceptionType.sendTimeout ||
          error.type == DioExceptionType.receiveTimeout) {
        return 'تعذّر الاتصال بالخادم. تحقق من اتصالك بالإنترنت وحاول مجددًا.';
      }
    }
    return 'تعذر إرسال طلب السلفة. حاول مجددًا.';
  }
}
