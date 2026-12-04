/// Device-local settings that must survive a restart.
///
/// Only two things live here, and both are deliberate:
///
/// * **The server address.** A national deployment does not have one fixed
///   address across development, staging and the field, and an officer whose
///   handset points at the wrong one gets "could not reach the server" with no
///   way to fix it. Configurable unless `IMS_LOCK_API_URL` was set at build time
///   for a managed rollout.
/// * **The language.** A village leader working in Kinyarwanda should not have to
///   reselect it at every sign-in.
///
/// Stored in secure storage rather than plain preferences — not because either
/// value is a secret, but because adding a second storage plugin for two strings
/// is a dependency that has to be justified, and this one is already here.
library;

import 'package:flutter/material.dart' show ThemeMode;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'app_config.dart';

/// Overridden at startup in `main()` with the instance whose values were already
/// read, so no screen has to await storage to render.
final settingsStoreProvider = Provider<SettingsStore>((ref) {
  throw UnimplementedError('settingsStoreProvider must be overridden at startup');
});

/// The officer's theme choice. Persisted, and defaulting to [ThemeMode.system]
/// only until they express one.
final themeModeProvider = StateProvider<ThemeMode>((ref) => ThemeMode.system);

class SettingsStore {
  static const _apiUrlKey = 'ims.api_url';
  static const _localeKey = 'ims.locale';
  static const _themeKey = 'ims.theme_mode';

  static const _storage = FlutterSecureStorage(
    aOptions: AndroidOptions(encryptedSharedPreferences: true),
    iOptions: IOSOptions(accessibility: KeychainAccessibility.first_unlock),
  );

  /// Read a key, treating any storage failure as "not set".
  ///
  /// Neither value here is a secret whose absence is dangerous — a missing
  /// server address prompts for one, a missing locale falls back to English. An
  /// escaping platform exception, by contrast, takes the whole app down before
  /// it can render.
  static Future<String?> _read(String key) async {
    try {
      return await _storage.read(key: key);
    } catch (_) {
      return null;
    }
  }

  static Future<void> _write(String key, String value) async {
    try {
      await _storage.write(key: key, value: value);
    } catch (_) {
      // The setting will not survive a restart; the app still works this run.
    }
  }

  /// The address the app should use, in precedence order:
  ///   1. a build that pinned the address (managed deployment)
  ///   2. what the officer last set on this device
  ///   3. the compile-time default
  ///
  /// Returns null when nothing is configured, which the UI must handle by asking
  /// rather than by failing with a timeout against an empty host.
  Future<String?> apiUrl() async {
    if (AppConfig.lockApiUrl && AppConfig.compiledApiUrl.isNotEmpty) {
      return AppConfig.compiledApiUrl;
    }
    final stored = await _read(_apiUrlKey);
    if (stored != null && stored.isNotEmpty) return stored;
    return AppConfig.compiledApiUrl.isEmpty ? null : AppConfig.compiledApiUrl;
  }

  Future<void> setApiUrl(String url) =>
      _write(_apiUrlKey, normaliseApiUrl(url));

  Future<String> localeCode() async => await _read(_localeKey) ?? 'en';

  Future<void> setLocaleCode(String code) => _write(_localeKey, code);

  /// The stored theme choice.
  ///
  /// Defaults to [ThemeMode.system] because that is the only honest answer
  /// before the officer has said anything — but it is a *default*, not a policy.
  /// Once they choose, the choice sticks: a vehicle at night and a checkpoint in
  /// direct equatorial sun are both worked in, and the handset's own idea of
  /// day and night is not always the one the officer wants.
  Future<ThemeMode> themeMode() async => switch (await _read(_themeKey)) {
        'light' => ThemeMode.light,
        'dark' => ThemeMode.dark,
        _ => ThemeMode.system,
      };

  Future<void> setThemeMode(ThemeMode mode) => _write(_themeKey, switch (mode) {
        ThemeMode.light => 'light',
        ThemeMode.dark => 'dark',
        ThemeMode.system => 'system',
      });

  /// Accept what an officer actually types and turn it into a usable base URL.
  ///
  /// Typing `192.168.1.20:8080` is the common case, and rejecting it for missing
  /// a scheme is a support call. A trailing slash or a missing `/api/v1` is the
  /// same kind of near-miss.
  static String normaliseApiUrl(String raw) {
    var s = raw.trim();
    if (s.isEmpty) return s;
    if (!s.contains('://')) s = 'http://$s';
    s = s.replaceAll(RegExp(r'/+$'), '');
    if (!s.contains('/api/')) s = '$s/api/v1';
    return s;
  }

  /// Whether a string could plausibly address a backend. Deliberately loose —
  /// this catches typos, it does not decide reachability, which only a probe can.
  static bool looksValid(String raw) {
    final uri = Uri.tryParse(normaliseApiUrl(raw));
    return uri != null && uri.hasScheme && (uri.host.isNotEmpty);
  }
}
