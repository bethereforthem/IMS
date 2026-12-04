/// Why a request failed, at the only granularity that changes what we tell the officer.
///
/// The distinction that matters is [unreachable] vs [rejected]. This cost the web
/// client real time and is worth restating: while the Java service is down — or
/// still inside its ~90 second startup — **no credential is ever assessed**.
/// Reporting that as a rejection is what made a correct badge look wrong every
/// morning, because the login screen's fallback message said "invalid credentials"
/// for any failed promise.
///
/// [unreachable] means the request never reached the backend, so nothing about the
/// credentials was examined. [rejected] means the backend answered for itself.
///
/// The mobile client connects **directly** to :8080 rather than through the Next
/// rewrite, which makes this simpler than the web equivalent: a dead backend is a
/// refused connection with no response at all, not the misleading 500 that Next
/// synthesises for a dead upstream. The body check is kept anyway for the case
/// where a reverse proxy sits in front in production.
library;

import 'package:dio/dio.dart';

enum FailureKind {
  /// The backend was never reached. Nothing was assessed.
  unreachable,

  /// Reached, but did not answer in time.
  timeout,

  /// The device has no network at all.
  offline,

  /// The backend understood the request and refused it. This is a verdict.
  rejected,
}

FailureKind classifyFailure(Object error) {
  if (error is! DioException) return FailureKind.unreachable;

  final response = error.response;

  // Nothing came back at all.
  if (response == null) {
    return switch (error.type) {
      DioExceptionType.connectionTimeout ||
      DioExceptionType.sendTimeout ||
      DioExceptionType.receiveTimeout =>
        FailureKind.timeout,
      // Everything else — a refused connection, a bad certificate, a cancel —
      // shares one property that is the only one the caller acts on: the backend
      // never rendered a verdict. Defaulting here rather than enumerating means a
      // new DioExceptionType in a future release cannot silently become a
      // "rejection" and put "invalid credentials" back on the screen.
      _ => FailureKind.unreachable,
    };
  }

  // A 4xx is a verdict — the request was understood and refused.
  final status = response.statusCode ?? 0;
  if (status >= 400 && status < 500) return FailureKind.rejected;

  // 5xx is ambiguous and the status code alone cannot resolve it. The body
  // settles it: every error the Java service emits is `{"error": "..."}` JSON,
  // so an object carrying a string `error` means the backend spoke for itself.
  final data = response.data;
  final spoke = data is Map && data['error'] is String;
  return spoke ? FailureKind.rejected : FailureKind.unreachable;
}

/// The server's own message for a rejection, or null if it did not speak.
///
/// Never invent a message here. A caller that cannot find a server message must
/// say what it actually knows — "could not reach the server" — rather than
/// guessing at a cause.
String? serverMessage(Object error) {
  if (error is! DioException) return null;
  final data = error.response?.data;
  if (data is Map) {
    final err = data['error'];
    if (err is String && err.isNotEmpty) return err;
    final msg = data['message'];
    if (msg is String && msg.isNotEmpty) return msg;
  }
  return null;
}

/// Field-level validation errors, when the backend returned them.
///
/// The Java error shape carries a `fields` key; the legacy TypeScript routes never
/// did. Present and non-null means a Java validation failure.
Map<String, String>? fieldErrors(Object error) {
  if (error is! DioException) return null;
  final data = error.response?.data;
  if (data is! Map) return null;
  final fields = data['fields'];
  if (fields is! Map) return null;
  return fields.map((k, v) => MapEntry(k.toString(), v.toString()));
}

/// An error carrying what the UI needs to say something true about it.
class ApiFailure implements Exception {
  final FailureKind kind;
  final int? statusCode;
  final String? message;
  final Map<String, String>? fields;
  final Object cause;

  ApiFailure({
    required this.kind,
    required this.cause,
    this.statusCode,
    this.message,
    this.fields,
  });

  factory ApiFailure.from(Object error) => ApiFailure(
        kind: classifyFailure(error),
        cause: error,
        statusCode: error is DioException ? error.response?.statusCode : null,
        message: serverMessage(error),
        fields: fieldErrors(error),
      );

  bool get isUnreachable =>
      kind == FailureKind.unreachable || kind == FailureKind.timeout;

  bool get isForbidden => statusCode == 403;

  bool get isUnauthorised => statusCode == 401;

  /// True when the feature needs a database migration that has not been applied.
  /// The backend answers 503 for this; it is a deployment state, not a user error.
  bool get isMigrationMissing => statusCode == 503;

  @override
  String toString() => 'ApiFailure(${kind.name}, $statusCode, $message)';
}
