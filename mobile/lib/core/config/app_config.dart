/// Where the app points and how long it waits.
///
/// The mobile app talks **directly to the Spring Boot service on :8080**. It does
/// not go through the Next.js dev server: every endpoint the app calls is
/// implemented in Java, and routing through Next would add a proxy that is only
/// present in development.
library;

import 'package:flutter_riverpod/flutter_riverpod.dart';

class AppConfig {
  const AppConfig._();

  /// Compile-time default, set with:
  ///   flutter run --dart-define=IMS_API_URL=http://192.168.1.20:8080/api/v1
  ///
  /// There is deliberately no usable fallback baked in. A hardcoded LAN address
  /// is wrong on every machine except the one it was written on, and it fails as
  /// a timeout rather than as a message saying it was never configured.
  static const String compiledApiUrl =
      String.fromEnvironment('IMS_API_URL', defaultValue: '');

  /// Set at build time to skip the on-device server picker (managed deployments).
  static const bool lockApiUrl =
      bool.fromEnvironment('IMS_LOCK_API_URL', defaultValue: false);

  static const Duration connectTimeout = Duration(seconds: 15);

  /// Generous on purpose. A clearance check runs several register queries, and a
  /// checkpoint on a weak mobile signal is exactly where a tight timeout turns a
  /// slow answer into no answer.
  static const Duration receiveTimeout = Duration(seconds: 45);

  /// The Java service takes roughly 90 seconds to boot from cold. Anything that
  /// polls for readiness should expect to wait about that long, and should say so
  /// rather than presenting the wait as a failure.
  static const Duration backendColdStart = Duration(seconds: 100);

  /// `/actuator/health` sits outside `/api/v1`, so it is derived from the API base
  /// rather than configured separately — two settings that must agree is one
  /// setting that will eventually disagree.
  static String healthUrlFor(String apiBaseUrl) {
    final uri = Uri.parse(apiBaseUrl);
    return uri.replace(path: '/actuator/health', query: '').toString();
  }
}

/// The active API base URL, resolved at startup from stored settings or the
/// compile-time define. Overridden in [ProviderScope] before the app runs.
final apiBaseUrlProvider = Provider<String>((ref) {
  throw UnimplementedError('apiBaseUrlProvider must be overridden at startup');
});
