/// Failure classification.
///
/// This is the test that guards the bug the whole app is shaped around: telling
/// an officer their correct badge is wrong because the backend was still booting.
/// `unreachable` must never collapse into `rejected`.
library;

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:ims_mobile/core/network/api_failure.dart';

DioException _withResponse(int status, dynamic body) {
  final options = RequestOptions(path: '/auth/login');
  return DioException(
    requestOptions: options,
    type: DioExceptionType.badResponse,
    response: Response(
      requestOptions: options,
      statusCode: status,
      data: body,
    ),
  );
}

DioException _withoutResponse(DioExceptionType type) => DioException(
      requestOptions: RequestOptions(path: '/auth/login'),
      type: type,
    );

void main() {
  group('nothing came back', () {
    test('a refused connection is unreachable, never a rejection', () {
      expect(
        classifyFailure(_withoutResponse(DioExceptionType.connectionError)),
        FailureKind.unreachable,
      );
    });

    test('timeouts are their own kind', () {
      for (final type in [
        DioExceptionType.connectionTimeout,
        DioExceptionType.sendTimeout,
        DioExceptionType.receiveTimeout,
      ]) {
        expect(classifyFailure(_withoutResponse(type)), FailureKind.timeout);
      }
    });

    test('an unknown transport failure defaults to unreachable', () {
      // The safe direction: a new DioExceptionType must not become a rejection
      // and put "invalid credentials" back on the screen.
      expect(
        classifyFailure(_withoutResponse(DioExceptionType.unknown)),
        FailureKind.unreachable,
      );
      expect(
        classifyFailure(_withoutResponse(DioExceptionType.badCertificate)),
        FailureKind.unreachable,
      );
    });
  });

  group('the backend answered', () {
    test('4xx is a verdict', () {
      expect(
        classifyFailure(_withResponse(401, {'error': 'Invalid credentials'})),
        FailureKind.rejected,
      );
      expect(
        classifyFailure(_withResponse(403, {'error': 'Forbidden'})),
        FailureKind.rejected,
      );
    });

    test('5xx carrying a Java error object is a rejection', () {
      // Every error the Java service emits is {"error": "..."} JSON, so an
      // object with a string `error` means the backend spoke for itself.
      expect(
        classifyFailure(_withResponse(500, {'error': 'Constraint violation'})),
        FailureKind.rejected,
      );
    });

    test('THE TRAP: 5xx with a plain-text body is unreachable', () {
      // Measured against a stopped backend: a proxy answers a dead upstream with
      // 500 and the body "Internal Server Error" — not 502. Classifying by
      // status code alone calls that a rejection, which is the whole bug.
      expect(
        classifyFailure(_withResponse(500, 'Internal Server Error')),
        FailureKind.unreachable,
      );
      expect(classifyFailure(_withResponse(502, null)), FailureKind.unreachable);
      expect(
        classifyFailure(_withResponse(503, '<html>Bad Gateway</html>')),
        FailureKind.unreachable,
      );
    });

    test('an object without a string error is not proof the backend spoke', () {
      expect(
        classifyFailure(_withResponse(500, {'timestamp': 123})),
        FailureKind.unreachable,
      );
    });
  });

  group('ApiFailure', () {
    test('carries the server message for a rejection', () {
      final f = ApiFailure.from(
          _withResponse(401, {'error': 'Invalid credentials'}));
      expect(f.kind, FailureKind.rejected);
      expect(f.statusCode, 401);
      expect(f.message, 'Invalid credentials');
      expect(f.isUnauthorised, isTrue);
      expect(f.isUnreachable, isFalse);
    });

    test('invents nothing when the backend never spoke', () {
      final f =
          ApiFailure.from(_withoutResponse(DioExceptionType.connectionError));
      expect(f.message, isNull);
      expect(f.isUnreachable, isTrue);
    });

    test('reads Java field errors', () {
      final f = ApiFailure.from(_withResponse(400, {
        'error': 'Validation failed',
        'fields': {'badge_number': 'is required'},
      }));
      expect(f.fields, {'badge_number': 'is required'});
    });

    test('503 is a missing migration, not a user error', () {
      final f = ApiFailure.from(
          _withResponse(503, {'error': 'identity_p11_migration.sql not applied'}));
      expect(f.isMigrationMissing, isTrue);
    });

    test('a non-Dio error is unreachable rather than a claimed verdict', () {
      expect(classifyFailure(StateError('boom')), FailureKind.unreachable);
    });
  });
}
