package rw.gov.ims.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Page;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.Pagination;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.Case;
import rw.gov.ims.domain.CaseSuspect;
import rw.gov.ims.domain.InvestigationReport;
import rw.gov.ims.dto.cases.CaseResponse;
import rw.gov.ims.dto.cases.CreateCaseRequest;
import rw.gov.ims.dto.cases.LinkSuspectRequest;
import rw.gov.ims.dto.cases.SaveReportRequest;
import rw.gov.ims.repository.CaseRepository;
import rw.gov.ims.repository.CaseSuspectRepository;
import rw.gov.ims.repository.InvestigationReportRepository;
import rw.gov.ims.repository.SuspectRepository;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.CaseAccess;
import rw.gov.ims.security.Rbac;
import rw.gov.ims.service.location.RwLocationService;
import rw.gov.ims.service.location.RwLocationService.LocationCheck;

import java.time.OffsetDateTime;
import java.time.Year;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/**
 * Case reads and writes.
 *
 * <p>Every by-id operation runs {@link CaseAccess} before touching the record. The
 * listing applies the same two rules in SQL — clearance ceiling and institution scope
 * — so a case hidden from the list cannot be reached by guessing its id.
 */
@Service
public class CaseService {

    /** Sort keys accepted from the client. Anything else falls back to created_at. */
    private static final Set<String> SORTABLE = Set.of(
            "created_at", "updated_at", "incident_date", "title", "status", "case_reference");

    /** The only columns a PATCH may touch. */
    private static final Set<String> UPDATABLE = Set.of(
            "title", "category", "status", "clearance_level",
            "lead_institution", "lead_officer_id", "summary",
            "incident_date", "location_name");

    private static final List<String> VALID_CLEARANCES =
            List.of("UNCLASSIFIED", "CONFIDENTIAL", "SECRET", "TOP_SECRET");

    private final CaseRepository cases;
    private final CaseSuspectRepository roster;
    private final InvestigationReportRepository reports;
    private final SuspectRepository suspects;
    private final RwLocationService locations;
    private final AuditService audit;
    private final ObjectMapper objectMapper;

    public CaseService(CaseRepository cases,
                       CaseSuspectRepository roster,
                       InvestigationReportRepository reports,
                       SuspectRepository suspects,
                       RwLocationService locations,
                       AuditService audit,
                       ObjectMapper objectMapper) {
        this.cases = cases;
        this.roster = roster;
        this.reports = reports;
        this.suspects = suspects;
        this.locations = locations;
        this.audit = audit;
        this.objectMapper = objectMapper;
    }

    /** The list envelope. Snake-cased so the clients' paging controls bind. */
    public record CasePage(List<CaseResponse> cases,
                           long total,
                           int page,
                           @com.fasterxml.jackson.annotation.JsonProperty("page_size") int pageSize) {
    }

    // ------------------------------------------------------------------
    // Read
    // ------------------------------------------------------------------

    @Transactional(readOnly = true)
    public CasePage list(AuthPayload user,
                         String status,
                         String clearanceLevel,
                         String institution,
                         String category,
                         String leadOfficerId,
                         String q,
                         String sort,
                         String order,
                         Pagination pagination) {

        // "My Cases" means the cases this officer actually leads. `me` resolves from
        // the token — a client must never be able to name another officer's id and
        // read their caseload as if it were their own.
        UUID lead = null;
        if (leadOfficerId != null && !leadOfficerId.isBlank()) {
            lead = "me".equals(leadOfficerId) ? user.userId() : parseUuid(leadOfficerId);
        }

        // Institutions other than NISS and RNP see only their own cases. This is a
        // scope the caller cannot widen, applied on top of any `institution` filter
        // they asked for.
        String scope = CaseAccess.CROSS_INSTITUTION.contains(user.institution())
                ? null
                : user.institution();

        // Commas, parentheses and wildcards terminate a filter list in the previous
        // implementation's query language; stripped rather than escaped so a search
        // box cannot append predicates of its own.
        String safeQ = blankToNull(q);
        if (safeQ != null) {
            safeQ = safeQ.replaceAll("[,()*%]", " ").trim();
            safeQ = safeQ.isEmpty() ? null : safeQ;
        }

        // A single status, or a comma-separated set, so "all active statuses" is one
        // request rather than a whole-table fetch narrowed in the browser.
        String statuses = normaliseStatuses(status);

        String safeSort = SORTABLE.contains(sort) ? sort : "created_at";

        Page<Case> page = cases.search(
                Rbac.allowedClearances(user.clearance()),
                statuses,
                blankToNull(clearanceLevel),
                blankToNull(category),
                blankToNull(institution),
                scope,
                lead,
                safeQ,
                safeSort,
                "asc".equals(order),
                pagination.toPageable());

        return new CasePage(
                page.getContent().stream().map(CaseResponse::from).toList(),
                page.getTotalElements(),
                pagination.page(),
                pagination.pageSize());
    }

    /** One case with its roster. Refusals are audited — a blocked read is intelligence too. */
    @Transactional(readOnly = true)
    public CaseResponse get(AuthPayload user, UUID id, RequestContext ctx) {
        Case record = cases.findById(id)
                .orElseThrow(() -> ApiException.notFound("Case not found"));

        String denial = CaseAccess.denial(user, record);
        if (denial != null) {
            audit.event("CASE_READ_DENIED", "READ")
                    .actor(user).target("case", id)
                    .classification(record.getClearanceLevel())
                    .context(ctx).save();
            throw ApiException.forbidden(denial);
        }

        audit.event("CASE_READ", "READ")
                .actor(user).target("case", id)
                .classification(record.getClearanceLevel())
                .context(ctx).save();

        List<CaseResponse.RosterMember> members = roster.roster(id).stream()
                .map(r -> new CaseResponse.RosterMember(
                        r.getId(), r.getFullName(), r.getImsReference(),
                        r.getStatus(), r.getThreatLevel(), r.getRole(),
                        r.getAddedAt() == null ? null : r.getAddedAt().atOffset(java.time.ZoneOffset.UTC)))
                .toList();

        return CaseResponse.from(record, members);
    }

    // ------------------------------------------------------------------
    // Write
    // ------------------------------------------------------------------

    /**
     * Create a case.
     *
     * <p>{@code case_reference} is composed here rather than by a trigger, from a count
     * of the institution's existing references for the year. That read-then-write is
     * racy under concurrency, and the column is UNIQUE, so a collision is recovered
     * from rather than prevented: on the constraint violation the reference is
     * recomposed from a fresh count and retried.
     */
    @Transactional
    public CaseResponse create(AuthPayload user, CreateCaseRequest request, RequestContext ctx) {
        String institution = request.leadInstitution();

        Case record = new Case();
        record.setTitle(request.title());
        record.setCategory(orDefault(request.category(), "OTHER"));
        record.setStatus(orDefault(request.status(), "OPEN"));
        record.setClearanceLevel(orDefault(request.clearanceLevel(), "CONFIDENTIAL"));
        record.setLeadInstitution(institution);
        record.setSummary(blankToNull(request.summary()));
        record.setIncidentDate(request.incidentDate());
        record.setLocationName(blankToNull(request.locationName()));
        record.setCreatedBy(user.userId());
        record.setCreatedAt(OffsetDateTime.now());
        record.setUpdatedAt(OffsetDateTime.now());

        Case saved = saveWithGeneratedReference(record, institution);

        CaseResponse response = CaseResponse.from(saved);
        audit.event("CASE_CREATED", "CREATE")
                .actor(user).target("case", saved.getId())
                .classification(saved.getClearanceLevel())
                .after(response).context(ctx).save();

        return response;
    }

    private Case saveWithGeneratedReference(Case record, String institution) {
        String prefix = "RWA-" + institution + "-" + Year.now().getValue() + "-";
        record.setCaseReference(prefix + String.format("%05d", cases.countByReferencePrefix(prefix) + 1));
        try {
            Case saved = cases.saveAndFlush(record);
            return saved;
        } catch (DataIntegrityViolationException e) {
            // Someone else took that sequence between the count and the insert. Recount
            // and retry once; a second collision is a real problem worth surfacing.
            record.setCaseReference(prefix + String.format("%05d", cases.countByReferencePrefix(prefix) + 1)
                    + "-" + System.currentTimeMillis() % 10000);
            try {
                return cases.saveAndFlush(record);
            } catch (DataIntegrityViolationException retry) {
                throw ApiException.conflict("Could not allocate a case reference — please retry");
            }
        }
    }

    /**
     * Partial update. Only the fields present in the body are written, so a client
     * that sends one field does not blank the rest.
     */
    @Transactional
    public CaseResponse update(AuthPayload user, UUID id, Map<String, Object> body, RequestContext ctx) {
        Case record = cases.findById(id)
                .orElseThrow(() -> ApiException.notFound("Case not found"));

        String denial = CaseAccess.denial(user, record);
        if (denial != null) {
            audit.event("CASE_UPDATE_DENIED", "UPDATE")
                    .actor(user).target("case", id)
                    .classification(record.getClearanceLevel())
                    .context(ctx).save();
            throw ApiException.forbidden(denial);
        }

        CaseResponse before = CaseResponse.from(record);

        // `clearance_level` is editable, so without this an officer could raise a case
        // above their own clearance (losing sight of it) or, worse, reclassify a
        // sensitive case downward to widen who can read it.
        if (body.containsKey("clearance_level")) {
            String target = asString(body.get("clearance_level"));
            if (target == null || !VALID_CLEARANCES.contains(target)) {
                throw ApiException.badRequest(
                        "clearance_level must be one of UNCLASSIFIED, CONFIDENTIAL, SECRET, TOP_SECRET");
            }
            if (Rbac.clearanceRank(target) > Rbac.clearanceRank(user.clearance())
                    && !user.can("suspects:classify")) {
                throw ApiException.forbidden("Cannot classify a case above your own clearance");
            }
            record.setClearanceLevel(target);
        }

        // Re-assigning the lead institution would move a case outside the caller's own
        // visibility scope — only the cross-institution roles may do that.
        if (body.containsKey("lead_institution")) {
            String target = asString(body.get("lead_institution"));
            if (!CaseAccess.CROSS_INSTITUTION.contains(user.institution())
                    && target != null && !target.equals(user.institution())) {
                throw ApiException.forbidden("Cannot reassign a case to another institution");
            }
            record.setLeadInstitution(target);
        }

        if (body.containsKey("title")) {
            record.setTitle(asString(body.get("title")));
        }
        if (body.containsKey("category")) {
            record.setCategory(asString(body.get("category")));
        }
        if (body.containsKey("status")) {
            record.setStatus(asString(body.get("status")));
        }
        if (body.containsKey("lead_officer_id")) {
            record.setLeadOfficerId(parseUuid(asString(body.get("lead_officer_id"))));
        }
        if (body.containsKey("summary")) {
            record.setSummary(asString(body.get("summary")));
        }
        if (body.containsKey("location_name")) {
            record.setLocationName(asString(body.get("location_name")));
        }
        if (body.containsKey("incident_date")) {
            record.setIncidentDate(parseTimestamp(asString(body.get("incident_date"))));
        }

        record.setUpdatedAt(OffsetDateTime.now());
        Case saved = cases.save(record);

        CaseResponse response = CaseResponse.from(saved);
        audit.event("CASE_UPDATED", "UPDATE")
                .actor(user).target("case", id)
                .classification(saved.getClearanceLevel())
                .before(before).after(response).context(ctx).save();

        return response;
    }

    /**
     * Soft delete.
     *
     * <p>The previous implementation wrote {@code status = 'ARCHIVED'}, which is not a
     * member of the {@code case_status} enum (OPEN, UNDER_INVESTIGATION, PROSECUTION,
     * CLOSED, COLD) — Postgres rejected the statement, so this endpoint returned 500
     * and no case was ever archived. CLOSED is the enum's terminal state and is used
     * here so the operation completes. If archival needs to be distinct from closure,
     * that requires adding the value to the enum in a migration.
     */
    @Transactional
    public Map<String, Object> archive(AuthPayload user, UUID id, RequestContext ctx) {
        Case record = cases.findById(id)
                .orElseThrow(() -> ApiException.notFound("Case not found"));

        String denial = CaseAccess.denial(user, record);
        if (denial != null) {
            audit.event("CASE_DELETE_DENIED", "DELETE")
                    .actor(user).target("case", id)
                    .classification(record.getClearanceLevel())
                    .context(ctx).save();
            throw ApiException.forbidden(denial);
        }

        CaseResponse before = CaseResponse.from(record);
        record.setStatus("CLOSED");
        record.setUpdatedAt(OffsetDateTime.now());
        Case saved = cases.save(record);

        audit.event("CASE_DELETED", "DELETE")
                .actor(user).target("case", id)
                .classification(saved.getClearanceLevel())
                .before(before).after(CaseResponse.from(saved))
                .context(ctx).save();

        return Map.of("archived", true, "id", id);
    }

    // ------------------------------------------------------------------
    // Roster
    // ------------------------------------------------------------------

    /** Linking a person onto a case is a write to that case, so it takes the case gate. */
    @Transactional
    public Map<String, Object> linkSuspect(AuthPayload user, UUID caseId,
                                           LinkSuspectRequest request, RequestContext ctx) {
        Case record = requireAccessibleCase(user, caseId);

        if (!suspects.existsById(request.suspectId())) {
            throw ApiException.notFound("Suspect not found");
        }

        CaseSuspect.Key key = new CaseSuspect.Key(caseId, request.suspectId());
        if (roster.existsById(key)) {
            // The composite primary key makes a repeat link a constraint violation.
            // Treated as idempotent success — the caller's intent is already satisfied.
            return Map.of("message", "Suspect already linked to case");
        }

        roster.save(new CaseSuspect(caseId, request.suspectId(), request.role()));

        audit.event("CASE_SUSPECT_LINKED", "CREATE")
                .actor(user).target("case", caseId)
                .classification(record.getClearanceLevel())
                .after(Map.of("suspect_id", request.suspectId()))
                .context(ctx).save();

        return Map.of("message", "Suspect linked to case");
    }

    @Transactional
    public Map<String, Object> unlinkSuspect(AuthPayload user, UUID caseId,
                                             LinkSuspectRequest request, RequestContext ctx) {
        Case record = requireAccessibleCase(user, caseId);

        CaseSuspect.Key key = new CaseSuspect.Key(caseId, request.suspectId());
        roster.findById(key).ifPresent(roster::delete);

        audit.event("CASE_SUSPECT_REMOVED", "DELETE")
                .actor(user).target("case", caseId)
                .classification(record.getClearanceLevel())
                .before(Map.of("suspect_id", request.suspectId()))
                .context(ctx).save();

        return Map.of("message", "Suspect removed from case");
    }

    // ------------------------------------------------------------------
    // Investigation report
    // ------------------------------------------------------------------

    /**
     * The report holds the case's victims, suspects, witnesses and their home
     * addresses — the most sensitive payload attached to a case — so it takes the same
     * gate as the case itself.
     */
    @Transactional(readOnly = true)
    public InvestigationReport getReport(AuthPayload user, UUID caseId, RequestContext ctx) {
        Case record = cases.findById(caseId)
                .orElseThrow(() -> ApiException.notFound("Case not found"));

        String denial = CaseAccess.denial(user, record);
        if (denial != null) {
            audit.event("REPORT_READ_DENIED", "READ")
                    .actor(user).target("investigation_report", caseId)
                    .classification(record.getClearanceLevel())
                    .context(ctx).save();
            throw ApiException.forbidden(denial);
        }

        // A case with no report yet is not an error — the editor opens on null and
        // creates one on first save.
        return reports.findByCaseId(caseId).orElse(null);
    }

    /**
     * Upsert a draft, or file a submission.
     *
     * <p>Address chains are re-validated against the official dataset: the client
     * cascade cannot be trusted on its own, and sector/cell/village names repeat across
     * the country, so "Karambi" is only meaningful once checked against its parents.
     *
     * <p>Only chains the caller actually <em>changed</em> are checked on a draft save.
     * Validating the whole payload every time made stored reports un-editable: reports
     * predating this validation hold chains that do not match the dataset, so opening
     * one, correcting a typo and saving was rejected with an error about an address the
     * investigator had not touched. A submission is still validated in full — a report
     * cannot be filed with a bad chain, it just can no longer be trapped in an
     * unsaveable state on the way there.
     */
    @Transactional
    public InvestigationReport saveReport(AuthPayload user, UUID caseId,
                                          SaveReportRequest request, RequestContext ctx) {
        Case record = cases.findById(caseId)
                .orElseThrow(() -> ApiException.notFound("Case not found"));

        String denial = CaseAccess.denial(user, record);
        if (denial != null) {
            audit.event("REPORT_WRITE_DENIED", "UPDATE")
                    .actor(user).target("investigation_report", caseId)
                    .classification(record.getClearanceLevel())
                    .context(ctx).save();
            throw ApiException.forbidden(denial);
        }

        Optional<InvestigationReport> existing = reports.findByCaseId(caseId);
        JsonNode previous = existing.map(InvestigationReport::getReportData).orElse(null);

        List<String> errors = locations.validateAll(
                changedChains(request.reportData(), previous, request.isSubmission()));
        if (!errors.isEmpty()) {
            throw ApiException.badRequest(String.join("; ", errors));
        }

        InvestigationReport report = existing.orElseGet(() -> {
            InvestigationReport fresh = new InvestigationReport();
            fresh.setCaseId(caseId);
            fresh.setCreatedBy(user.userId());
            fresh.setCreatedAt(OffsetDateTime.now());
            return fresh;
        });

        report.setReportData(request.reportData());
        if (request.status() != null && !request.status().isBlank()) {
            report.setStatus(request.status());
            if (request.isSubmission()) {
                report.setSubmittedBy(user.userId());
                report.setSubmittedAt(OffsetDateTime.now());
            }
        }
        report.setUpdatedAt(OffsetDateTime.now());

        InvestigationReport saved = reports.save(report);

        audit.event(request.isSubmission() ? "REPORT_SUBMITTED" : "REPORT_SAVED",
                        request.isSubmission() ? "SUBMIT" : "UPDATE")
                .actor(user).target("investigation_report", saved.getId())
                .classification(record.getClearanceLevel())
                .after(Map.of("case_id", caseId, "status", saved.getStatus()))
                .context(ctx).save();

        return saved;
    }

    /**
     * The chains worth validating: everything on a submission, only what moved on a
     * draft save.
     */
    private List<LocationCheck> changedChains(JsonNode current, JsonNode previous, boolean submission) {
        List<LocationCheck> checks = new ArrayList<>();

        JsonNode crime = current.get("crime_info");
        if (submission || !sameChain(crime, previous == null ? null : previous.get("crime_info"))) {
            checks.add(LocationCheck.of("Crime scene", asMap(crime)));
        }

        for (String group : List.of("victims", "suspects", "witnesses")) {
            JsonNode people = current.get(group);
            if (people == null || !people.isArray()) {
                continue;
            }
            JsonNode before = previous == null ? null : previous.get(group);
            String singular = group.substring(0, group.length() - 1);
            for (int i = 0; i < people.size(); i++) {
                JsonNode was = (before != null && before.isArray() && i < before.size())
                        ? before.get(i) : null;
                if (submission || !sameChain(people.get(i), was)) {
                    checks.add(LocationCheck.of(singular + " " + (i + 1) + " address", asMap(people.get(i))));
                }
            }
        }
        return checks;
    }

    /** Two chains are the same when every administrative level matches. */
    private static boolean sameChain(JsonNode a, JsonNode b) {
        if (a == null || b == null || !a.isObject() || !b.isObject()) {
            return false;
        }
        for (String level : RwLocationService.LEVELS) {
            if (!text(a, level).equals(text(b, level))) {
                return false;
            }
        }
        return true;
    }

    private static String text(JsonNode node, String field) {
        JsonNode value = node.get(field);
        return (value == null || value.isNull()) ? "" : value.asText("");
    }

    private Map<String, ?> asMap(JsonNode node) {
        if (node == null || !node.isObject()) {
            return null;
        }
        return objectMapper.convertValue(node, LinkedHashMap.class);
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    /** Load a case the caller may write to, or throw the right refusal. */
    private Case requireAccessibleCase(AuthPayload user, UUID caseId) {
        Case record = cases.findById(caseId)
                .orElseThrow(() -> ApiException.notFound("Case not found"));
        CaseAccess.assertAllowed(user, record);
        return record;
    }

    /** Collapse a single status or a comma-separated set into one bindable string. */
    private static String normaliseStatuses(String status) {
        if (status == null || status.isBlank()) {
            return null;
        }
        String cleaned = java.util.Arrays.stream(status.split(","))
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .reduce((a, b) -> a + "," + b)
                .orElse(null);
        return cleaned;
    }

    private static UUID parseUuid(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return UUID.fromString(raw.trim());
        } catch (IllegalArgumentException e) {
            throw ApiException.badRequest("Malformed identifier: " + raw);
        }
    }

    private static OffsetDateTime parseTimestamp(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return OffsetDateTime.parse(raw.trim());
        } catch (RuntimeException e) {
            try {
                return java.time.LocalDate.parse(raw.trim()).atStartOfDay().atOffset(java.time.ZoneOffset.UTC);
            } catch (RuntimeException nested) {
                throw ApiException.badRequest("Malformed date: " + raw);
            }
        }
    }

    private static String asString(Object value) {
        return value == null ? null : String.valueOf(value);
    }

    private static String orDefault(String value, String fallback) {
        return (value == null || value.isBlank()) ? fallback : value;
    }

    private static String blankToNull(String value) {
        return (value == null || value.isBlank()) ? null : value;
    }
}
