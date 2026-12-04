/// Types for `POST /api/v1/identity/verify`.
///
/// One safety property is enforced by the type system rather than by discipline:
/// **[ScannedDocument] has no field for a plaintext National ID.** The digits are
/// hashed inside the scanner and only the digest leaves it. A shape that cannot
/// carry the number cannot leak it into widget state, a crash report, or an error
/// boundary that serialises its arguments.
///
/// This mirrors the web client, where the same guarantee is spelled
/// `Omit<ExtractedDocument, 'doc_number' | 'raw_ocr_text'>`. The reason it is
/// worth a type and not a code review: a live audit found sixteen National ID
/// digits stored in the clear in four separate places, including a whole OCR dump
/// in a free-text column.
library;

import 'dart:convert';

import 'package:crypto/crypto.dart';

/// The five methods the backend accepts, plus phone. Names match the Java enum
/// exactly — they are sent as the `method` discriminator.
enum VerificationMethod {
  idScan('ID_SCAN'),
  passportScan('PASSPORT_SCAN'),
  manualId('MANUAL_ID'),
  faceScan('FACE_SCAN'),
  nameSearch('NAME_SEARCH'),
  phoneSearch('PHONE_SEARCH');

  final String wire;
  const VerificationMethod(this.wire);
}

/// What the register concluded. Always present in the response, so a client never
/// infers the outcome from the shape of the payload.
enum VerificationOutcome {
  resolved('RESOLVED'),
  candidates('CANDIDATES'),
  ambiguous('AMBIGUOUS'),
  noMatch('NO_MATCH'),
  refused('REFUSED');

  final String wire;
  const VerificationOutcome(this.wire);

  static VerificationOutcome parse(String? raw) =>
      VerificationOutcome.values.firstWhere(
        (o) => o.wire == raw,
        orElse: () => VerificationOutcome.noMatch,
      );
}

/// A document read by the camera, sanitised at the point of extraction.
///
/// Note what is absent: no `nationalId`, no `rawOcrText`. For a national ID only
/// [nationalIdHash] survives. A passport number IS carried in the clear —
/// the schema stores passport numbers as text, and the backend expects
/// `passport` as a string.
class ScannedDocument {
  final ScanKind kind;

  /// SHA-256 of the digits, lower-case hex. Null for a passport.
  final String? nationalIdHash;

  /// Passport number, in the clear. Null for a national ID.
  final String? passport;

  /// Fields safe to show the officer so they can check the read was correct.
  /// Never includes the ID number itself.
  final String? surname;
  final String? givenNames;
  final String? dateOfBirth;
  final String? nationality;
  final String? sex;
  final String? expiryDate;

  /// How much of the document the parser was confident about, 0..1. Drives
  /// whether the UI suggests falling back to manual entry.
  final double confidence;

  const ScannedDocument({
    required this.kind,
    required this.confidence,
    this.nationalIdHash,
    this.passport,
    this.surname,
    this.givenNames,
    this.dateOfBirth,
    this.nationality,
    this.sex,
    this.expiryDate,
  });

  /// Masked display form. The most any surface in this system shows.
  String get maskedIdentifier =>
      kind == ScanKind.passport ? (passport ?? '—') : '••••••••';

  String get displayName =>
      [givenNames, surname].where((s) => s != null && s.isNotEmpty).join(' ');

  bool get isUsable =>
      kind == ScanKind.passport ? passport != null : nationalIdHash != null;
}

enum ScanKind { nationalId, passport }

/// Hash National ID digits the way the whole system does: SHA-256 over the
/// digits-only string, lower-case hex.
///
/// This convention is shared with the register's `national_id_hash` column, the
/// patrol and border scan paths, and the web's global search. A different
/// normalisation here would silently match nobody.
String hashNationalId(String raw) {
  final digitsOnly = raw.replaceAll(RegExp(r'\D'), '');
  return sha256.convert(utf8.encode(digitsOnly)).toString();
}

/// Digits of a candidate national ID, for length checks before hashing.
String nationalIdDigits(String raw) => raw.replaceAll(RegExp(r'\D'), '');

/// The identity the backend returned. Identity only — never the criminal record.
/// That is `/clearance-check`, a separate question with a separate permission.
class VerifiedSubject {
  final String id;
  final String? imsReference;
  final String? fullName;
  final String? dateOfBirth;
  final String? gender;
  final String? nationality;
  final String? passportNumber;

  /// Always the masked form when present — the register holds only a digest.
  final String? maskedNationalId;

  const VerifiedSubject({
    required this.id,
    this.imsReference,
    this.fullName,
    this.dateOfBirth,
    this.gender,
    this.nationality,
    this.passportNumber,
    this.maskedNationalId,
  });

  factory VerifiedSubject.fromJson(Map<String, dynamic> j) => VerifiedSubject(
        id: (j['id'] ?? '').toString(),
        imsReference: j['ims_reference'] as String?,
        fullName: j['full_name'] as String?,
        dateOfBirth: j['date_of_birth']?.toString(),
        gender: j['gender'] as String?,
        nationality: j['nationality'] as String?,
        passportNumber: j['passport_number'] as String?,
        maskedNationalId: j['national_id'] as String?,
      );
}

/// A face candidate. Never an identification on its own.
class FaceCandidate {
  final String suspectId;
  final String? mediaId;
  final String? imsReference;
  final String? fullName;
  final String? status;
  final int? threatLevel;
  final double similarity;
  final bool confirmed;

  const FaceCandidate({
    required this.suspectId,
    required this.similarity,
    this.mediaId,
    this.imsReference,
    this.fullName,
    this.status,
    this.threatLevel,
    this.confirmed = false,
  });

  factory FaceCandidate.fromJson(Map<String, dynamic> j) => FaceCandidate(
        suspectId: (j['suspect_id'] ?? '').toString(),
        mediaId: j['media_id']?.toString(),
        imsReference: j['ims_reference'] as String?,
        fullName: j['full_name'] as String?,
        status: j['status'] as String?,
        threatLevel: (j['threat_level'] as num?)?.toInt(),
        similarity: (j['similarity'] as num?)?.toDouble() ?? 0,
        confirmed: j['confirmed'] == true,
      );
}

/// The whole answer.
class VerificationResult {
  final VerificationMethod method;
  final VerificationOutcome outcome;
  final String? verificationId;
  final bool found;
  final int matchCount;

  /// Hardcoded false for a face scan whatever the score — a similarity is a
  /// proposal, not an identification.
  final bool identified;
  final bool requiresHumanConfirmation;

  /// True when a record matched but this clearance may not see it. Distinguishes
  /// "nobody" from "somebody you may not see".
  final bool withheld;

  final VerifiedSubject? subject;
  final List<FaceCandidate> candidates;

  /// Three states, never two: null means NIDA was never asked, which is an absent
  /// integration and not a failed check. A UI that renders those the same way is
  /// lying about one of them.
  final bool nidaChecked;
  final bool? nidaMatch;

  /// Face-match diagnostics, present only for FACE_SCAN.
  final int? corpusSize;
  final bool? corpusAvailable;
  final double? threshold;
  final String? model;

  const VerificationResult({
    required this.method,
    required this.outcome,
    required this.found,
    required this.matchCount,
    required this.identified,
    required this.requiresHumanConfirmation,
    required this.withheld,
    required this.nidaChecked,
    this.verificationId,
    this.subject,
    this.candidates = const [],
    this.nidaMatch,
    this.corpusSize,
    this.corpusAvailable,
    this.threshold,
    this.model,
  });

  factory VerificationResult.fromJson(
    Map<String, dynamic> j,
    VerificationMethod method,
  ) {
    final subject = j['subject'];
    return VerificationResult(
      method: method,
      outcome: VerificationOutcome.parse(j['outcome'] as String?),
      verificationId: j['verification_id']?.toString(),
      found: j['found'] == true,
      matchCount: (j['match_count'] as num?)?.toInt() ?? 0,
      identified: j['identified'] == true,
      requiresHumanConfirmation: j['requires_human_confirmation'] == true,
      withheld: j['withheld'] == true,
      subject: subject is Map
          ? VerifiedSubject.fromJson(subject.cast<String, dynamic>())
          : null,
      candidates: (j['candidates'] as List? ?? const [])
          .whereType<Map>()
          .map((c) => FaceCandidate.fromJson(c.cast<String, dynamic>()))
          .toList(),
      nidaChecked: j['nida_checked'] == true,
      nidaMatch: j['nida_match'] as bool?,
      corpusSize: (j['corpus_size'] as num?)?.toInt(),
      corpusAvailable: j['corpus_available'] as bool?,
      threshold: (j['threshold'] as num?)?.toDouble(),
      model: j['model'] as String?,
    );
  }
}

/// What this deployment can actually serve, from `GET /identity/capabilities`.
///
/// The threshold is read from here rather than hardcoded: a client that pinned
/// 0.62 would silently disagree with the server the day it is retuned.
class IdentityCapabilities {
  final List<String> methods;
  final double faceMatchThreshold;
  final String faceModel;
  final int faceEmbeddingDimension;
  final int faceMatchMaxCandidates;
  final bool nidaLive;
  final bool verificationLogGeneralised;
  final Map<String, dynamic> faceMatch;

  const IdentityCapabilities({
    required this.methods,
    required this.faceMatchThreshold,
    required this.faceModel,
    required this.faceEmbeddingDimension,
    required this.faceMatchMaxCandidates,
    required this.nidaLive,
    required this.verificationLogGeneralised,
    required this.faceMatch,
  });

  /// Whether the server has a corpus worth matching against. A button that always
  /// answers "no match" is worse than a button that is not offered.
  bool get faceMatchAvailable {
    final available = faceMatch['available'];
    if (available is bool) return available;
    final size = faceMatch['corpus_size'];
    return size is num && size > 0;
  }

  String? get faceMatchUnavailableReason =>
      faceMatch['reason'] as String? ?? faceMatch['status'] as String?;

  factory IdentityCapabilities.fromJson(Map<String, dynamic> j) =>
      IdentityCapabilities(
        methods: (j['methods'] as List? ?? const []).map((e) => '$e').toList(),
        faceMatchThreshold: (j['face_match_threshold'] as num?)?.toDouble() ?? 0.62,
        faceModel: (j['face_model'] ?? 'unknown').toString(),
        faceEmbeddingDimension:
            (j['face_embedding_dimension'] as num?)?.toInt() ?? 512,
        faceMatchMaxCandidates:
            (j['face_match_max_candidates'] as num?)?.toInt() ?? 5,
        nidaLive: j['nida_live'] == true,
        verificationLogGeneralised: j['verification_log_generalised'] == true,
        faceMatch: (j['face_match'] as Map?)?.cast<String, dynamic>() ?? const {},
      );
}
