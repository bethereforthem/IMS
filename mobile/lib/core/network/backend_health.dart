/// Is the backend actually up?
///
/// This exists because of a failure that kept being re-reported as an auth bug
/// and never was. The Java service takes roughly 90 seconds to boot. Anyone who
/// signed in during that window was told their (correct) badge was wrong, because
/// the login screen's fallback message said "invalid credentials" for any failed
/// request. The fix on web was to show the boot window instead of misnaming it,
/// and the app needs the same thing — more so, because an officer in the field
/// cannot look at a server log.
///
/// `/actuator/health` is permitAll and covers the datasource, so it answers "can
/// this serve a login?" rather than merely "is the port held?". It sits outside
/// `/api/v1`, hence its own client.
library;

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../config/app_config.dart';

enum BackendStatus {
  /// Health endpoint reports UP. A failed sign-in from here is a real rejection.
  up,

  /// Reachable but not ready — still booting, or the datasource is down.
  starting,

  /// Nothing is listening, or the address is wrong.
  unreachable,

  /// Not probed yet.
  unknown,
}

class BackendHealth {
  final BackendStatus status;
  final String? detail;

  const BackendHealth(this.status, [this.detail]);

  bool get canServeLogin => status == BackendStatus.up;
}

class BackendHealthProbe {
  final String healthUrl;
  final Dio _dio;

  BackendHealthProbe(String apiBaseUrl)
      : healthUrl = AppConfig.healthUrlFor(apiBaseUrl),
        _dio = Dio(BaseOptions(
          // Short: this is a liveness question, and a slow answer is itself an
          // answer. It must never hold up the sign-in form.
          connectTimeout: const Duration(seconds: 4),
          receiveTimeout: const Duration(seconds: 4),
          validateStatus: (_) => true,
        ));

  Future<BackendHealth> probe() async {
    try {
      final r = await _dio.getUri<dynamic>(Uri.parse(healthUrl));
      final data = r.data;
      final status = data is Map ? data['status'] : null;

      if (status == 'UP') return const BackendHealth(BackendStatus.up);

      // Spring answers 503 with {"status":"DOWN"} while a component is not ready.
      // That is a booting service, not a missing one — the distinction the whole
      // banner rests on.
      if (status is String) {
        return BackendHealth(BackendStatus.starting, 'Health reports $status');
      }
      return const BackendHealth(BackendStatus.starting);
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionError) {
        return const BackendHealth(BackendStatus.unreachable);
      }
      // A timeout against a booting JVM is common — it is accepting connections
      // before it can answer. Reporting that as unreachable would send the
      // officer to check the server address for a problem that clears itself.
      return const BackendHealth(BackendStatus.starting);
    } catch (_) {
      return const BackendHealth(BackendStatus.unreachable);
    }
  }
}

final backendHealthProbeProvider = Provider<BackendHealthProbe>((ref) {
  return BackendHealthProbe(ref.watch(apiBaseUrlProvider));
});

/// Polls health while a sign-in screen is on show. Deliberately scoped: polling
/// forever would keep a radio awake through a whole shift for a fact that only
/// matters at the door.
final backendHealthProvider = StreamProvider.autoDispose<BackendHealth>((ref) async* {
  final probe = ref.watch(backendHealthProbeProvider);
  yield const BackendHealth(BackendStatus.unknown);
  while (true) {
    yield await probe.probe();
    await Future<void>.delayed(const Duration(seconds: 3));
  }
});
