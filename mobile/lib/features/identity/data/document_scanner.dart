/// Reading an identity document with the camera.
///
/// **Sanitisation happens inside extraction, not in the caller.** By the time a
/// [ScannedDocument] exists the National ID digits are already a digest and the
/// raw OCR text has been dropped. A caller that forgets to sanitise cannot
/// therefore leak anything, because there is nothing left to leak — and there is
/// no code path that produces a document object with the number still attached.
///
/// The OCR dump matters as much as the number. A live audit found the whole
/// recognised text of a national ID stored in a free-text column: sixteen digits
/// in the clear, in a field no redaction pass would reliably find.
library;

import 'package:google_mlkit_text_recognition/google_mlkit_text_recognition.dart';

import 'identity_models.dart';

class DocumentScanner {
  final TextRecognizer _recogniser =
      TextRecognizer(script: TextRecognitionScript.latin);

  Future<void> dispose() => _recogniser.close();

  /// Read [kind] from the image at [imagePath].
  ///
  /// Returns null when nothing usable was found — a blurred frame, or the camera
  /// pointed at a table. The caller keeps scanning; it is not an error state.
  Future<ScannedDocument?> scan(String imagePath, ScanKind kind) async {
    final input = InputImage.fromFilePath(imagePath);
    final recognised = await _recogniser.processImage(input);
    final text = recognised.text;
    if (text.trim().isEmpty) return null;

    // From here on, `text` must not escape this function in any form.
    return switch (kind) {
      ScanKind.passport => parsePassport(text),
      ScanKind.nationalId => parseNationalId(text),
    };
  }

  // ---------------------------------------------------------------------------
  // Passport — ICAO 9303 TD3 machine-readable zone
  // ---------------------------------------------------------------------------

  /// Parse the two 44-character MRZ lines at the foot of a passport.
  ///
  /// The MRZ is parsed rather than the printed page because it is fixed-width,
  /// checksummed, and in a font designed to be machine-read. Reading the printed
  /// fields instead is what makes passport scanners unreliable.
  ///
  /// Public so the parser can be exercised against real MRZ strings in
  /// `test/document_scanner_test.dart` without a camera or a plugin binding.
  static ScannedDocument? parsePassport(String text) {
    // OCR frequently reads the filler character as a guillemet and inserts
    // spaces. Normalise before matching so a good read is not rejected on
    // punctuation.
    final lines = text
        .split('\n')
        .map((l) => l
            .replaceAll(' ', '')
            .replaceAll('«', '<')
            .replaceAll('»', '<')
            .toUpperCase())
        .where((l) => l.length >= 40)
        .toList();

    if (lines.length < 2) return null;

    // Find the adjacent pair that looks like TD3: line 1 starts with P.
    for (var i = 0; i < lines.length - 1; i++) {
      final l1 = _padTo44(lines[i]);
      final l2 = _padTo44(lines[i + 1]);
      if (!l1.startsWith('P')) continue;

      final names = l1.substring(5, 44).split('<<');
      final surname = _mrzName(names.isNotEmpty ? names[0] : '');
      final given = _mrzName(names.length > 1 ? names[1] : '');

      final passportNumber = l2.substring(0, 9).replaceAll('<', '').trim();
      if (passportNumber.isEmpty) continue;

      final nationality = l2.substring(10, 13).replaceAll('<', '');
      final dob = mrzDate(l2.substring(13, 19));
      final sex = l2.substring(20, 21).replaceAll('<', '');
      final expiry = mrzDate(l2.substring(21, 27));

      // Check digits are what make a misread detectable rather than silent.
      final numberOk = checkDigit(l2.substring(0, 9)) == l2.substring(9, 10);
      final dobOk = checkDigit(l2.substring(13, 19)) == l2.substring(19, 20);
      final expiryOk = checkDigit(l2.substring(21, 27)) == l2.substring(27, 28);

      final passed = [numberOk, dobOk, expiryOk].where((b) => b).length;

      return ScannedDocument(
        kind: ScanKind.passport,
        passport: passportNumber,
        surname: surname,
        givenNames: given,
        dateOfBirth: dob,
        nationality: nationality.isEmpty ? null : nationality,
        sex: sex.isEmpty ? null : sex,
        expiryDate: expiry,
        // Confidence is the fraction of check digits that verified. The UI uses
        // it to decide whether to suggest manual entry; it is never used to
        // decide whether to send the scan.
        confidence: passed / 3,
      );
    }
    return null;
  }

  static String _padTo44(String line) =>
      line.length >= 44 ? line.substring(0, 44) : line.padRight(44, '<');

  static String _mrzName(String raw) =>
      raw.replaceAll('<', ' ').trim().replaceAll(RegExp(r'\s+'), ' ');

  /// MRZ dates are YYMMDD with no century. The window below follows ICAO
  /// practice: a two-digit year more than a few years ahead is a birth date in
  /// the previous century, not a date in the future.
  static String? mrzDate(String raw) {
    if (raw.length != 6 || !RegExp(r'^\d{6}$').hasMatch(raw)) return null;
    final yy = int.parse(raw.substring(0, 2));
    final mm = raw.substring(2, 4);
    final dd = raw.substring(4, 6);
    final nowYy = DateTime.now().year % 100;
    final century = yy > nowYy + 10 ? 1900 : 2000;
    return '${century + yy}-$mm-$dd';
  }

  /// ICAO 9303 check digit: weights 7,3,1 cycling, digits as themselves,
  /// A-Z as 10-35, filler as 0.
  ///
  /// Public because it is a pure function with published test vectors, and the
  /// alternative — trusting it by inspection — is how a passport scanner ends up
  /// silently accepting misreads.
  static String checkDigit(String field) {
    const weights = [7, 3, 1];
    var sum = 0;
    for (var i = 0; i < field.length; i++) {
      final c = field.codeUnitAt(i);
      int value;
      if (c >= 48 && c <= 57) {
        value = c - 48;
      } else if (c >= 65 && c <= 90) {
        value = c - 55;
      } else {
        value = 0; // filler and anything unrecognised
      }
      sum += value * weights[i % 3];
    }
    return (sum % 10).toString();
  }

  // ---------------------------------------------------------------------------
  // Rwandan national ID
  // ---------------------------------------------------------------------------

  /// Extract the 16-digit National ID and hash it immediately.
  ///
  /// The card has no MRZ, so this works on the printed number. Everything else on
  /// the card is deliberately ignored: the name as printed is not needed — the
  /// register is asked who the number belongs to, and taking a name from OCR
  /// would invite comparing it against the answer, which is a judgement no OCR
  /// read should be trusted to make.
  static ScannedDocument? parseNationalId(String text) {
    // Digits may be spaced or hyphenated in groups on the card.
    final candidates = RegExp(r'(?:\d[\s-]?){15}\d')
        .allMatches(text)
        .map((m) => m.group(0)!.replaceAll(RegExp(r'\D'), ''))
        .where((d) => d.length == 16)
        .toList();

    if (candidates.isEmpty) return null;

    // A Rwandan NID begins with 1 (Rwandan) or 2 (foreign resident), then a
    // four-digit year of birth. Preferring a candidate that fits the shape avoids
    // latching onto a 16-digit run from a barcode or a document serial.
    final best = candidates.firstWhere(
      looksLikeRwandanNid,
      orElse: () => candidates.first,
    );

    return ScannedDocument(
      kind: ScanKind.nationalId,
      // Hashed here, at the point of extraction. The digits are a local in this
      // method and are never returned, stored, or logged.
      nationalIdHash: hashNationalId(best),
      confidence: looksLikeRwandanNid(best) ? 1.0 : 0.5,
    );
  }

  static bool looksLikeRwandanNid(String digits) {
    if (digits.length != 16) return false;
    final first = digits[0];
    if (first != '1' && first != '2' && first != '3') return false;
    final year = int.tryParse(digits.substring(1, 5));
    if (year == null) return false;
    return year >= 1900 && year <= DateTime.now().year;
  }
}
