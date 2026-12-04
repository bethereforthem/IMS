/// The boot sequence, ported from the web client's `IntroSplash`.
///
/// Same six lines, same 5-second duration, same 680ms cadence between lines and
/// the same 600ms fade out, so an officer who has used the web client sees the
/// system they recognise rather than a different product that shares a name.
///
/// It is skippable by tapping. The web version is not, but a phone is used
/// standing at a checkpoint with somebody waiting — five seconds of ceremony is
/// different there from five seconds at a desk, and making it dismissible costs
/// nothing.
library;

import 'dart:async';

import 'package:flutter/material.dart';

import '../../../core/branding.dart';

/// Mirrors BOOT_LINES in web/src/app/(auth)/login/page.tsx.
const List<String> kBootLines = [
  'Initializing secure enclave…',
  'Loading biometric modules…',
  'Establishing encrypted channel…',
  'Verifying system integrity…',
  'Mounting classified database…',
  'Authentication gateway ready.',
];

class IntroSplash extends StatefulWidget {
  final VoidCallback onDone;
  const IntroSplash({super.key, required this.onDone});

  @override
  State<IntroSplash> createState() => _IntroSplashState();
}

class _IntroSplashState extends State<IntroSplash> {
  // Matches the web's DURATION.
  static const _duration = Duration(milliseconds: 5000);
  static const _lineGap = Duration(milliseconds: 680);
  static const _exitFade = Duration(milliseconds: 600);

  final List<String> _shown = [];
  final List<Timer> _timers = [];
  Timer? _ticker;

  double _progress = 0;
  bool _titleIn = false;
  bool _exiting = false;
  bool _finished = false;

  @override
  void initState() {
    super.initState();

    _timers.add(Timer(const Duration(milliseconds: 200),
        () => setState(() => _titleIn = true)));

    for (var i = 0; i < kBootLines.length; i++) {
      _timers.add(Timer(
        Duration(milliseconds: 400 + i * _lineGap.inMilliseconds),
        () => setState(() => _shown.add(kBootLines[i])),
      ));
    }

    final start = DateTime.now();
    _ticker = Timer.periodic(const Duration(milliseconds: 32), (t) {
      final elapsed = DateTime.now().difference(start).inMilliseconds;
      final pct = (elapsed / _duration.inMilliseconds).clamp(0.0, 1.0);
      setState(() => _progress = pct);
      if (pct >= 1.0) {
        t.cancel();
        _finish();
      }
    });
  }

  /// Guarded: the ticker completing and a tap can both arrive, and calling
  /// `onDone` twice would pop a screen that is no longer there.
  void _finish() {
    if (_finished) return;
    _finished = true;
    setState(() => _exiting = true);
    Timer(_exitFade, () {
      if (mounted) widget.onDone();
    });
  }

  @override
  void dispose() {
    for (final t in _timers) {
      t.cancel();
    }
    _ticker?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final green = isDark ? const Color(0xFF22C55E) : const Color(0xFF15803D);

    return GestureDetector(
      onTap: _finish,
      behavior: HitTestBehavior.opaque,
      child: AnimatedOpacity(
        opacity: _exiting ? 0 : 1,
        duration: _exitFade,
        curve: Curves.easeOut,
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 380),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 32),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  AnimatedSlide(
                    offset: _titleIn ? Offset.zero : const Offset(0, 0.25),
                    duration: const Duration(milliseconds: 700),
                    curve: Curves.easeOutCubic,
                    child: AnimatedOpacity(
                      opacity: _titleIn ? 1 : 0,
                      duration: const Duration(milliseconds: 700),
                      child: Column(
                        children: [
                          Icon(Icons.shield_outlined, size: 56, color: green),
                          const SizedBox(height: 14),
                          Text(
                            kSystemName.toUpperCase(),
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              // Smaller and tighter than the old three-letter
                              // wordmark: at 44/10 a nine-letter name overflows
                              // a narrow handset.
                              fontSize: 34,
                              fontWeight: FontWeight.w800,
                              letterSpacing: 5,
                              color: scheme.onSurface,
                            ),
                          ),
                          const SizedBox(height: 6),
                          Text(
                            kSystemOwner,
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              fontSize: 11,
                              letterSpacing: 3.5,
                              fontWeight: FontWeight.w600,
                              color: scheme.onSurfaceVariant,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),

                  const SizedBox(height: 36),

                  // Progress bar.
                  ClipRRect(
                    borderRadius: BorderRadius.circular(2),
                    child: LinearProgressIndicator(
                      value: _progress,
                      minHeight: 3,
                      backgroundColor: green.withValues(alpha: 0.15),
                      valueColor: AlwaysStoppedAnimation(green),
                    ),
                  ),

                  const SizedBox(height: 20),

                  // Boot log. Fixed height so the block does not jump as lines
                  // arrive — a splash that reflows reads as a glitch.
                  SizedBox(
                    height: kBootLines.length * 20.0,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        for (final line in _shown)
                          Padding(
                            padding: const EdgeInsets.only(bottom: 4),
                            child: Row(
                              children: [
                                Text('› ',
                                    style: TextStyle(
                                        color: green,
                                        fontSize: 12,
                                        fontFamily: 'monospace')),
                                Expanded(
                                  child: Text(
                                    line,
                                    style: TextStyle(
                                      color: scheme.onSurfaceVariant,
                                      fontSize: 12,
                                      fontFamily: 'monospace',
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                      ],
                    ),
                  ),

                  const SizedBox(height: 8),
                  Text(
                    'Tap to skip',
                    textAlign: TextAlign.center,
                    style: TextStyle(
                      fontSize: 11,
                      color: scheme.onSurfaceVariant.withValues(alpha: 0.6),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
