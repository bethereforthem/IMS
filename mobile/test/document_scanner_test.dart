/// Document parsing.
///
/// These are the checks that stop a misread becoming a wrong identification.
/// Everything here is a pure function called statically, so no camera, no plugin
/// binding and no device are involved.
library;

import 'package:flutter_test/flutter_test.dart';
import 'package:ims_mobile/features/identity/data/document_scanner.dart';
import 'package:ims_mobile/features/identity/data/identity_models.dart';

void main() {
  group('ICAO 9303 check digit', () {
    // Worked examples, verified by hand against the 7-3-1 weighting rather than
    // copied — a mis-transcribed "expected" value is a test that certifies a bug.
    test('matches the specification examples', () {
      // D=13: 13*7 + 2*3 + 3*1 + 1*7 + 4*3 + 5*1 + 8*7 + 9*3 + 0*1
      //     + 7*7 + 3*3 + 4*1 = 269 -> 9
      expect(DocumentScanner.checkDigit('D23145890734'), '9');
      // 3*7 + 4*3 + 0*1 + 7*7 + 2*3 + 5*1 = 93 -> 3
      expect(DocumentScanner.checkDigit('340725'), '3');
      // A=10, B=11: 10*7 + 11*3 + 2*1 + 1*7 + 3*3 + 4*1 = 125 -> 5
      expect(DocumentScanner.checkDigit('AB2134<<<'), '5');
    });

    test('treats filler as zero', () {
      expect(DocumentScanner.checkDigit('<<<<<<'), '0');
    });

    test('weights cycle 7-3-1, so transpositions are caught', () {
      // The whole reason a check digit exists: swapping two adjacent characters
      // must change the digit, or a misread passes silently.
      final a = DocumentScanner.checkDigit('123456789');
      final b = DocumentScanner.checkDigit('213456789');
      expect(a, isNot(b));
    });
  });

  group('MRZ dates', () {
    test('parses YYMMDD', () {
      expect(DocumentScanner.mrzDate('900115'), '1990-01-15');
    });

    test('resolves the century so a birth date is not read as the future', () {
      // A two-digit year far ahead of now belongs to the previous century.
      final farAhead = (DateTime.now().year % 100 + 40) % 100;
      final raw = '${farAhead.toString().padLeft(2, '0')}0101';
      final parsed = DocumentScanner.mrzDate(raw);
      expect(parsed, startsWith('19'));
    });

    test('rejects anything that is not six digits', () {
      expect(DocumentScanner.mrzDate('90011'), isNull);
      expect(DocumentScanner.mrzDate('9001AB'), isNull);
      expect(DocumentScanner.mrzDate(''), isNull);
    });
  });

  group('passport MRZ', () {
    // A synthetic TD3 pair. Not a real passport.
    //
    // Line 2 is BUILT with the check-digit function rather than hand-written,
    // because a hand-written MRZ with wrong check digits scores zero confidence
    // and the test then cannot tell a working parser from a broken one. This is
    // not circular: checkDigit is pinned independently above against worked
    // examples, so what is exercised here is the parser's field offsets.
    const line1 = 'P<RWAUWIMANA<<CLAUDINE<<<<<<<<<<<<<<<<<<<<<<<';

    String buildLine2({
      String number = 'PC1234567',
      String nationality = 'RWA',
      String dob = '900115',
      String sex = 'F',
      String expiry = '300101',
      String personal = '12345678',
    }) {
      final n = number.padRight(9, '<');
      final p = personal.padRight(14, '<');
      final numberCd = DocumentScanner.checkDigit(n);
      final dobCd = DocumentScanner.checkDigit(dob);
      final expiryCd = DocumentScanner.checkDigit(expiry);
      final personalCd = DocumentScanner.checkDigit(p);
      final composite = DocumentScanner.checkDigit(
          '$n$numberCd$dob$dobCd$expiry$expiryCd$p$personalCd');
      return '$n$numberCd$nationality$dob$dobCd$sex'
          '$expiry$expiryCd$p$personalCd$composite';
    }

    final line2 = buildLine2();

    test('the synthetic line 2 is exactly 44 characters', () {
      // If this drifts, every substring offset below is silently reading the
      // wrong field and the other tests become meaningless.
      expect(line2.length, 44);
    });

    test('extracts number, name, nationality and dates', () {
      final doc = DocumentScanner.parsePassport('$line1\n$line2');
      expect(doc, isNotNull);
      expect(doc!.kind, ScanKind.passport);
      expect(doc.passport, 'PC1234567');
      expect(doc.surname, 'UWIMANA');
      expect(doc.givenNames, 'CLAUDINE');
      expect(doc.nationality, 'RWA');
      expect(doc.sex, 'F');
      expect(doc.dateOfBirth, '1990-01-15');
    });

    test('a passport carries its number in the clear, and no ID hash', () {
      // The schema stores passport numbers as text; only the National ID is
      // hash-only. Conflating the two would either leak an ID or break passports.
      final doc = DocumentScanner.parsePassport('$line1\n$line2');
      expect(doc!.passport, isNotNull);
      expect(doc.nationalIdHash, isNull);
    });

    test('tolerates OCR spacing and guillemets for the filler character', () {
      final noisy = '${line1.replaceAll('<', '«')}\n$line2';
      final doc = DocumentScanner.parsePassport(noisy);
      expect(doc, isNotNull);
      expect(doc!.surname, 'UWIMANA');
    });

    test('returns null when there is no MRZ', () {
      expect(DocumentScanner.parsePassport('REPUBLIC OF RWANDA\nPASSPORT'),
          isNull);
    });

    test('a clean read verifies all three check digits', () {
      final good = DocumentScanner.parsePassport('$line1\n$line2');
      expect(good!.confidence, 1.0);
    });

    test('a corrupted check digit lowers confidence', () {
      final good = DocumentScanner.parsePassport('$line1\n$line2');
      // Flip the passport-number check digit at offset 9 to something else.
      final wrong = line2[9] == '0' ? '1' : '0';
      final bad = DocumentScanner.parsePassport(
          '$line1\n${line2.substring(0, 9)}$wrong${line2.substring(10)}');

      // Still parsed — a misread is reported, not swallowed — but flagged, which
      // is what makes the UI offer manual entry instead of proceeding silently.
      expect(bad, isNotNull);
      expect(bad!.confidence, lessThan(good!.confidence));
      expect(bad.confidence, closeTo(2 / 3, 1e-9));
    });
  });

  group('Rwandan national ID', () {
    test('accepts a well-formed 16-digit number', () {
      expect(DocumentScanner.looksLikeRwandanNid('1199080012345678'), isTrue);
    });

    test('rejects a wrong length, prefix or year', () {
      expect(DocumentScanner.looksLikeRwandanNid('119908001234567'), isFalse);
      expect(DocumentScanner.looksLikeRwandanNid('9199080012345678'), isFalse);
      expect(DocumentScanner.looksLikeRwandanNid('1289080012345678'), isFalse);
    });

    test('extracts a spaced number from OCR text', () {
      final doc =
          DocumentScanner.parseNationalId('ID No\n1 1990 8 0012345 6 78\n');
      expect(doc, isNotNull);
      expect(doc!.kind, ScanKind.nationalId);
      expect(doc.nationalIdHash, isNotNull);
      expect(doc.confidence, 1.0);
    });

    test('THE SAFETY PROPERTY: the plaintext ID never survives extraction', () {
      const digits = '1199080012345678';
      final doc = DocumentScanner.parseNationalId('ID: $digits');
      expect(doc, isNotNull);

      // Only the digest exists. There is no field on ScannedDocument that could
      // hold the number, which is the point — a shape that cannot carry it
      // cannot leak it into widget state or a crash report.
      expect(doc!.nationalIdHash, hashNationalId(digits));
      expect(doc.nationalIdHash, isNot(contains(digits)));
      expect(doc.maskedIdentifier, isNot(contains(digits)));

      // And the whole serialised object, whatever we later add to it.
      final rendered = [
        doc.maskedIdentifier,
        doc.displayName,
        doc.surname,
        doc.givenNames,
        doc.dateOfBirth,
        doc.nationality,
      ].join('|');
      expect(rendered, isNot(contains(digits)));
    });

    test('prefers a plausible NID over an unrelated 16-digit run', () {
      // A barcode or serial elsewhere on the card must not win.
      final doc = DocumentScanner.parseNationalId(
          'SERIAL 9999999999999999\nID 1199080012345678');
      expect(doc!.nationalIdHash, hashNationalId('1199080012345678'));
    });
  });

  group('National ID hashing', () {
    test('is SHA-256 over the digits only, lower-case hex', () {
      // Must match the register's national_id_hash convention exactly, or the
      // lookup silently matches nobody.
      final a = hashNationalId('1 1990 8 0012345 6 78');
      final b = hashNationalId('1199080012345678');
      expect(a, b);
      expect(a, matches(RegExp(r'^[0-9a-f]{64}$')));
    });

    test('strips every non-digit, however the officer typed it', () {
      expect(hashNationalId('1-1990-8-0012345-6-78'),
          hashNationalId('1199080012345678'));
    });
  });
}
