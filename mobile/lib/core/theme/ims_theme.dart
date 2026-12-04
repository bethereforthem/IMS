/// Colour and type for the app.
///
/// The system palette is dark blue, dark green and white, matching the web
/// client. Two rules carried over from there, both learned the hard way:
///
/// * **Institution colour is chrome, not data.** An institution accent may tint a
///   header or a crest tile. It must never colour a chart mark or a status chip —
///   a red that means "RIB" in one place and "critical" in another means neither.
/// * **Status colours are reserved.** The four severity colours below are used for
///   severity and nothing else.
///
/// Everything is defined for light and dark. An officer works in a vehicle at
/// night and in direct equatorial sun in the same shift; neither mode is the
/// afterthought.
library;

import 'package:flutter/material.dart';

import '../rbac/rbac.dart';

abstract final class ImsColors {
  /// Brand blue — the chrome colour, and the seed for the light scheme.
  static const brandBlue = Color(0xFF123A6B);
  static const brandBlueLight = Color(0xFF27548A);

  /// Brand green — used for the operator's own figures and for positive verdicts.
  static const brandGreen = Color(0xFF17805A);

  /// Surfaces, matching the web's slate ramp so the two clients look like one
  /// system when an officer moves between them.
  static const darkSurface = Color(0xFF020617);
  static const darkSurfaceRaised = Color(0xFF0F172A);
  static const lightSurface = Color(0xFFF1F5F9);
  static const lightSurfaceRaised = Color(0xFFFFFFFF);

  // ── Reserved status colours ────────────────────────────────────────────────
  // Chosen to hold up against the two surfaces above and to stay separable under
  // deuteranopia — severity is the one thing on this screen that must never be
  // misread.
  static const critical = Color(0xFFB4232B);
  static const high = Color(0xFFC2610A);
  static const medium = Color(0xFF9A7B0A);
  static const low = Color(0xFF2D6CB0);
  static const clear = Color(0xFF17805A);

  /// Institution accents. Chrome only — see the note above.
  static const institutionAccents = <Institution, Color>{
    Institution.niss: Color(0xFF123A6B),
    Institution.rnp: Color(0xFF1D4E89),
    Institution.rib: Color(0xFF14532D),
    Institution.rdf: Color(0xFF3F4A23),
    Institution.rcs: Color(0xFF5B3A1E),
    Institution.villageLeader: Color(0xFF0F5F5C),
    Institution.international: Color(0xFF3B2E6B),
    Institution.system: Color(0xFF334155),
  };

  static Color accentFor(Institution institution) =>
      institutionAccents[institution] ?? institutionAccents[Institution.system]!;
}

/// Severity, as the backend reports it on alerts and clearance verdicts.
Color severityColour(String? severity) => switch (severity?.toUpperCase()) {
      'CRITICAL' => ImsColors.critical,
      'HIGH' => ImsColors.high,
      'MEDIUM' => ImsColors.medium,
      'LOW' => ImsColors.low,
      _ => ImsColors.low,
    };

abstract final class ImsTheme {
  static ThemeData light(Institution institution) =>
      _build(Brightness.light, institution);

  static ThemeData dark(Institution institution) =>
      _build(Brightness.dark, institution);

  static ThemeData _build(Brightness brightness, Institution institution) {
    final isDark = brightness == Brightness.dark;
    final accent = ImsColors.accentFor(institution);

    final scheme = ColorScheme.fromSeed(
      seedColor: ImsColors.brandBlue,
      brightness: brightness,
      surface: isDark ? ImsColors.darkSurface : ImsColors.lightSurface,
      error: ImsColors.critical,
    );

    return ThemeData(
      useMaterial3: true,
      colorScheme: scheme,
      scaffoldBackgroundColor: scheme.surface,

      // Minimum 48dp targets throughout: this is used one-handed, in gloves,
      // in a moving vehicle.
      materialTapTargetSize: MaterialTapTargetSize.padded,

      appBarTheme: AppBarTheme(
        backgroundColor: isDark ? ImsColors.darkSurfaceRaised : accent,
        foregroundColor: Colors.white,
        elevation: 0,
        centerTitle: false,
        titleTextStyle: const TextStyle(
          fontSize: 19,
          fontWeight: FontWeight.w600,
          color: Colors.white,
        ),
      ),

      cardTheme: CardThemeData(
        color: isDark ? ImsColors.darkSurfaceRaised : ImsColors.lightSurfaceRaised,
        elevation: isDark ? 0 : 1,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(12),
          side: BorderSide(
            color: isDark ? const Color(0xFF1E293B) : const Color(0xFFE2E8F0),
          ),
        ),
      ),

      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: accent,
          foregroundColor: Colors.white,
          minimumSize: const Size(double.infinity, 52),
          textStyle: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        ),
      ),

      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          minimumSize: const Size(double.infinity, 52),
          textStyle: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        ),
      ),

      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: isDark ? ImsColors.darkSurfaceRaised : ImsColors.lightSurfaceRaised,
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(10),
          borderSide: BorderSide(
            color: isDark ? const Color(0xFF334155) : const Color(0xFFCBD5E1),
          ),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(10),
          borderSide: BorderSide(
            color: isDark ? const Color(0xFF334155) : const Color(0xFFCBD5E1),
          ),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(10),
          borderSide: BorderSide(color: accent, width: 2),
        ),
      ),

      chipTheme: ChipThemeData(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(6)),
        side: BorderSide.none,
      ),

      dividerTheme: DividerThemeData(
        color: isDark ? const Color(0xFF1E293B) : const Color(0xFFE2E8F0),
        space: 1,
        thickness: 1,
      ),

      snackBarTheme: SnackBarThemeData(
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
      ),
    );
  }
}
