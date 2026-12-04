/// Sentinel — the mobile client.
///
/// Startup order matters here. The server address and the stored session are both
/// read from secure storage *before* the first frame, because the router's very
/// first decision is "is this officer signed in", and answering "no" while the
/// answer is still loading bounces them to the sign-in screen on every cold start.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'core/auth/auth_provider.dart';
import 'core/config/app_config.dart';
import 'core/config/settings_store.dart';
import 'core/i18n/strings.dart';
import 'core/rbac/rbac.dart';
import 'core/router.dart';
import 'core/theme/ims_theme.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  // Portrait only. Every capture screen frames a document or a face against a
  // fixed guide, and a rotating guide is a guide nobody can aim with.
  await SystemChrome.setPreferredOrientations([
    DeviceOrientation.portraitUp,
    DeviceOrientation.portraitDown,
  ]);

  final settings = SettingsStore();

  // Startup MUST render something, whatever the platform does.
  //
  // These three reads all go through the OS keystore, and a keystore call can
  // fail for reasons that have nothing to do with this app — an OEM ROM, a
  // plugin referencing an API the device is too old for, a corrupted keychain
  // entry. When that happened on an Android 8.1 handset the exception escaped
  // `main()` before `runApp()`, and the officer got a **blank white screen**
  // with no message and nothing to act on.
  //
  // Degrading is always better: an unreadable stored address means "ask me for
  // one", an unreadable session means "sign in again". Both are recoverable in
  // the app. A white screen is not.
  final apiUrl = await _safely(() => settings.apiUrl(), fallback: null);
  final locale = await _safely(() => settings.localeCode(), fallback: 'en');
  final theme =
      await _safely(() => settings.themeMode(), fallback: ThemeMode.system);

  final container = ProviderContainer(
    overrides: [
      // Empty string means "not configured". The router sends that to the server
      // setup screen rather than letting every call time out against nothing.
      apiBaseUrlProvider.overrideWithValue(apiUrl ?? ''),
      settingsStoreProvider.overrideWithValue(settings),
      localeCodeProvider.overrideWith((ref) => locale ?? 'en'),
      // Read before the first frame so the app never flashes the wrong theme on
      // launch, which is what a post-frame read would do.
      themeModeProvider.overrideWith((ref) => theme ?? ThemeMode.system),
    ],
  );

  // Restore before the first frame so the router never sees an indeterminate
  // auth state. A failure here means "not signed in", never "do not start".
  try {
    await container.read(authControllerProvider.notifier).restore();
  } catch (error, stack) {
    debugPrint('Session restore failed, continuing signed out: $error\n$stack');
    container.read(authControllerProvider.notifier).abandonRestore();
  }

  runApp(
    UncontrolledProviderScope(
      container: container,
      child: const SentinelApp(),
    ),
  );
}

class SentinelApp extends ConsumerWidget {
  const SentinelApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final router = ref.watch(routerProvider);
    final strings = ref.watch(stringsProvider);

    // The institution accent follows whoever is signed in, so an RIB
    // investigator and an RDF border officer do not stare at the same chrome and
    // wonder which system they are in.
    final institution = ref.watch(authControllerProvider).institution;

    return MaterialApp.router(
      title: strings.appName,
      debugShowCheckedModeBanner: false,
      theme: ImsTheme.light(institution),
      darkTheme: ImsTheme.dark(institution),
      // The officer's choice, from Settings — not the handset's. "Follow the
      // system" is still offered and is the default, but it is one option among
      // three rather than the only behaviour.
      themeMode: ref.watch(themeModeProvider),
      routerConfig: router,
      locale: Locale(strings.localeCode),
      supportedLocales: ImsStrings.supportedLocales,
      localizationsDelegates: const [
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      localeResolutionCallback: (deviceLocale, supported) {
        // Kinyarwanda has no Material localisation bundle upstream. Falling back
        // to English *chrome* while our own strings stay Kinyarwanda is better
        // than refusing the locale outright — the app's own text is what the
        // officer reads, and a missing "Cancel" translation in a date picker is
        // not worth losing the rest.
        return Locale(strings.localeCode == 'rw' ? 'en' : strings.localeCode);
      },
    );
  }
}

/// Run [read], returning [fallback] if it throws for any reason.
///
/// Deliberately catches everything, including platform errors. At this point in
/// startup there is no UI to report a failure to, and the only alternatives are
/// a sensible default or a blank screen.
Future<T?> _safely<T>(Future<T?> Function() read, {required T? fallback}) async {
  try {
    return await read();
  } catch (error, stack) {
    debugPrint('Startup read failed, using fallback: $error\n$stack');
    return fallback;
  }
}

/// Re-exported so screens can theme against the signed-in institution without
/// importing the RBAC layer directly.
Institution institutionOf(WidgetRef ref) =>
    ref.watch(authControllerProvider).institution;
