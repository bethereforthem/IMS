/// The sign-in backdrop, ported from the web client's `CyberCanvas`.
///
/// Same four layers, same constants, so the two clients read as one system: a
/// faint hex grid, matrix rain, a drifting node network that links nodes within
/// 160px, and a radar sweep in the upper right. Colours come from the same
/// palette the web canvas uses, including its light-mode inversion — 34,197,94
/// on white is barely visible, so light mode deepens the hue rather than
/// reusing the dark one.
///
/// **One deliberate difference.** The web draws a translucent rectangle over the
/// previous frame each tick, so trails come free from what is already on the
/// canvas. Flutter clears every frame, so accumulating like that would mean
/// keeping an offscreen image and blitting it forward — expensive on the sort of
/// handset this runs on. Instead each rain column draws its own trail with
/// per-character alpha. The look is the same and it costs one pass.
library;

import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/material.dart';

class _CanvasPalette {
  final Color accent;
  final Color Function(double) rain;
  final double hexAlpha;
  final double linkAlpha;
  final List<Color> vignette;

  const _CanvasPalette({
    required this.accent,
    required this.rain,
    required this.hexAlpha,
    required this.linkAlpha,
    required this.vignette,
  });
}

// Mirrors CANVAS_PALETTE in web/src/app/(auth)/login/page.tsx. Keep in step.
final _dark = _CanvasPalette(
  accent: const Color.fromARGB(255, 34, 197, 94),
  rain: (a) => Color.fromRGBO(200, 255, 220, a),
  hexAlpha: 0.06,
  linkAlpha: 0.30,
  vignette: const [Colors.transparent, Color(0xBF000000), Color(0xF7000000)],
);

final _light = _CanvasPalette(
  accent: const Color.fromARGB(255, 21, 128, 61),
  rain: (a) => Color.fromRGBO(20, 83, 45, a),
  hexAlpha: 0.10,
  linkAlpha: 0.22,
  vignette: const [Colors.transparent, Color(0xCCE2E8F0), Color(0xF7F1F5F9)],
);

class _Node {
  double x, y, vx, vy, r, pulse;
  _Node(this.x, this.y, this.vx, this.vy, this.r, this.pulse);
}

class CyberBackground extends StatefulWidget {
  final Widget child;
  const CyberBackground({super.key, required this.child});

  @override
  State<CyberBackground> createState() => _CyberBackgroundState();
}

class _CyberBackgroundState extends State<CyberBackground>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller;
  final _random = math.Random();

  List<_Node> _nodes = const [];
  List<double> _drops = const [];
  Size _size = Size.zero;

  static const _fontSize = 12.0;
  static const _matrixChars =
      'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@#\$&%';

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(
      vsync: this,
      // Long period, repeated — the painter reads elapsed time rather than the
      // value, so the duration only sets how often it wraps.
      duration: const Duration(seconds: 60),
    )..repeat();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _seed(Size size) {
    if (size == _size) return;
    _size = size;

    // 60 nodes, same as the web canvas.
    _nodes = List.generate(
      60,
      (_) => _Node(
        _random.nextDouble() * size.width,
        _random.nextDouble() * size.height,
        (_random.nextDouble() - 0.5) * 0.4,
        (_random.nextDouble() - 0.5) * 0.4,
        _random.nextDouble() * 2 + 1,
        _random.nextDouble() * math.pi * 2,
      ),
    );

    final columns = (size.width / _fontSize).floor().clamp(1, 400);
    _drops = List.generate(columns, (_) => _random.nextDouble() * -100);
  }

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final palette = isDark ? _dark : _light;

    // Honour the OS accessibility setting. Someone who has asked their phone to
    // stop moving things has asked this to stop too, and a still frame keeps the
    // identity without the motion.
    final reduceMotion = MediaQuery.disableAnimationsOf(context);

    return LayoutBuilder(
      builder: (context, constraints) {
        final size = Size(constraints.maxWidth, constraints.maxHeight);
        _seed(size);

        return Stack(
          fit: StackFit.expand,
          children: [
            // The field the animation is drawn on.
            ColoredBox(
              color: isDark ? const Color(0xFF020617) : const Color(0xFFF1F5F9),
            ),
            RepaintBoundary(
              child: reduceMotion
                  ? CustomPaint(
                      painter: _CyberPainter(
                        nodes: _nodes,
                        drops: _drops,
                        palette: palette,
                        random: _random,
                        tick: Duration.zero,
                      ),
                      size: size,
                    )
                  : AnimatedBuilder(
                      animation: _controller,
                      builder: (context, _) => CustomPaint(
                        painter: _CyberPainter(
                          nodes: _nodes,
                          drops: _drops,
                          palette: palette,
                          random: _random,
                          tick:
                              _controller.lastElapsedDuration ?? Duration.zero,
                        ),
                        size: size,
                      ),
                    ),
            ),
            // Vignette, matching the web's radial-gradient overlay.
            DecoratedBox(
              decoration: BoxDecoration(
                gradient: RadialGradient(
                  center: Alignment.center,
                  radius: 0.9,
                  colors: palette.vignette,
                  stops: const [0.30, 0.70, 1.0],
                ),
              ),
            ),
            widget.child,
          ],
        );
      },
    );
  }
}

/// Glyph cache for the rain.
///
/// **This is the difference between the screen rendering and not.** The first
/// version built a `TextPainter` and called `layout()` for every character of
/// every trail on every frame — roughly 840 text layouts per frame — and on an
/// armeabi-v7a handset that produced `Skipped 643 frames` and a blank screen.
/// Text layout is the expensive part; painting an already-laid-out glyph is
/// cheap. So each (character, opacity step) is laid out once and reused for the
/// life of the app.
///
/// Alpha is quantised to [_alphaSteps] rather than being continuous, which is
/// what makes the cache finite: 41 characters × 8 steps = 328 entries, built
/// lazily, versus 840 allocations every 16ms.
class _GlyphCache {
  static const int _alphaSteps = 8;
  static final Map<int, TextPainter> _cache = {};
  static Color Function(double)? _paletteRain;

  /// Painters are colour-specific, so switching theme must drop them.
  static void usePalette(Color Function(double) rain) {
    if (!identical(_paletteRain, rain)) {
      _cache.clear();
      _paletteRain = rain;
    }
  }

  static TextPainter get(String char, int charIndex, double alpha, double size) {
    final step = (alpha * _alphaSteps).clamp(0, _alphaSteps - 1).toInt();
    final key = charIndex * _alphaSteps + step;
    return _cache.putIfAbsent(key, () {
      final painter = TextPainter(
        text: TextSpan(
          text: char,
          style: TextStyle(
            color: _paletteRain!((step + 1) / _alphaSteps),
            fontSize: size,
            fontFamily: 'monospace',
            height: 1,
          ),
        ),
        textDirection: TextDirection.ltr,
      );
      painter.layout();
      return painter;
    });
  }
}

class _CyberPainter extends CustomPainter {
  final List<_Node> nodes;
  final List<double> drops;
  final _CanvasPalette palette;
  final math.Random random;
  final Duration tick;

  _CyberPainter({
    required this.nodes,
    required this.drops,
    required this.palette,
    required this.random,
    required this.tick,
  });

  /// Repaint at ~30fps, not at the display's rate.
  ///
  /// This is a decorative backdrop behind a sign-in form. On the Android 8.1
  /// armeabi-v7a handset this was tested on, driving it at 60fps left the main
  /// thread skipping hundreds of frames and the screen came up blank. Halving
  /// the rate halves every cost in `paint` and is not perceptible on a drifting
  /// node field.
  static const _frameBudget = Duration(milliseconds: 33);

  int get _frameBucket => tick.inMilliseconds ~/ _frameBudget.inMilliseconds;

  /// Draw every second rain column. 60 columns × 10 trail glyphs was 600 glyph
  /// paints per frame; this halves it, and at 12px the gap is not readable as
  /// missing columns.
  static const _columnStep = 2;

  /// The hex grid depends only on size, so it is built once and replayed.
  /// Rebuilding a few hundred hexagons per frame was the second-largest cost.
  static Path? _hexPath;
  static Size _hexSizeFor = Size.zero;

  @override
  void paint(Canvas canvas, Size size) {
    _paintHexGrid(canvas, size);
    _paintRain(canvas, size);
    _advanceNodes(size);
    _paintLinks(canvas);
    _paintNodes(canvas);
    _paintRadar(canvas, size);
  }

  // ── Hex grid ───────────────────────────────────────────────────────────────

  void _paintHexGrid(Canvas canvas, Size size) {
    if (_hexPath == null || _hexSizeFor != size) {
      const hexSize = 38.0;
      const hexW = hexSize * 2;
      final hexH = math.sqrt(3) * hexSize;
      final path = Path();
      for (var row = -1; row < size.height / hexH + 2; row++) {
        for (var col = -1; col < size.width / (hexW * 0.75) + 2; col++) {
          final cx = col * hexW * 0.75;
          final cy = row * hexH + (col.isEven ? 0 : hexH / 2);
          for (var i = 0; i < 6; i++) {
            final angle = (math.pi / 3) * i - math.pi / 6;
            final px = cx + hexSize * math.cos(angle);
            final py = cy + hexSize * math.sin(angle);
            if (i == 0) {
              path.moveTo(px, py);
            } else {
              path.lineTo(px, py);
            }
          }
          path.close();
        }
      }
      _hexPath = path;
      _hexSizeFor = size;
    }

    canvas.drawPath(
      _hexPath!,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 0.4
        ..color = palette.accent.withValues(alpha: palette.hexAlpha),
    );
  }

  // ── Matrix rain ────────────────────────────────────────────────────────────

  /// Trail length. Shorter than the first attempt (14) — every extra step is
  /// one more glyph drawn per column per frame, and 10 is indistinguishable.
  static const _trail = 10;

  void _paintRain(Canvas canvas, Size size) {
    const fontSize = _CyberBackgroundState._fontSize;
    const chars = _CyberBackgroundState._matrixChars;
    _GlyphCache.usePalette(palette.rain);

    final elapsed = tick.inMilliseconds / 1000.0;
    final rows = size.height / fontSize + 40;

    for (var i = 0; i < drops.length; i += _columnStep) {
      // Advance deterministically from elapsed time so a column moves at the
      // same speed whatever the frame rate.
      final headRow = (drops[i] + elapsed * 30) % rows;
      final x = i * fontSize;

      for (var t = 0; t < _trail; t++) {
        final row = headRow - t;
        if (row < 0) continue;
        final y = row * fontSize;
        if (y > size.height) continue;

        // Head brightest, trail fading — the shape the canvas fade produces.
        final alpha = t == 0 ? 0.85 : (1 - t / _trail) * 0.45;

        // Stable per-cell glyph, so characters do not strobe every frame. The
        // web re-rolls each frame, but it draws over a persistent buffer, so
        // most of what you actually see there is old glyphs anyway.
        final rowIndex = row.floor();
        final seed = (i * 92821 + rowIndex * 68917) & 0x7fffffff;
        final charIndex = seed % chars.length;

        _GlyphCache.get(chars[charIndex], charIndex, alpha, fontSize)
            .paint(canvas, Offset(x, y));
      }
    }
  }

  // ── Node network ───────────────────────────────────────────────────────────

  void _advanceNodes(Size size) {
    for (final n in nodes) {
      n.x += n.vx;
      n.y += n.vy;
      n.pulse += 0.03;
      if (n.x < 0 || n.x > size.width) n.vx *= -1;
      if (n.y < 0 || n.y > size.height) n.vy *= -1;
    }
  }

  void _paintLinks(Canvas canvas) {
    final paint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 0.6;

    // Same 160px link radius as the web canvas. Compared squared, so the 1770
    // pair checks per frame cost no square roots — only the pairs that actually
    // link (a small fraction) pay for one.
    const radius = 160.0;
    const radiusSquared = radius * radius;

    for (var i = 0; i < nodes.length; i++) {
      for (var j = i + 1; j < nodes.length; j++) {
        final dx = nodes[i].x - nodes[j].x;
        final dy = nodes[i].y - nodes[j].y;
        final squared = dx * dx + dy * dy;
        if (squared >= radiusSquared) continue;
        final distance = math.sqrt(squared);
        paint.color = palette.accent
            .withValues(alpha: (1 - distance / radius) * palette.linkAlpha);
        canvas.drawLine(
          Offset(nodes[i].x, nodes[i].y),
          Offset(nodes[j].x, nodes[j].y),
          paint,
        );
      }
    }
  }

  void _paintNodes(Canvas canvas) {
    final paint = Paint()..style = PaintingStyle.fill;
    for (final n in nodes) {
      final glow = math.sin(n.pulse) * 0.5 + 0.5;
      paint.color = palette.accent.withValues(alpha: 0.4 + glow * 0.4);
      canvas.drawCircle(Offset(n.x, n.y), n.r + glow * 1.5, paint);
    }
  }

  // ── Radar sweep ────────────────────────────────────────────────────────────

  void _paintRadar(Canvas canvas, Size size) {
    final angle = (tick.inMilliseconds / 1000.0 * 0.72) % (math.pi * 2);
    final rx = size.width * 0.82;
    final ry = size.height * 0.22;
    final rr = math.min(size.width, size.height) * 0.14;
    final centre = Offset(rx, ry);

    final ring = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1
      ..color = palette.accent.withValues(alpha: 0.12);
    for (final s in const [0.33, 0.66, 1.0]) {
      canvas.drawCircle(centre, rr * s, ring);
    }

    final hair = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1
      ..color = palette.accent.withValues(alpha: 0.08);
    canvas.drawLine(Offset(rx - rr, ry), Offset(rx + rr, ry), hair);
    canvas.drawLine(Offset(rx, ry - rr), Offset(rx, ry + rr), hair);

    canvas.save();
    canvas.translate(rx, ry);
    canvas.rotate(angle);
    final sweep = Paint()
      ..shader = ui.Gradient.linear(
        Offset.zero,
        Offset(rr, 0),
        [
          palette.accent.withValues(alpha: 0.5),
          palette.accent.withValues(alpha: 0),
        ],
      );
    canvas.drawPath(
      Path()
        ..moveTo(0, 0)
        ..arcTo(Rect.fromCircle(center: Offset.zero, radius: rr), -0.35, 0.35,
            false)
        ..close(),
      sweep,
    );
    canvas.restore();
  }

  /// Repaint only when the 33ms bucket advances. `AnimatedBuilder` still rebuilds
  /// at vsync — that part is cheap — but the expensive `paint` runs at ~30fps.
  @override
  bool shouldRepaint(covariant _CyberPainter oldDelegate) =>
      oldDelegate._frameBucket != _frameBucket ||
      oldDelegate.palette != palette;
}
