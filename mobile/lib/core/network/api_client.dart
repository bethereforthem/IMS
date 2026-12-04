/// The one place the app talks to the backend.
///
/// Connects **directly to the Spring Boot service**, not through the Next.js
/// rewrite. Every endpoint the app calls is implemented in Java.
///
/// Two things here are load-bearing and easy to break:
///
/// * **Refresh is single-flight.** Refresh tokens are single-use — presenting one
///   twice revokes the session, which is what makes token theft detectable. A
///   naive interceptor fires one refresh per concurrent 401, and a home screen
///   that loads four panels at once would sign the officer out on every token
///   expiry. All callers wait on one shared refresh.
///
/// * **Errors are classified, never guessed.** See `api_failure.dart`. An
///   unreachable backend must not be reported as a rejected credential.
library;

import 'dart:async';

import 'package:dio/dio.dart';

import '../auth/token_store.dart';
import '../config/app_config.dart';
import '../location/location_service.dart';
import 'api_failure.dart';

/// Paths that must never trigger a refresh attempt: they are how a session is
/// established or ended in the first place, and retrying them on 401 would loop.
const _noRefreshPaths = <String>{
  '/auth/login',
  '/auth/refresh',
  '/auth/verify-otp',
};

class ImsApi {
  final Dio _dio;
  final TokenStore _store;
  final LocationService _location;

  Session? _session;
  Future<Session?>? _refreshInFlight;

  /// Notified when the session changes underneath the app — a silent refresh, or
  /// a refresh that failed and forced a sign-out. The auth layer listens so the
  /// router can react without polling.
  void Function(Session?)? onSessionChanged;

  ImsApi({
    required String baseUrl,
    required TokenStore store,
    required LocationService location,
  })  : _store = store,
        _location = location,
        _dio = Dio(BaseOptions(
          baseUrl: baseUrl,
          connectTimeout: AppConfig.connectTimeout,
          receiveTimeout: AppConfig.receiveTimeout,
          headers: const {'Content-Type': 'application/json'},
          // Let every status through to the error classifier rather than having
          // Dio decide what counts as a failure.
          validateStatus: (s) => s != null && s < 400,
        )) {
    _dio.interceptors.add(InterceptorsWrapper(
      onRequest: _onRequest,
      onError: _onError,
    ));
  }

  String get baseUrl => _dio.options.baseUrl;

  Session? get session => _session;

  /// Load any stored session at startup.
  Future<Session?> restore() async {
    _session = await _store.read();
    return _session;
  }

  Future<void> _setSession(Session? s) async {
    _session = s;
    if (s == null) {
      await _store.clear();
    } else {
      await _store.write(s);
    }
    onSessionChanged?.call(s);
  }

  // ---------------------------------------------------------------------------
  // Interceptors
  // ---------------------------------------------------------------------------

  void _onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    final token = _session?.accessToken;
    if (token != null && token.isNotEmpty) {
      options.headers['Authorization'] = 'Bearer $token';
    }

    // GPS rides along as headers on every call so that any action the backend
    // chooses to audit carries a position, without each call site remembering to
    // attach one. Last known only — never wait for a fix here.
    final fix = _location.lastKnown;
    if (fix != null) {
      options.headers['X-GPS-Lat'] = fix.latitude.toString();
      options.headers['X-GPS-Lng'] = fix.longitude.toString();
    }

    handler.next(options);
  }

  Future<void> _onError(DioException error, ErrorInterceptorHandler handler) async {
    final path = error.requestOptions.path;
    final isAuthPath = _noRefreshPaths.any(path.contains);

    if (error.response?.statusCode != 401 || isAuthPath) {
      return handler.next(error);
    }

    // Guard against a retry of a retry.
    if (error.requestOptions.extra['ims_retried'] == true) {
      return handler.next(error);
    }

    final refreshed = await _refresh();
    if (refreshed == null) {
      return handler.next(error);
    }

    try {
      final opts = error.requestOptions;
      opts.headers['Authorization'] = 'Bearer ${refreshed.accessToken}';
      opts.extra = {...opts.extra, 'ims_retried': true};
      final response = await _dio.fetch(opts);
      return handler.resolve(response);
    } catch (e) {
      return handler.next(e is DioException ? e : error);
    }
  }

  /// Rotate the token pair. All concurrent callers share one attempt.
  Future<Session?> _refresh() {
    return _refreshInFlight ??=
        _doRefresh().whenComplete(() => _refreshInFlight = null);
  }

  Future<Session?> _doRefresh() async {
    final current = _session;
    if (current == null || current.refreshToken.isEmpty) return null;

    try {
      // A bare Dio: the interceptor chain would attach the dead access token and,
      // on failure, try to refresh the refresh.
      final bare = Dio(BaseOptions(
        baseUrl: _dio.options.baseUrl,
        connectTimeout: AppConfig.connectTimeout,
        receiveTimeout: AppConfig.receiveTimeout,
        headers: const {'Content-Type': 'application/json'},
      ));
      final r = await bare.post<Map<String, dynamic>>(
        '/auth/refresh',
        data: {'refresh_token': current.refreshToken},
      );
      // The refresh response carries a fresh `user` block; rebuild from it rather
      // than patching tokens onto the old identity, so a role or clearance changed
      // by an administrator takes effect at the next rotation.
      final next = Session.fromTokenResponse(r.data!);
      await _setSession(next);
      return next;
    } on DioException catch (e) {
      // Only a rejection means the session is genuinely finished. A refresh that
      // failed because the backend was unreachable must NOT sign the officer out
      // — that is the field failure mode: no signal for a minute, and the app
      // logs you out at a checkpoint.
      if (classifyFailure(e) == FailureKind.rejected) {
        await _setSession(null);
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // Verbs
  // ---------------------------------------------------------------------------

  Future<T> _send<T>(Future<Response<T>> Function() call) async {
    try {
      final r = await call();
      return r.data as T;
    } catch (e) {
      throw ApiFailure.from(e);
    }
  }

  Future<dynamic> get(String path, {Map<String, dynamic>? query}) =>
      _send(() => _dio.get<dynamic>(path, queryParameters: _clean(query)));

  Future<dynamic> post(String path, {Object? body}) =>
      _send(() => _dio.post<dynamic>(path, data: body));

  Future<dynamic> patch(String path, {Object? body}) =>
      _send(() => _dio.patch<dynamic>(path, data: body));

  Future<dynamic> put(String path, {Object? body}) =>
      _send(() => _dio.put<dynamic>(path, data: body));

  Future<dynamic> delete(String path, {Object? body}) =>
      _send(() => _dio.delete<dynamic>(path, data: body));

  /// Map helpers — most endpoints return an object, and every call site
  /// otherwise repeats the same cast.
  Future<Map<String, dynamic>> getMap(String path, {Map<String, dynamic>? query}) async {
    final d = await get(path, query: query);
    return _asMap(d);
  }

  Future<Map<String, dynamic>> postMap(String path, {Object? body}) async {
    final d = await post(path, body: body);
    return _asMap(d);
  }

  Future<Map<String, dynamic>> patchMap(String path, {Object? body}) async {
    final d = await patch(path, body: body);
    return _asMap(d);
  }

  /// A list endpoint's rows, whether it answered with a bare array or wrapped
  /// them under a key. Both shapes exist across the 22 controllers.
  Future<List<Map<String, dynamic>>> getList(
    String path, {
    Map<String, dynamic>? query,
    String? key,
  }) async {
    final d = await get(path, query: query);
    return rowsFrom(d, key: key);
  }

  static Map<String, dynamic> _asMap(dynamic d) {
    if (d is Map) return d.cast<String, dynamic>();
    return <String, dynamic>{};
  }

  /// Extract rows from any of the list shapes the backend uses.
  ///
  /// Passing [key] pins the expected wrapper. Without it this falls back to the
  /// first list-valued entry, which is convenient but will happily pick the wrong
  /// key on an object with two arrays — so callers that know the key pass it.
  static List<Map<String, dynamic>> rowsFrom(dynamic body, {String? key}) {
    if (body is List) {
      return body.whereType<Map>().map((e) => e.cast<String, dynamic>()).toList();
    }
    if (body is Map) {
      if (key != null && body[key] is List) {
        return (body[key] as List)
            .whereType<Map>()
            .map((e) => e.cast<String, dynamic>())
            .toList();
      }
      for (final v in body.values) {
        if (v is List) {
          return v.whereType<Map>().map((e) => e.cast<String, dynamic>()).toList();
        }
      }
    }
    return const [];
  }

  /// Strip nulls so an omitted filter is an absent parameter rather than the
  /// literal string "null" — which the backend's `cast(:x as text)` filters would
  /// then match against.
  static Map<String, dynamic>? _clean(Map<String, dynamic>? q) {
    if (q == null) return null;
    final out = <String, dynamic>{};
    q.forEach((k, v) {
      if (v != null) out[k] = v;
    });
    return out.isEmpty ? null : out;
  }

  // ---------------------------------------------------------------------------
  // Auth — the only calls that manage the session directly
  // ---------------------------------------------------------------------------

  /// Sign in. Returns the session, or throws [ApiFailure].
  ///
  /// Note there is no `device_id`: `LoginRequest` accepts only `badge_number` and
  /// `password`. The old client sent one and it was never read.
  Future<Session> login({required String badgeNumber, required String password}) async {
    final body = await postMap('/auth/login', body: {
      'badge_number': badgeNumber,
      'password': password,
    });
    final session = Session.fromTokenResponse(body);
    await _setSession(session);
    return session;
  }

  Future<Session> verifyOtp({required String sessionToken, required String otp}) async {
    final body = await postMap('/auth/verify-otp', body: {
      'session_token': sessionToken,
      'otp': otp,
    });
    final session = Session.fromTokenResponse(body);
    await _setSession(session);
    return session;
  }

  /// Sign out. Clears the local session even if the server call fails — an
  /// officer who taps sign out must end up signed out on the handset in their
  /// hand, whatever the network is doing.
  Future<void> logout() async {
    try {
      await post('/auth/logout');
    } catch (_) {
      // Deliberately swallowed; the local clear below is the part that matters.
    }
    await _setSession(null);
  }

  /// Adopt a session established elsewhere (restore at startup, biometric unlock).
  Future<void> adopt(Session session) => _setSession(session);

  Future<void> signOutLocally() => _setSession(null);
}
