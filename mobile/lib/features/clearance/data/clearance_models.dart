/// Types for `POST /api/v1/clearance-check`.
///
/// The verdict is a **trichotomy**, and flattening it to a boolean is the thing
/// to avoid. `PARTIAL` means "something to note rather than to stop for" — an
/// open journey, a community report, an ambiguous identifier, or a source that
/// could not answer. Rendering that as either CLEAR or NOT_CLEAR misinforms an
/// officer at exactly the moment they are deciding whether to detain somebody.
///
/// `clear` is also present in the response as a boolean, and it is true only for
/// CLEAR. It is deliberately not used as the primary field here for the reason
/// above.
library;

/// What the register concluded.
enum ClearanceVerdict {
  /// The register holds nothing.
  clear('CLEAR'),

  /// An adverse record: wanted or Interpol-flagged status, an active warrant, an
  /// Interpol notice, a watchlist entry, an open desertion, an unanswered
  /// convocation, or an active or escaped custody spell.
  notClear('NOT_CLEAR'),

  /// Something to note, not something to stop for.
  partial('PARTIAL');

  final String wire;
  const ClearanceVerdict(this.wire);

  static ClearanceVerdict parse(String? raw) => switch (raw) {
        'CLEAR' => ClearanceVerdict.clear,
        'NOT_CLEAR' => ClearanceVerdict.notClear,
        // An unrecognised verdict must never read as CLEAR. Defaulting to
        // PARTIAL means a future verdict the app does not know about presents as
        // "look at this", which is the safe direction to be wrong in.
        _ => ClearanceVerdict.partial,
      };
}

/// How much the caller was told. Chosen server-side from permissions and
/// clearance, never from the request.
enum DisclosureTier {
  /// `nid:scan:result_only` — verdict, threat level and owning institution. No
  /// identity, no reasons. This is a village leader's tier.
  resultOnly('RESULT_ONLY'),

  /// `nid:scan` — plus record kinds and dates. No case content.
  standard('STANDARD'),

  /// `suspects:read` and clearance for the subject — the 360° profile.
  full('FULL');

  final String wire;
  const DisclosureTier(this.wire);

  static DisclosureTier parse(String? raw) => switch (raw) {
        'FULL' => DisclosureTier.full,
        'STANDARD' => DisclosureTier.standard,
        _ => DisclosureTier.resultOnly,
      };
}

class ClearanceRecord {
  final String kind;
  final String? reference;
  final String? date;
  final String? detail;
  final String? institution;

  const ClearanceRecord({
    required this.kind,
    this.reference,
    this.date,
    this.detail,
    this.institution,
  });

  factory ClearanceRecord.fromJson(Map<String, dynamic> j) => ClearanceRecord(
        kind: (j['kind'] ?? '').toString(),
        reference: j['reference']?.toString(),
        date: j['date']?.toString(),
        detail: j['detail']?.toString(),
        institution: j['institution']?.toString(),
      );

  /// Human label for a record kind.
  String get label => kind
      .replaceAll('_', ' ')
      .toLowerCase()
      .split(' ')
      .map((w) => w.isEmpty ? w : w[0].toUpperCase() + w.substring(1))
      .join(' ');
}

class ClearanceResult {
  final ClearanceVerdict verdict;
  final DisclosureTier tier;
  final bool found;
  final String? checkedAt;

  final String? subjectStatus;
  final int? threatLevel;
  final String? owningInstitution;

  /// A record the caller may not read still makes the person NOT_CLEAR. This
  /// flag is the system's one deliberate existence-disclosure channel — it says
  /// "there is something here you are not cleared to see", which is materially
  /// different from "there is nothing here".
  final bool withheld;

  /// More than one person matched the identifier.
  final bool ambiguous;

  /// A source could not answer, so the verdict is based on incomplete data.
  /// Never present this as CLEAR.
  final bool inconclusive;

  final List<String> kinds;
  final int recordCount;
  final List<ClearanceRecord> records;
  final List<String> reasons;
  final Map<String, dynamic>? subject;

  const ClearanceResult({
    required this.verdict,
    required this.tier,
    required this.found,
    required this.withheld,
    required this.ambiguous,
    required this.inconclusive,
    required this.kinds,
    required this.recordCount,
    required this.records,
    required this.reasons,
    this.checkedAt,
    this.subjectStatus,
    this.threatLevel,
    this.owningInstitution,
    this.subject,
  });

  factory ClearanceResult.fromJson(Map<String, dynamic> j) => ClearanceResult(
        verdict: ClearanceVerdict.parse(j['verdict'] as String?),
        tier: DisclosureTier.parse(j['tier'] as String?),
        found: j['found'] == true,
        checkedAt: j['checked_at']?.toString(),
        subjectStatus: j['subject_status'] as String?,
        threatLevel: (j['threat_level'] as num?)?.toInt(),
        owningInstitution: j['owning_institution'] as String?,
        withheld: j['withheld'] == true,
        ambiguous: j['ambiguous'] == true,
        inconclusive: j['inconclusive'] == true,
        kinds: (j['kinds'] as List? ?? const []).map((e) => '$e').toList(),
        recordCount: (j['record_count'] as num?)?.toInt() ?? 0,
        records: (j['records'] as List? ?? const [])
            .whereType<Map>()
            .map((r) => ClearanceRecord.fromJson(r.cast<String, dynamic>()))
            .toList(),
        reasons: (j['reasons'] as List? ?? const []).map((e) => '$e').toList(),
        subject: (j['subject'] as Map?)?.cast<String, dynamic>(),
      );
}

/// Which identifier is being supplied. Exactly one per call — the backend rejects
/// zero or more than one, and the anti-enumeration rules depend on it.
enum ClearanceIdentifier {
  nationalId('national_id'),
  passport('passport'),
  phone('phone'),
  fullName('full_name'),
  subjectId('subject_id');

  final String wire;
  const ClearanceIdentifier(this.wire);
}
