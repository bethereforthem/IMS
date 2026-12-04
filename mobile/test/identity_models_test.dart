/// Response parsing, and the three-state facts it must not flatten.
library;

import 'package:flutter_test/flutter_test.dart';
import 'package:ims_mobile/features/clearance/data/clearance_models.dart';
import 'package:ims_mobile/features/identity/data/face_embedder.dart';
import 'package:ims_mobile/features/identity/data/identity_models.dart';

void main() {
  group('verification outcome', () {
    test('parses every backend outcome', () {
      expect(VerificationOutcome.parse('RESOLVED'), VerificationOutcome.resolved);
      expect(
          VerificationOutcome.parse('CANDIDATES'), VerificationOutcome.candidates);
      expect(VerificationOutcome.parse('AMBIGUOUS'), VerificationOutcome.ambiguous);
      expect(VerificationOutcome.parse('NO_MATCH'), VerificationOutcome.noMatch);
      expect(VerificationOutcome.parse('REFUSED'), VerificationOutcome.refused);
    });

    test('an unknown outcome does not become a resolution', () {
      expect(VerificationOutcome.parse('SOMETHING_NEW'),
          VerificationOutcome.noMatch);
      expect(VerificationOutcome.parse(null), VerificationOutcome.noMatch);
    });
  });

  group('withheld is not no-match', () {
    test('found with a null subject means classified above the caller', () {
      final result = VerificationResult.fromJson({
        'method': 'MANUAL_ID',
        'outcome': 'RESOLVED',
        'found': true,
        'match_count': 1,
        'identified': true,
        'requires_human_confirmation': false,
        'candidates': [],
        'nida_checked': false,
        'nida_match': null,
        'subject': null,
        'withheld': true,
      }, VerificationMethod.manualId);

      expect(result.found, isTrue);
      expect(result.subject, isNull);
      // The distinction the UI banner depends on. If this ever reads as a miss,
      // an officer is told nobody exists when somebody does.
      expect(result.withheld, isTrue);
    });
  });

  group('NIDA is three states, not two', () {
    test('not checked is distinguishable from not found', () {
      final notChecked = VerificationResult.fromJson({
        'outcome': 'NO_MATCH',
        'found': false,
        'match_count': 0,
        'identified': false,
        'requires_human_confirmation': false,
        'withheld': false,
        'nida_checked': false,
        'nida_match': null,
      }, VerificationMethod.manualId);

      final checkedAndAbsent = VerificationResult.fromJson({
        'outcome': 'NO_MATCH',
        'found': false,
        'match_count': 0,
        'identified': false,
        'requires_human_confirmation': false,
        'withheld': false,
        'nida_checked': true,
        'nida_match': false,
      }, VerificationMethod.manualId);

      expect(notChecked.nidaChecked, isFalse);
      expect(notChecked.nidaMatch, isNull);
      expect(checkedAndAbsent.nidaChecked, isTrue);
      expect(checkedAndAbsent.nidaMatch, isFalse);
    });
  });

  group('face scan is advisory', () {
    test('candidates parse with their scores and never claim identification', () {
      final result = VerificationResult.fromJson({
        'identified': false,
        'requires_human_confirmation': true,
        'outcome': 'CANDIDATES',
        'found': false,
        'match_count': 0,
        'withheld': false,
        'nida_checked': false,
        'threshold': 0.62,
        'model': 'arcface-512',
        'corpus_size': 140,
        'corpus_available': true,
        'candidates': [
          {
            'suspect_id': 'abc',
            'full_name': 'Test Person',
            'similarity': 0.71,
            'status': 'WANTED',
            'threat_level': 4,
            'confirmed': false,
          }
        ],
      }, VerificationMethod.faceScan);

      expect(result.identified, isFalse);
      expect(result.requiresHumanConfirmation, isTrue);
      expect(result.candidates.single.similarity, closeTo(0.71, 1e-9));
      expect(result.threshold, 0.62);
    });
  });

  group('capabilities', () {
    test('reads the server threshold rather than assuming one', () {
      final caps = IdentityCapabilities.fromJson({
        'methods': ['ID_SCAN', 'MANUAL_ID'],
        'face_match_threshold': 0.7,
        'face_model': 'arcface-512',
        'face_embedding_dimension': 512,
        'face_match_max_candidates': 5,
        'nida_live': false,
        'verification_log_generalised': true,
        'face_match': {'available': true, 'corpus_size': 12},
      });
      expect(caps.faceMatchThreshold, 0.7);
      expect(caps.faceEmbeddingDimension, 512);
      expect(caps.faceMatchAvailable, isTrue);
    });

    test('an empty corpus is unavailable, so no button always says no match', () {
      final caps = IdentityCapabilities.fromJson({
        'face_match': {'available': false, 'corpus_size': 0},
      });
      expect(caps.faceMatchAvailable, isFalse);
    });
  });

  group('embedding normalisation', () {
    test('produces a unit vector so the dot product is a cosine', () {
      final v = FaceEmbedder.l2Normalise([3, 4]);
      expect(v[0], closeTo(0.6, 1e-9));
      expect(v[1], closeTo(0.8, 1e-9));

      final magnitude =
          v.fold<double>(0, (sum, x) => sum + x * x);
      expect(magnitude, closeTo(1.0, 1e-9));
    });

    test('a zero vector is returned unchanged rather than producing NaN', () {
      // A NaN propagates through the server's dot product and sorts
      // unpredictably — it can land above the threshold and propose a stranger.
      final v = FaceEmbedder.l2Normalise([0, 0, 0]);
      expect(v.every((x) => x == 0), isTrue);
      expect(v.any((x) => x.isNaN), isFalse);
    });
  });

  group('clearance verdict', () {
    test('parses the trichotomy', () {
      expect(ClearanceVerdict.parse('CLEAR'), ClearanceVerdict.clear);
      expect(ClearanceVerdict.parse('NOT_CLEAR'), ClearanceVerdict.notClear);
      expect(ClearanceVerdict.parse('PARTIAL'), ClearanceVerdict.partial);
    });

    test('an unknown verdict NEVER reads as clear', () {
      // Being wrong towards "look at this" is the safe direction.
      expect(ClearanceVerdict.parse('SOMETHING_NEW'), ClearanceVerdict.partial);
      expect(ClearanceVerdict.parse(null), ClearanceVerdict.partial);
    });
  });

  group('disclosure tier', () {
    test('defaults to the least disclosure, not the most', () {
      expect(DisclosureTier.parse('FULL'), DisclosureTier.full);
      expect(DisclosureTier.parse('STANDARD'), DisclosureTier.standard);
      expect(DisclosureTier.parse(null), DisclosureTier.resultOnly);
      expect(DisclosureTier.parse('NONSENSE'), DisclosureTier.resultOnly);
    });
  });

  group('clearance result', () {
    test('carries withheld, ambiguous and inconclusive separately', () {
      final result = ClearanceResult.fromJson({
        'verdict': 'NOT_CLEAR',
        'tier': 'RESULT_ONLY',
        'found': true,
        'withheld': true,
        'ambiguous': false,
        'inconclusive': true,
        'kinds': ['WARRANT'],
        'record_count': 1,
        'records': [],
        'reasons': [],
        'threat_level': 4,
        'owning_institution': 'RIB',
      });
      expect(result.verdict, ClearanceVerdict.notClear);
      expect(result.tier, DisclosureTier.resultOnly);
      expect(result.withheld, isTrue);
      expect(result.inconclusive, isTrue);
      expect(result.ambiguous, isFalse);
      expect(result.threatLevel, 4);
    });
  });
}
