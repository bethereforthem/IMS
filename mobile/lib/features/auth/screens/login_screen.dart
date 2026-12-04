/// Sign in.
///
/// Deliberately the same screen as the web client: the boot splash runs first,
/// then the form appears over the same animated backdrop — hex grid, matrix
/// rain, node network, radar sweep. The web lays that out as two panels; a phone
/// gets **one** credential card, because stacking the second panel would push
/// the sign-in button off a screen that must not scroll.
///
/// The one thing this screen must get right is **telling the truth about why a
/// sign-in failed**. The web shipped a version that fell back to "invalid
/// credentials" for any rejected promise, including a backend that was
/// unreachable. Since the Java service takes about ninety seconds to boot,
/// everyone who tried during that window was told their correct badge was wrong,
/// and it was re-reported as an auth bug repeatedly while auth was fine every
/// time. So the outcome is a sealed type, not a caught exception, and a health
/// probe runs alongside the form.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/auth/auth_provider.dart';
import '../../../core/config/settings_store.dart';
import '../../../core/i18n/strings.dart';
import '../../../core/network/backend_health.dart';
import '../widgets/cyber_background.dart';
import '../widgets/intro_splash.dart';

class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

/// Shown once per app launch, not once per visit to this route. Signing out and
/// back in during a shift should not replay five seconds of ceremony.
bool _introPlayed = false;

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _badge = TextEditingController();
  final _password = TextEditingController();
  final _formKey = GlobalKey<FormState>();

  late bool _showIntro = !_introPlayed;
  bool _formIn = false;
  bool _busy = false;
  bool _obscure = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    if (!_showIntro) {
      _formIn = true;
    }
  }

  @override
  void dispose() {
    _badge.dispose();
    _password.dispose();
    super.dispose();
  }

  void _introDone() {
    _introPlayed = true;
    if (!mounted) return;
    setState(() => _showIntro = false);
    // Matches the web's 80ms beat before the form animates in.
    Future.delayed(const Duration(milliseconds: 80), () {
      if (mounted) setState(() => _formIn = true);
    });
  }

  Future<void> _submit() async {
    if (!(_formKey.currentState?.validate() ?? false)) return;

    setState(() {
      _busy = true;
      _error = null;
    });

    final outcome = await ref.read(authControllerProvider.notifier).login(
          badgeNumber: _badge.text,
          password: _password.text,
        );

    if (!mounted) return;
    final t = ref.read(stringsProvider);

    switch (outcome) {
      case LoginSucceeded():
        // The router redirects on auth state; no explicit navigation needed.
        setState(() => _busy = false);
      case LoginRejected(:final message):
        setState(() {
          _busy = false;
          _error = message;
        });
      case LoginUnreachable():
        // Never "invalid credentials" here — nothing was checked.
        setState(() {
          _busy = false;
          _error = t.signInUnreachable;
        });
      case LoginNoMobileSurface():
        setState(() {
          _busy = false;
          _error = t.signInNoMobileSurface;
        });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      // The backdrop is the page; the form floats on it. resizeToAvoidBottom is
      // off so the keyboard does not squash the animation — the scroll view
      // below handles making the fields reachable instead.
      resizeToAvoidBottomInset: false,
      body: CyberBackground(
        child: SafeArea(
          child: _showIntro
              ? IntroSplash(onDone: _introDone)
              : _form(context),
        ),
      ),
    );
  }

  Widget _form(BuildContext context) {
    final t = ref.watch(stringsProvider);
    final health = ref.watch(backendHealthProvider).valueOrNull;
    final isDark = Theme.of(context).brightness == Brightness.dark;

    return AnimatedSlide(
      offset: _formIn ? Offset.zero : const Offset(0, 0.06),
      duration: const Duration(milliseconds: 600),
      curve: Curves.easeOutCubic,
      child: AnimatedOpacity(
        opacity: _formIn ? 1 : 0,
        duration: const Duration(milliseconds: 600),
        child: Center(
          child: SingleChildScrollView(
            padding: EdgeInsets.only(
              left: 20,
              right: 20,
              top: 20,
              // Lift the card clear of the keyboard when it opens.
              bottom: 20 + MediaQuery.viewInsetsOf(context).bottom,
            ),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 440),
              child: _GlassPanel(
                child: Form(
                  key: _formKey,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      _Header(),
                      const SizedBox(height: 24),

                      // The boot window, made visible. Without this the officer
                      // sees only a failure and reasonably concludes it is theirs.
                      if (health != null && !health.canServeLogin) ...[
                        _HealthBanner(health: health),
                        const SizedBox(height: 16),
                      ],

                      _FieldLabel(t.badgeNumber),
                      const SizedBox(height: 6),
                      TextFormField(
                        controller: _badge,
                        autocorrect: false,
                        textCapitalization: TextCapitalization.characters,
                        textInputAction: TextInputAction.next,
                        style: const TextStyle(letterSpacing: 1.2),
                        decoration: const InputDecoration(
                          prefixIcon: Icon(Icons.badge_outlined),
                          hintText: 'RIB-INV-001',
                        ),
                        validator: (v) => (v == null || v.trim().isEmpty)
                            ? t.badgeNumber
                            : null,
                      ),
                      const SizedBox(height: 16),

                      _FieldLabel(t.password),
                      const SizedBox(height: 6),
                      TextFormField(
                        controller: _password,
                        obscureText: _obscure,
                        textInputAction: TextInputAction.done,
                        onFieldSubmitted: (_) => _busy ? null : _submit(),
                        decoration: InputDecoration(
                          prefixIcon: const Icon(Icons.lock_outline),
                          suffixIcon: IconButton(
                            icon: Icon(_obscure
                                ? Icons.visibility_outlined
                                : Icons.visibility_off_outlined),
                            onPressed: () =>
                                setState(() => _obscure = !_obscure),
                          ),
                        ),
                        validator: (v) =>
                            (v == null || v.isEmpty) ? t.password : null,
                      ),

                      if (_error != null) ...[
                        const SizedBox(height: 16),
                        _ErrorBanner(message: _error!),
                      ],

                      const SizedBox(height: 24),
                      ElevatedButton(
                        onPressed: _busy ? null : _submit,
                        child: _busy
                            ? const SizedBox(
                                width: 20,
                                height: 20,
                                child: CircularProgressIndicator(
                                    strokeWidth: 2, color: Colors.white),
                              )
                            : Text(t.signIn),
                      ),

                      const SizedBox(height: 16),
                      Divider(color: Colors.white.withValues(alpha: isDark ? 0.08 : 0.15)),
                      const SizedBox(height: 8),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          TextButton.icon(
                            onPressed: () => context.push('/server'),
                            icon: const Icon(Icons.dns_outlined, size: 16),
                            label: Text(t.serverAddress,
                                style: const TextStyle(fontSize: 12)),
                          ),
                          const _LanguagePicker(),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The web's `PANEL_CLASS`, as a Flutter surface.
///
/// Translucent on purpose: the animation stays visible through it, which is the
/// point of having one. The two alphas are deliberately far apart and that
/// asymmetry is the whole trick — light mode's backdrop is bright and busy and
/// has far less headroom, so it buys separation with opacity while dark mode
/// spends it on transparency. Do not "tidy" these into one value.
class _GlassPanel extends StatelessWidget {
  final Widget child;
  const _GlassPanel({required this.child});

  /// The green that is identical in both themes — the web's `--c-green-500`.
  static const _green = Color(0xFF22C55E);

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;

    return Container(
      padding: const EdgeInsets.all(24),
      decoration: BoxDecoration(
        color: const Color(0xFF020617)
            .withValues(alpha: isDark ? 0.30 : 0.60),
        border: Border.all(color: _green.withValues(alpha: 0.30)),
        borderRadius: BorderRadius.circular(14),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.35),
            blurRadius: 24,
            offset: const Offset(0, 8),
          ),
        ],
      ),
      // The panel is dark in BOTH themes, so everything inside it must be
      // styled for a dark surface regardless of the app's theme. Without this
      // the light theme fills the text fields opaque white and paints the
      // button in the "no institution yet" slate — a white slab and a dull
      // button sitting on smoked glass, which is exactly what it looked like.
      //
      // Scoped to this subtree: the rest of the app still follows the officer's
      // chosen theme.
      child: Theme(
        data: Theme.of(context).copyWith(
          brightness: Brightness.dark,
          colorScheme: Theme.of(context).colorScheme.copyWith(
                brightness: Brightness.dark,
                primary: _green,
                onPrimary: const Color(0xFF041B0D),
                surface: const Color(0xFF0F172A),
                onSurface: Colors.white,
                onSurfaceVariant: const Color(0xFFCBD5E1),
              ),
          textTheme: Theme.of(context).textTheme.apply(
                bodyColor: Colors.white,
                displayColor: Colors.white,
              ),
          inputDecorationTheme: InputDecorationTheme(
            filled: true,
            // Translucent, so the animation still reads through the field.
            fillColor: Colors.white.withValues(alpha: 0.06),
            hintStyle: TextStyle(color: Colors.white.withValues(alpha: 0.35)),
            prefixIconColor: _green,
            suffixIconColor: const Color(0xFF94A3B8),
            contentPadding:
                const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
            border: OutlineInputBorder(
              borderRadius: BorderRadius.circular(10),
              borderSide: BorderSide(color: _green.withValues(alpha: 0.25)),
            ),
            enabledBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(10),
              borderSide: BorderSide(color: _green.withValues(alpha: 0.25)),
            ),
            focusedBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(10),
              borderSide: const BorderSide(color: _green, width: 2),
            ),
          ),
          elevatedButtonTheme: ElevatedButtonThemeData(
            style: ElevatedButton.styleFrom(
              backgroundColor: _green,
              foregroundColor: const Color(0xFF041B0D),
              disabledBackgroundColor: _green.withValues(alpha: 0.35),
              minimumSize: const Size(double.infinity, 52),
              textStyle:
                  const TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
              shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(10)),
            ),
          ),
          textButtonTheme: TextButtonThemeData(
            style: TextButton.styleFrom(foregroundColor: const Color(0xFF94A3B8)),
          ),
        ),
        child: DefaultTextStyle.merge(
          style: const TextStyle(color: Colors.white),
          child: child,
        ),
      ),
    );
  }
}

class _Header extends ConsumerWidget {
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);
    return Column(
      children: [
        const Icon(Icons.shield_outlined, size: 40, color: Color(0xFF22C55E)),
        const SizedBox(height: 10),
        Text(
          t.appName.toUpperCase(),
          textAlign: TextAlign.center,
          style: const TextStyle(
            // 24/3.5 rather than 30/7: the wordmark is nine letters now, and the
            // old spacing pushed it past the card's edge on a 360dp screen.
            fontSize: 24,
            fontWeight: FontWeight.w800,
            letterSpacing: 3.5,
            color: Colors.white,
          ),
        ),
        const SizedBox(height: 4),
        Text(
          t.appDescriptor.toUpperCase(),
          textAlign: TextAlign.center,
          style: const TextStyle(
            fontSize: 10,
            letterSpacing: 2.4,
            fontWeight: FontWeight.w600,
            color: Colors.white70,
          ),
        ),
      ],
    );
  }
}

/// Small-caps label above each field, matching the web's section labels.
///
/// White rather than green: on the web this is `text-slate-200 dark:text-green-400`
/// because green-200 is the darkest true green on that ramp and still cannot
/// reach AA on a light panel. Here the panel is dark in both themes, so the
/// neutral is used throughout and green stays on icons and borders, where the
/// non-text threshold is 3:1 and it clears comfortably.
class _FieldLabel extends StatelessWidget {
  final String text;
  const _FieldLabel(this.text);

  @override
  Widget build(BuildContext context) => Text(
        text.toUpperCase(),
        style: const TextStyle(
          fontSize: 11,
          fontWeight: FontWeight.w700,
          letterSpacing: 1.4,
          color: Color(0xFFCBD5E1),
        ),
      );
}

class _HealthBanner extends ConsumerWidget {
  final BackendHealth health;
  const _HealthBanner({required this.health});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);
    final starting = health.status == BackendStatus.starting;
    final colour = starting ? const Color(0xFFC2610A) : const Color(0xFFB4232B);

    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: colour.withValues(alpha: 0.18),
        border: Border.all(color: colour.withValues(alpha: 0.55)),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (starting)
            const SizedBox(
              width: 16,
              height: 16,
              child: CircularProgressIndicator(strokeWidth: 2),
            )
          else
            const Icon(Icons.cloud_off, size: 16, color: Colors.white),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              starting ? t.backendStarting : t.backendUnreachable,
              style: const TextStyle(fontSize: 12.5, color: Colors.white),
            ),
          ),
        ],
      ),
    );
  }
}

class _ErrorBanner extends StatelessWidget {
  final String message;
  const _ErrorBanner({required this.message});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0xFFB4232B).withValues(alpha: 0.20),
        border: Border.all(
            color: const Color(0xFFB4232B).withValues(alpha: 0.6)),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Icon(Icons.info_outline, size: 18, color: Colors.white),
          const SizedBox(width: 10),
          Expanded(
            child: Text(message,
                style: const TextStyle(color: Colors.white, fontSize: 13)),
          ),
        ],
      ),
    );
  }
}

/// Language is chosen before sign-in on purpose: a village leader who reads
/// Kinyarwanda needs the sign-in screen in Kinyarwanda, not just what follows it.
class _LanguagePicker extends ConsumerWidget {
  const _LanguagePicker();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final current = ref.watch(localeCodeProvider);
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        for (final code in const ['en', 'rw', 'fr'])
          Padding(
            padding: const EdgeInsets.only(left: 4),
            child: InkWell(
              onTap: () async {
                ref.read(localeCodeProvider.notifier).state = code;
                await ref.read(settingsStoreProvider).setLocaleCode(code);
              },
              borderRadius: BorderRadius.circular(4),
              child: Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
                decoration: BoxDecoration(
                  color: current == code
                      ? const Color(0xFF22C55E).withValues(alpha: 0.22)
                      : Colors.transparent,
                  border: Border.all(
                    color: const Color(0xFF22C55E)
                        .withValues(alpha: current == code ? 0.6 : 0.2),
                  ),
                  borderRadius: BorderRadius.circular(4),
                ),
                child: Text(
                  code.toUpperCase(),
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w700,
                    color: current == code ? Colors.white : Colors.white60,
                  ),
                ),
              ),
            ),
          ),
      ],
    );
  }
}
