package rw.gov.ims.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.Pagination;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.CommunityThreatRecord;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.domain.User;
import rw.gov.ims.dto.community.CommunityThreatResponse;
import rw.gov.ims.repository.CommunityThreatRecordRepository;
import rw.gov.ims.repository.SuspectRepository;
import rw.gov.ims.repository.UserRepository;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.Rbac;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * The community threat register (mandate 2f).
 *
 * <p>The village leader is the earliest prevention sensor in the country. Until P07
 * their reports were a JSON blob on an intelligence event, which meant the one channel
 * that sees a problem first was the only channel whose records could not be filtered,
 * counted, reported on, escalated or used as a training signal.
 *
 * <p>Three properties every read path here maintains:
 *
 * <ul>
 *   <li>Scope is applied <b>in SQL</b>. A village leader's listing is narrowed to their
 *       own reports by the query, not by filtering the result, so the total cannot
 *       disagree with the rows and disclose a report they may not see.</li>
 *   <li>A reporter's own copy of a record elides the escalation flags and review notes.
 *       Escalation fires on records — warrants, desertions, convocations, transits —
 *       that the reporter holds no clearance for, and under the P06 compartment rule
 *       must not learn the existence of.</li>
 *   <li>The own-area register is bounded to people the community channel itself put on
 *       the register. Widening it to every registry person resident in the village
 *       would turn the deliberately non-enumerable screening channel into an
 *       enumeration oracle with an extra step.</li>
 * </ul>
 */
@Service
public class CommunityThreatService {

    private static final Logger log = LoggerFactory.getLogger(CommunityThreatService.class);

    private static final Set<String> STATUSES = Set.of(
            "REPORTED", "UNDER_REVIEW", "ACTIONED", "DISMISSED", "ESCALATED_TO_CASE");

    /** The statuses a review may set. REPORTED is the intake state, not a decision. */
    private static final Set<String> REVIEW_STATUSES = Set.of(
            "UNDER_REVIEW", "ACTIONED", "DISMISSED", "ESCALATED_TO_CASE");

    private static final Set<String> SORTABLE = Set.of("reported_at", "created_at", "status");

    /** The adverse kinds that make an escalation a wake-somebody-up alert. */
    private static final Set<String> CRITICAL_KINDS = Set.of("WARRANT", "DESERTION");

    /** Who acts on a community report. Not NISS: this is a policing channel. */
    private static final List<String> ESCALATION_TARGETS = List.of("RNP", "RIB");

    private static final int MAX_VILLAGE_ENTRIES = 500;

    private final CommunityThreatRecordRepository records;
    private final SuspectRepository suspects;
    private final UserRepository users;
    private final AlertRaiser alertRaiser;
    private final AuditService audit;

    public CommunityThreatService(CommunityThreatRecordRepository records,
                                  SuspectRepository suspects,
                                  UserRepository users,
                                  AlertRaiser alertRaiser,
                                  AuditService audit) {
        this.records = records;
        this.suspects = suspects;
        this.users = users;
        this.alertRaiser = alertRaiser;
        this.audit = audit;
    }

    // ------------------------------------------------------------------
    // Read
    // ------------------------------------------------------------------

    /**
     * The register listing.
     *
     * <p>A caller holding {@code community_threat:read} sees the national channel. A
     * caller who only holds {@code intel:report} — the village leader — is narrowed to
     * their own reports in SQL, whatever they ask for.
     */
    @Transactional(readOnly = true)
    public CommunityThreatResponse.Page list(AuthPayload user,
                                             String status,
                                             String insecurityType,
                                             Boolean escalatedOnly,
                                             String district,
                                             String village,
                                             String from,
                                             String to,
                                             String q,
                                             String sort,
                                             String order,
                                             Pagination pagination) {

        boolean own = isOwnScope(user);
        String reporter = own ? user.userId().toString() : null;
        String clearances = clearanceFilter(user);

        // A village leader asking to see only escalated reports would be asking the
        // register which of the people they reported carry an adverse record. That is
        // the compartment rule again, one query removed.
        Boolean escalated = own ? null : escalatedOnly;

        String statuses = normaliseStatuses(status);
        String safeQ = sanitise(q);
        String safeSort = SORTABLE.contains(sort) ? sort : "reported_at";
        boolean asc = "asc".equalsIgnoreCase(order);

        List<CommunityThreatRecord> rows = records.search(
                reporter, null, statuses, clearances, blankToNull(insecurityType),
                escalated, blankToNull(district), blankToNull(village),
                blankToNull(from), blankToNull(to), safeQ,
                safeSort, asc, pagination.pageSize(), pagination.offset());

        long total = records.countMatching(
                reporter, null, statuses, clearances, blankToNull(insecurityType),
                escalated, blankToNull(district), blankToNull(village),
                blankToNull(from), blankToNull(to), safeQ);

        return new CommunityThreatResponse.Page(
                render(rows, !own), total, pagination.page(), pagination.pageSize(), own);
    }

    @Transactional(readOnly = true)
    public CommunityThreatResponse.Stats stats(AuthPayload user, String village) {
        boolean own = isOwnScope(user);
        Map<String, Object> row = records.stats(
                own ? user.userId().toString() : null,
                clearanceFilter(user),
                blankToNull(village));

        return new CommunityThreatResponse.Stats(
                asLong(row.get("total_count")),
                asLong(row.get("open_count")),
                // A village leader is told how many of their reports were escalated,
                // never which. The count is their own work; the attribution is not.
                asLong(row.get("escalated_count")),
                asLong(row.get("known_subject_count")),
                asLong(row.get("person_count")),
                asLong(row.get("last_30_days")));
    }

    /** The insecurity categories present in the caller's scope, for the filter dropdown. */
    @Transactional(readOnly = true)
    public List<String> insecurityTypes(AuthPayload user) {
        return records.distinctInsecurityTypes(
                isOwnScope(user) ? user.userId().toString() : null, clearanceFilter(user));
    }

    @Transactional(readOnly = true)
    public CommunityThreatResponse get(AuthPayload user, UUID id, RequestContext ctx) {
        CommunityThreatRecord record = records.findById(id)
                .orElseThrow(() -> ApiException.notFound("Community report not found"));

        String denial = readDenial(user, record);
        if (denial != null) {
            audit.event("COMMUNITY_REPORT_READ_DENIED", "DENY")
                    .actor(user).target("community_threat_record", id)
                    .classification(record.getClearanceLevel())
                    .after(Map.of("reason", denial))
                    .context(ctx).save();
            throw ApiException.forbidden(denial);
        }

        return render(List.of(record), !isOwnScope(user)).get(0);
    }

    /** Community reports about one person, for the 360° profile. */
    @Transactional(readOnly = true)
    public List<CommunityThreatResponse> forSubject(AuthPayload user, UUID suspectId) {
        List<CommunityThreatRecord> rows =
                records.findForProfile(suspectId, clearanceFilter(user));
        boolean own = isOwnScope(user);
        List<CommunityThreatRecord> visible = own
                ? rows.stream().filter(r -> user.userId().equals(r.getReporterId())).toList()
                : rows;
        return render(visible, !own);
    }

    // ------------------------------------------------------------------
    // Own-area register (mandate 2f)
    // ------------------------------------------------------------------

    /**
     * Who in this leader's own village the community channel has recorded.
     *
     * <p>Status level only: name, registry status, threat level, how many reports name
     * them, and whether they carry an adverse record somewhere. Never an institution,
     * a case, a clearance or the content of anybody else's report.
     *
     * <p>An unassigned leader resolves to the villages they have actually filed in.
     * Unassigned <em>and</em> never filed resolves to nothing — never to "no filter",
     * which would hand one village leader the whole country.
     */
    @Transactional(readOnly = true)
    public CommunityThreatResponse.VillagePage villageRegister(AuthPayload user) {
        Area area = resolveArea(user);
        if (area.villages().isEmpty()) {
            return new CommunityThreatResponse.VillagePage(
                    List.of(), 0, List.of(), area.source());
        }

        List<CommunityThreatRecordRepository.VillageRegisterRow> rows =
                records.villageRegister(String.join("|", area.villages()), MAX_VILLAGE_ENTRIES);

        List<CommunityThreatResponse.VillageEntry> entries = rows.stream()
                .map(r -> new CommunityThreatResponse.VillageEntry(
                        r.getSuspectId(),
                        r.getFullName(),
                        r.getStatus(),
                        r.getThreatLevel(),
                        r.getReportCount(),
                        // Instant on the projection, converted here. Spring Data refuses
                        // to project a native timestamptz straight onto OffsetDateTime.
                        r.getLastReportedAt() == null
                                ? null : r.getLastReportedAt().atOffset(ZoneOffset.UTC),
                        r.getFlagged()))
                .toList();

        return new CommunityThreatResponse.VillagePage(
                entries, entries.size(), area.villages(), area.source());
    }

    /** Where a village leader's area comes from, and where it came from. */
    private record Area(List<String> villages, String source) {
    }

    private Area resolveArea(AuthPayload user) {
        try {
            String assigned = users.findArea(user.userId())
                    .map(UserRepository.AreaRow::getVillage)
                    .filter(v -> v != null && !v.isBlank())
                    .orElse(null);
            if (assigned != null) {
                return new Area(List.of(assigned.trim()), "ASSIGNED");
            }
        } catch (RuntimeException e) {
            // community_register_migration.sql not applied yet. The register still
            // works off where this leader has filed; it just cannot be pre-assigned.
            log.warn("users.area_* unavailable, falling back to reported villages: {}",
                    e.toString());
        }

        List<String> reported = records.villagesReportedIn(user.userId()).stream()
                .filter(v -> v != null && !v.isBlank())
                .map(String::trim)
                .distinct()
                .toList();

        return reported.isEmpty()
                ? new Area(List.of(), "NONE")
                : new Area(reported, "REPORTED");
    }

    // ------------------------------------------------------------------
    // Escalation (mandate 2f)
    // ------------------------------------------------------------------

    /**
     * Raise the report to RNP and RIB when the reported person already carries an
     * adverse record.
     *
     * <p>A community report about somebody who is already wanted, already deserted,
     * already summoned and did not appear, or already moving under a recorded transit
     * is not a new grievance — it is a sighting. That is the whole prevention argument
     * for the channel, and it is worthless if the report joins a queue.
     *
     * <p>The alert names the KINDS of record only. A community report is UNCLASSIFIED
     * so the officers who act on it can read it; putting "deserted from NISS" on that
     * row, and in an alert built from it, would declassify the desertion. The receiving
     * officer looks the person up under their own clearance.
     *
     * <p>Returns the kinds found, so the caller can record them on the report it is
     * about to save. Never throws: a failed escalation must not lose the report.
     */
    public List<String> escalationKinds(UUID suspectId) {
        try {
            return records.adverseRecordKinds(suspectId);
        } catch (RuntimeException e) {
            log.warn("Escalation check failed for suspect {}: {}", suspectId, e.toString());
            return List.of();
        }
    }

    /**
     * Send the escalation alert. Separate from {@link #escalationKinds} so the caller
     * can persist the record first and pass its id — an alert pointing at a report that
     * failed to save is worse than no alert.
     */
    public void raiseEscalation(AuthPayload reporter, CommunityThreatRecord record,
                                Suspect subject, List<String> kinds) {
        if (kinds.isEmpty()) {
            return;
        }

        boolean critical = kinds.stream().anyMatch(CRITICAL_KINDS::contains);
        String name = subject == null || subject.getFullName() == null
                ? (record.getPersonName() == null ? "Unnamed" : record.getPersonName())
                : subject.getFullName();

        String where = record.getVillage() != null ? record.getVillage()
                : record.getLocationDescription() != null ? record.getLocationDescription()
                : record.getDistrict();

        String message = "Village leader " + reporter.badgeNumber()
                + " reports " + record.getInsecurityType().replace('_', ' ').toLowerCase(Locale.ROOT)
                + " by " + name
                + (where == null ? "" : " at " + where)
                + ". This person already carries an adverse record in the national register: "
                + String.join(", ", kinds).replace('_', ' ')
                + ". Details are held under their own classification — look the subject up"
                + " to act on this.";

        alertRaiser.raiseTargeted(
                record.getIntelligenceEventId(), record.getSuspectId(),
                critical ? "CRITICAL" : "HIGH", "OFFICER_REPORT",
                "COMMUNITY REPORT ON FLAGGED SUBJECT — " + String.join(" + ", kinds),
                message, ESCALATION_TARGETS, true, name, OffsetDateTime.now());
    }

    // ------------------------------------------------------------------
    // Review
    // ------------------------------------------------------------------

    /**
     * Triage a report.
     *
     * <p>The lifecycle is what makes the record first-class rather than an inbox: a
     * status nothing can advance is a status that is always REPORTED, and a filter over
     * it means nothing.
     *
     * <p>DISMISSED is not a delete. A report that turns out to be a neighbour dispute
     * is itself intelligence about the reporter, and erasing it would let the same
     * unfounded report be filed indefinitely.
     */
    @Transactional
    public CommunityThreatResponse review(AuthPayload user, UUID id, Map<String, Object> body,
                                          RequestContext ctx) {
        CommunityThreatRecord record = records.findById(id)
                .orElseThrow(() -> ApiException.notFound("Community report not found"));

        String status = asString(body.get("status"));
        status = status == null ? null : status.trim().toUpperCase(Locale.ROOT);
        if (status == null || !REVIEW_STATUSES.contains(status)) {
            throw ApiException.badRequest("status must be one of " + REVIEW_STATUSES);
        }

        String notes = blankToNull(asString(body.get("review_notes")));
        if ("DISMISSED".equals(status) && notes == null) {
            throw ApiException.badRequest("Dismissing a community report requires review_notes");
        }

        UUID caseId = asUuid(body.get("case_id"));
        if ("ESCALATED_TO_CASE".equals(status) && caseId == null) {
            throw ApiException.badRequest("ESCALATED_TO_CASE requires case_id");
        }

        String before = record.getStatus();
        record.setStatus(status);
        record.setReviewNotes(notes == null ? record.getReviewNotes() : notes);
        record.setReviewedBy(user.userId());
        record.setReviewedAt(OffsetDateTime.now());
        record.setCaseId(caseId == null ? record.getCaseId() : caseId);
        record.setUpdatedAt(OffsetDateTime.now());
        CommunityThreatRecord saved = records.save(record);

        audit.event("COMMUNITY_REPORT_REVIEWED", "UPDATE")
                .actor(user).target("community_threat_record", id)
                .classification(record.getClearanceLevel())
                .before(Map.of("status", before))
                .after(Map.of("status", status, "case_id", String.valueOf(caseId)))
                .context(ctx).save();

        return render(List.of(saved), true).get(0);
    }

    // ------------------------------------------------------------------
    // P13 feature extraction
    // ------------------------------------------------------------------

    /**
     * Community reports as a labelled signal source for the P13 feature set.
     *
     * <p>Subject keys and categorical features only — no names, no descriptions, no
     * civil profile. Feature rows leave the service boundary and must not carry the
     * person with them.
     */
    @Transactional(readOnly = true)
    public List<Map<String, Object>> featureSignals(String since) {
        return records.featureSignals(since == null || since.isBlank()
                        ? "1970-01-01T00:00:00Z" : since).stream()
                .map(r -> {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("suspect_id", r.getSuspectId());
                    m.put("signal_source", r.getSignalSource());
                    m.put("insecurity_type", r.getInsecurityType());
                    m.put("district", r.getDistrict());
                    m.put("village", r.getVillage());
                    m.put("matched_existing", r.getMatchedExisting());
                    m.put("escalated", r.getEscalated());
                    m.put("status", r.getStatus());
                    m.put("reported_at", r.getReportedAt() == null
                            ? null : r.getReportedAt().atOffset(ZoneOffset.UTC));
                    return m;
                })
                .toList();
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    /**
     * True when this caller may see only their own reports.
     *
     * <p>The village leader holds {@code intel:report} and deliberately not
     * {@code community_threat:read} — the register is national and they are one
     * village. Their filter/report surface is over their own work.
     */
    private boolean isOwnScope(AuthPayload user) {
        return !user.can("community_threat:read");
    }

    private String readDenial(AuthPayload user, CommunityThreatRecord record) {
        int userRank = Rbac.clearanceRank(user.clearance());
        int recordRank = Rbac.clearanceRank(
                record.getClearanceLevel() == null ? "UNCLASSIFIED" : record.getClearanceLevel());

        if (recordRank > userRank && !user.can("suspects:classify")) {
            return "Insufficient clearance — this record is classified "
                    + record.getClearanceLevel() + " and your clearance is " + user.clearance();
        }
        if (isOwnScope(user) && !user.userId().equals(record.getReporterId())) {
            return "Community report not found";
        }
        return null;
    }

    /**
     * Names joined in one batched query rather than one per row, and the reporter's own
     * copy stripped of what the compartment rule says they must not learn.
     */
    private List<CommunityThreatResponse> render(List<CommunityThreatRecord> rows,
                                                 boolean disclose) {
        if (rows.isEmpty()) {
            return List.of();
        }

        Map<UUID, Suspect> subjects = suspects.findAllById(
                        rows.stream().map(CommunityThreatRecord::getSuspectId).distinct().toList())
                .stream().collect(Collectors.toMap(Suspect::getId, s -> s, (a, b) -> a));

        List<UUID> reporterIds = rows.stream()
                .map(CommunityThreatRecord::getReporterId)
                .filter(java.util.Objects::nonNull)
                .distinct()
                .toList();
        Map<UUID, String> reporters = reporterIds.isEmpty()
                ? Map.of()
                : users.findAllById(reporterIds).stream()
                        .collect(Collectors.toMap(User::getId, User::getFullName, (a, b) -> a));

        List<CommunityThreatResponse> out = new ArrayList<>(rows.size());
        for (CommunityThreatRecord r : rows) {
            Suspect subject = subjects.get(r.getSuspectId());
            String reporterName = reporters.get(r.getReporterId());
            out.add(disclose
                    ? CommunityThreatResponse.from(r, subject, reporterName)
                    : CommunityThreatResponse.forReporter(r, subject, reporterName));
        }
        return out;
    }

    /**
     * The classifications this caller may read, comma-joined.
     *
     * <p>Null for a caller who may reach above their clearance. Joined rather than
     * bound as an array because {@code stringtype=unspecified} does not extend to
     * arrays — a {@code String[]} against {@code clearance_level[]} fails outright.
     */
    private String clearanceFilter(AuthPayload user) {
        if (user.can("suspects:classify")) {
            return null;
        }
        return String.join(",", Rbac.allowedClearances(user.clearance()));
    }

    private String normaliseStatuses(String status) {
        if (status == null || status.isBlank()) {
            return null;
        }
        List<String> valid = List.of(status.split(",")).stream()
                .map(s -> s.trim().toUpperCase(Locale.ROOT))
                .filter(STATUSES::contains)
                .toList();
        return valid.isEmpty() ? null : String.join(",", valid);
    }

    /** Strip the characters that would let a search box append predicates of its own. */
    private String sanitise(String q) {
        String safe = blankToNull(q);
        if (safe == null) {
            return null;
        }
        safe = safe.replaceAll("[,()*%]", " ").trim();
        return safe.isEmpty() ? null : safe;
    }

    private static UUID asUuid(Object v) {
        if (v == null) {
            return null;
        }
        try {
            return UUID.fromString(String.valueOf(v).trim());
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private static String asString(Object v) {
        return v == null ? null : String.valueOf(v);
    }

    private static String blankToNull(String v) {
        return v == null || v.isBlank() || "null".equals(v) ? null : v.trim();
    }

    private static long asLong(Object v) {
        return v instanceof Number n ? n.longValue() : 0L;
    }
}
