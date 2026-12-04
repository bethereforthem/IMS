/// Where credentials live on the device.
///
/// Keychain on iOS, EncryptedSharedPreferences on Android. Nothing here ever
/// touches plain `SharedPreferences` — a token in cleartext on a seized or shared
/// handset is the whole threat model this app exists inside.
library;

import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// The signed-in officer, as the backend described them at sign-in.
///
/// Read from the login response's `user` object rather than decoded from the JWT.
/// Both carry the same facts, but the response is the backend stating them
/// deliberately; the token payload is an implementation detail of the token.
class Session {
  final String accessToken;
  final String refreshToken;
  final String userId;
  final String badgeNumber;
  final String fullName;
  final String institution;
  final String role;
  final String clearanceLevel;
  final bool hasAcceptedPolicies;
  final String sessionId;

  /// Access-token expiry, as a Unix timestamp in seconds.
  final int exp;

  const Session({
    required this.accessToken,
    required this.refreshToken,
    required this.userId,
    required this.badgeNumber,
    required this.fullName,
    required this.institution,
    required this.role,
    required this.clearanceLevel,
    required this.hasAcceptedPolicies,
    required this.sessionId,
    required this.exp,
  });

  DateTime get expiresAt => DateTime.fromMillisecondsSinceEpoch(exp * 1000);

  bool get isExpired => DateTime.now().isAfter(expiresAt);

  Session copyWith({
    String? accessToken,
    String? refreshToken,
    bool? hasAcceptedPolicies,
    String? sessionId,
    int? exp,
  }) =>
      Session(
        accessToken: accessToken ?? this.accessToken,
        refreshToken: refreshToken ?? this.refreshToken,
        userId: userId,
        badgeNumber: badgeNumber,
        fullName: fullName,
        institution: institution,
        role: role,
        clearanceLevel: clearanceLevel,
        hasAcceptedPolicies: hasAcceptedPolicies ?? this.hasAcceptedPolicies,
        sessionId: sessionId ?? this.sessionId,
        exp: exp ?? this.exp,
      );

  /// Build from a `TokenResponse` body. Snake-case keys throughout — the backend
  /// sets Jackson to global SNAKE_CASE, so `pageSize` and friends do not exist.
  factory Session.fromTokenResponse(Map<String, dynamic> body) {
    final user = (body['user'] as Map?)?.cast<String, dynamic>() ?? const {};
    return Session(
      accessToken: body['access_token'] as String,
      refreshToken: body['refresh_token'] as String,
      userId: (user['id'] ?? '').toString(),
      badgeNumber: (user['badge_number'] ?? '').toString(),
      fullName: (user['full_name'] ?? '').toString(),
      institution: (user['institution'] ?? '').toString(),
      role: (user['role'] ?? '').toString(),
      clearanceLevel: (user['clearance_level'] ?? 'UNCLASSIFIED').toString(),
      hasAcceptedPolicies: user['has_accepted_policies'] == true,
      sessionId: (user['session_id'] ?? '').toString(),
      exp: (user['exp'] as num?)?.toInt() ?? 0,
    );
  }

  Map<String, dynamic> toJson() => {
        'access_token': accessToken,
        'refresh_token': refreshToken,
        'user_id': userId,
        'badge_number': badgeNumber,
        'full_name': fullName,
        'institution': institution,
        'role': role,
        'clearance_level': clearanceLevel,
        'has_accepted_policies': hasAcceptedPolicies,
        'session_id': sessionId,
        'exp': exp,
      };

  factory Session.fromJson(Map<String, dynamic> j) => Session(
        accessToken: j['access_token'] as String,
        refreshToken: j['refresh_token'] as String,
        userId: (j['user_id'] ?? '').toString(),
        badgeNumber: (j['badge_number'] ?? '').toString(),
        fullName: (j['full_name'] ?? '').toString(),
        institution: (j['institution'] ?? '').toString(),
        role: (j['role'] ?? '').toString(),
        clearanceLevel: (j['clearance_level'] ?? 'UNCLASSIFIED').toString(),
        hasAcceptedPolicies: j['has_accepted_policies'] == true,
        sessionId: (j['session_id'] ?? '').toString(),
        exp: (j['exp'] as num?)?.toInt() ?? 0,
      );
}

class TokenStore {
  static const _key = 'ims.session';

  /// `first_unlock` rather than `first_unlock_this_device`: an officer's handset
  /// is replaced and restored, and a token that cannot survive that is a support
  /// call. It is still unreadable while the device is locked.
  ///
  /// `encryptedSharedPreferences` uses Jetpack Security on Android rather than
  /// the plugin's older hand-rolled keystore path.
  static const _storage = FlutterSecureStorage(
    aOptions: AndroidOptions(encryptedSharedPreferences: true),
    iOptions: IOSOptions(accessibility: KeychainAccessibility.first_unlock),
  );

  /// The stored session, or null.
  ///
  /// Never throws. A keystore that cannot be read is indistinguishable, from the
  /// officer's point of view, from not being signed in — and that is a state the
  /// app handles. Letting the platform exception escape is what turned an
  /// unsupported keystore API into a blank screen on launch.
  Future<Session?> read() async {
    try {
      final raw = await _storage.read(key: _key);
      if (raw == null) return null;
      return Session.fromJson(jsonDecode(raw) as Map<String, dynamic>);
    } catch (_) {
      // A session we cannot read or parse is a session we cannot trust. Drop it
      // and make the officer sign in, rather than carrying a half-read identity
      // forward.
      await clear();
      return null;
    }
  }

  /// Persist the session. Returns false if it could not be stored, so the caller
  /// can decide whether to warn — the officer stays signed in for this run
  /// either way, they just will not be after a restart.
  Future<bool> write(Session session) async {
    try {
      await _storage.write(key: _key, value: jsonEncode(session.toJson()));
      return true;
    } catch (_) {
      return false;
    }
  }

  Future<void> clear() async {
    try {
      await _storage.delete(key: _key);
    } catch (_) {
      // Nothing more we can do; the session is already gone from memory.
    }
  }
}
