package rw.gov.ims.service;

import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.Pagination;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.Case;
import rw.gov.ims.domain.CaseSuspect;
import rw.gov.ims.domain.ConvocationRecord;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.dto.convocation.ConvocationRequests;
import rw.gov.ims.dto.convocation.ConvocationResponse;
import rw.gov.ims.repository.CaseRepository;
import rw.gov.ims.repository.CaseSuspectRepository;
import rw.gov.ims.repository.ConvocationRecordRepository;
import rw.gov.ims.repository.PersonProfileRepository;
import rw.gov.ims.repository.SuspectRepository;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.Rbac;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.Year;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * The convocation register (mandate 2c).
 *
 * <p>RIB summons a person. Until they report they are a live intelligence subject,
 * findable at any checkpoint by any institution. When they report and are found not
 * guilty they leave the system. If they are implicated the matter becomes a case.
 *
 * <h2>Overdue is derived, never materialised</h2>
 * A summons is outstanding when its status is NON_COMPLIANT, or ISSUED with a
 * {@code report_by} already past. Nothing writes that on a timer. A scheduler that
 * stopped running would silently clear every outstanding summons in the country, and
 * the failure would present as good news on the dashboard.
 *
 * <p>The comparison is made by Postgres against {@code current_date}, in UTC, which is
 * the clock the row was written against. Deriving it in Java against the server's local
 * zone would move the boundary by a day for anyone on the wrong side of midnight.
 *
 * <h2>Erasure</h2>
 * {@link #clear} performs a HARD DELETE — of the convocation, and of the registry
 * person when this summons is the only reason they were ever recorded. What survives
 * is one non-identifying audit entry: no name, no National ID, no NID hash, no
 * suspect id. This is a deliberate, ruled decision (see PROMPT_GUIDE §8): the
 * alternative, a soft delete filtered out of every read path, makes correctness
 * depend on every present and future query remembering the filter — and one forgotten
 * filter means a person who was cleared still reads as adverse at a checkpoint.
 */
@Service
public class ConvocationService {

    private static final Set<String> SORTABLE = Set.of("report_by", "issued_at");
    private static final Set<String> STATUSES = Set.of(
            "ISSUED", "COMPLIED", "NON_COMPLIANT", "CLEARED_INNOCENT", "ESCALATED_TO_CASE");
    private static final List<String> VALID_CLEARANCES =
            List.of("UNCLASSIFIED", "CONFIDENTIAL", "SECRET", "TOP_SECRET");

    private final ConvocationRecordRepository convocations;
    private final SuspectRepository suspects;
    private final PersonProfileRepository profiles;
    private final CaseRepository cases;
    private final CaseSuspectRepository roster;
    private final PersonResolutionService persons;
    private final AuditService audit;

    public ConvocationService(ConvocationRecordRepository convocations,
                              SuspectRepository suspects,
                              PersonProfileRepository profiles,
                              CaseRepository cases,
                              CaseSuspectRepository roster,
                              PersonResolutionService persons,
                              AuditService audit) {
        this.convocations = convocations;
        this.suspects = suspects;
        this.profiles = profiles;
        this.cases = cases;
        this.roster = roster;
        this.persons = persons;
        this.audit = audit;
    }

    // ------------------------------------------------------------------
    // Read
    // ------------------------------------------------------------------

    @Transactional(readOnly = true)
    public ConvocationResponse.Page list(AuthPayload user, String status, Boolean overdueOnly,
                                         String office, String q, String sort, String order,
                                         Pagination pagination) {
        String clearances = clearanceFilter(user);
        String safeSort = SORTABLE.contains(sort) ? sort : "report_by";
        boolean asc = !"desc".equalsIgnoreCase(order);

        List<ConvocationRecord> rows = convocations.search(
                normaliseStatuses(status), clearances, blankToNull(office), overdueOnly,
                sanitise(q), safeSort, asc, pagination.pageSize(), pagination.offset());
        long total = convocations.countMatching(
                normaliseStatuses(status), clearances, blankToNull(office), overdueOnly, sanitise(q));

        return new ConvocationResponse.Page(
                withSubjects(rows), total, pagination.page(), pagination.pageSize());
    }

    @Transactional(readOnly = true)
    public ConvocationResponse get(AuthPayload user, UUID id, RequestContext ctx) {
        ConvocationRecord record = load(id);
        if (!allowed(user, record)) {
            audit.event("CONVOCATION_READ_DENIED", "DENY")
                    .actor(user).target("convocation", id)
                    .classification(record.getClearanceLevel())
                    .context(ctx).save();
            throw ApiException.forbidden("Insufficient clearance for this record");
        }
        return ConvocationResponse.from(record, suspects.findById(record.getSuspectId()).orElse(null));
    }

    @Transactional(readOnly = true)
    public ConvocationResponse.Stats stats(AuthPayload user) {
        Map<String, Object> row = convocations.stats(clearanceFilter(user));
        return new ConvocationResponse.Stats(
                asLong(row.get("issued_count")),
                asLong(row.get("outstanding_count")),
                asLong(row.get("complied_count")),
                asLong(row.get("escalated_count")),
                asLong(row.get("longest_overdue")));
    }

    @Transactional(readOnly = true)
    public List<ConvocationResponse> forSubject(AuthPayload user, UUID suspectId) {
        return withSubjects(convocations.findBySuspectIdOrderByIssuedAtDesc(suspectId).stream()
                .filter(c -> allowed(user, c))
                .toList());
    }

    // ------------------------------------------------------------------
    // Write
    // ------------------------------------------------------------------

    @Transactional
    public ConvocationResponse issue(AuthPayload user, ConvocationRequests.Issue request,
                                     RequestContext ctx) {
        String clearance = request.clearanceLevel() == null
                ? "CONFIDENTIAL"
                : request.clearanceLevel().trim().toUpperCase(Locale.ROOT);
        if (!VALID_CLEARANCES.contains(clearance)) {
            throw ApiException.badRequest("clearance_level must be one of " + VALID_CLEARANCES);
        }
        if (Rbac.clearanceRank(clearance) > Rbac.clearanceRank(user.clearance())
                && !user.can("suspects:classify")) {
            throw ApiException.forbidden("You cannot classify a record above your own clearance");
        }

        Map<String, Object> identity = new LinkedHashMap<>();
        identity.put("full_name", request.fullName());
        identity.put("national_id_or_passport", request.nationalIdOrPassport());
        identity.put("date_of_birth",
                request.dateOfBirth() == null ? null : request.dateOfBirth().toString());
        identity.put("sex", request.sex());
        identity.put("nationality", request.nationality());

        PersonResolutionService.PersonIdentity person = persons.normalise(identity);
        PersonResolutionService.Resolution resolution = persons.resolve(
                user, person, "RIB",
                "Registered from a RIB convocation (" + request.convocationReference()
                        + ") issued by " + user.badgeNumber() + " on " + LocalDate.now() + ".",
                ctx);
        if (!resolution.resolved()) {
            throw ApiException.badRequest("Could not identify the person — a full name is required");
        }
        persons.writeProfile(resolution.suspectId(), request.personProfile());

        ConvocationRecord record = new ConvocationRecord();
        record.setSuspectId(resolution.suspectId());
        record.setInstitution("RIB");
        record.setIssuingOffice(request.issuingOffice().trim());
        record.setConvocationReference(request.convocationReference().trim());
        record.setIssuedAt(OffsetDateTime.now());
        record.setReportBy(request.reportBy());
        record.setDeliveryMethod(blankToNull(request.deliveryMethod()));
        record.setServiceProof(blankToNull(request.serviceProof()));
        record.setSubjectMatter(blankToNull(request.subjectMatter()));
        record.setStatus("ISSUED");
        record.setClearanceLevel(clearance);
        record.setProvince(blankToNull(request.province()));
        record.setDistrict(blankToNull(request.district()));
        record.setSector(blankToNull(request.sector()));
        record.setRecordedBy(user.userId());
        record.setCreatedAt(OffsetDateTime.now());
        record.setUpdatedAt(OffsetDateTime.now());

        ConvocationRecord saved;
        try {
            saved = convocations.saveAndFlush(record);
        } catch (DataIntegrityViolationException e) {
            // convocation_reference is UNIQUE across the register. Say so plainly
            // rather than surfacing a constraint name.
            throw ApiException.conflict(
                    "A convocation with reference " + request.convocationReference() + " already exists");
        }

        audit.event("CONVOCATION_ISSUED", "CREATE")
                .actor(user).target("convocation", saved.getId())
                .classification(clearance)
                .after(Map.of(
                        "convocation_reference", saved.getConvocationReference(),
                        "issuing_office", saved.getIssuingOffice(),
                        "report_by", String.valueOf(saved.getReportBy()),
                        "suspect_id", String.valueOf(saved.getSuspectId())))
                .context(ctx).save();

        return ConvocationResponse.from(saved, suspects.findById(resolution.suspectId()).orElse(null));
    }

    /** Record that the person presented themselves. They stop being adverse immediately. */
    @Transactional
    public ConvocationResponse recordAppearance(AuthPayload user, UUID id,
                                                ConvocationRequests.Appearance request,
                                                RequestContext ctx) {
        ConvocationRecord record = writable(user, id);
        if (!"ISSUED".equals(record.getStatus()) && !"NON_COMPLIANT".equals(record.getStatus())) {
            throw ApiException.badRequest(
                    "This convocation is already resolved as " + record.getStatus());
        }

        String previous = record.getStatus();
        record.setStatus("COMPLIED");
        record.setAppearedAt(request.appearedAt() == null
                ? OffsetDateTime.now() : request.appearedAt());
        if (request.notes() != null && !request.notes().isBlank()) {
            record.setSubjectMatter(join(record.getSubjectMatter(), request.notes().trim()));
        }
        record.setUpdatedAt(OffsetDateTime.now());
        ConvocationRecord saved = convocations.save(record);

        audit.event("CONVOCATION_APPEARANCE", "UPDATE")
                .actor(user).target("convocation", id)
                .classification(record.getClearanceLevel())
                .before(Map.of("status", previous))
                .after(Map.of("status", "COMPLIED",
                        "appeared_at", String.valueOf(saved.getAppearedAt())))
                .context(ctx).save();

        return ConvocationResponse.from(saved, suspects.findById(record.getSuspectId()).orElse(null));
    }

    /**
     * The person reported and was found not guilty — erase them.
     *
     * <p>HARD DELETE, by ruling. The convocation row goes, and the registry person with
     * it when {@link ConvocationRecordRepository#countOtherAttachments} shows this
     * summons was the only reason they were ever recorded. Somebody already known for a
     * case, a warrant, a custody spell, a desertion, a journey or a community report
     * keeps their file — only this convocation's contribution is withdrawn.
     *
     * <p>The audit entry deliberately carries NO identifying field. It records that a
     * clearance happened, under which summons reference, by whom, when and why — enough
     * to answer an oversight body without re-creating the person the erasure removed.
     * {@code targetRef} is used rather than {@code target} because the convocation's
     * UUID is about to stop existing, and a summons reference is not a person.
     */
    @Transactional
    public ConvocationResponse.Erasure clear(AuthPayload user, UUID id,
                                             ConvocationRequests.Clear request,
                                             RequestContext ctx) {
        ConvocationRecord record = writable(user, id);
        UUID suspectId = record.getSuspectId();
        String reference = record.getConvocationReference();

        // Decide BEFORE deleting: once the convocation row is gone,
        // countOtherConvocations can no longer tell this one apart from the rest.
        long otherConvocations = convocations.countOtherConvocations(suspectId, id);
        long otherAttachments = convocations.countOtherAttachments(suspectId);
        boolean solelyDerived = otherConvocations == 0 && otherAttachments == 0;

        convocations.delete(record);
        convocations.flush();

        boolean registryDeleted = false;
        if (solelyDerived) {
            // person_profiles is ON DELETE CASCADE from suspects, but deleting it
            // explicitly keeps the erasure honest if that constraint ever changes.
            profiles.findById(suspectId).ifPresent(profiles::delete);
            suspects.findById(suspectId).ifPresent(suspects::delete);
            registryDeleted = true;
        }

        // NO name. NO National ID. NO NID hash. NO suspect id.
        audit.event("CONVOCATION_CLEARED", "DELETE")
                .actor(user)
                .targetRef("convocation", reference)
                .after(Map.of(
                        "convocation_reference", reference,
                        "reason", request.reason().trim(),
                        "registry_record_deleted", String.valueOf(registryDeleted)))
                .context(ctx).save();

        return new ConvocationResponse.Erasure(
                true, reference, registryDeleted,
                registryDeleted
                        ? "The convocation and the registry record it created have been erased."
                        : "The convocation has been erased. The registry record was kept because "
                          + "this person is recorded for other reasons.");
    }

    /**
     * The person is implicated — the matter becomes a case.
     *
     * <p>The convocation row is KEPT here, unlike a clearance: it is the historical
     * context explaining how the case began, and the person is legitimately on the
     * register.
     */
    @Transactional
    public ConvocationResponse escalate(AuthPayload user, UUID id,
                                        ConvocationRequests.Escalate request,
                                        RequestContext ctx) {
        ConvocationRecord record = writable(user, id);
        if ("CLEARED_INNOCENT".equals(record.getStatus())) {
            throw ApiException.badRequest("This person has already been cleared");
        }

        UUID caseId = request.caseId();
        if (caseId != null) {
            cases.findById(caseId)
                    .orElseThrow(() -> ApiException.notFound("Case not found"));
        } else {
            if (request.caseTitle() == null || request.caseTitle().isBlank()) {
                throw ApiException.badRequest("case_id or case_title is required");
            }
            Case opened = new Case();
            opened.setTitle(request.caseTitle().trim());
            opened.setCategory(request.category() == null ? "OTHER" : request.category());
            opened.setStatus("UNDER_INVESTIGATION");
            opened.setClearanceLevel(request.clearanceLevel() == null
                    ? record.getClearanceLevel() : request.clearanceLevel());
            opened.setLeadInstitution("RIB");
            opened.setSummary("Opened from convocation " + record.getConvocationReference()
                    + ". " + request.reason().trim());
            opened.setCreatedBy(user.userId());
            opened.setCreatedAt(OffsetDateTime.now());
            opened.setUpdatedAt(OffsetDateTime.now());
            caseId = saveWithGeneratedReference(opened).getId();
        }

        // Put the person on the case roster — escalation that did not actually link
        // them would leave a case about nobody.
        CaseSuspect.Key key = new CaseSuspect.Key(caseId, record.getSuspectId());
        if (!roster.existsById(key)) {
            roster.save(new CaseSuspect(caseId, record.getSuspectId(), "SUSPECT"));
        }

        String previous = record.getStatus();
        record.setStatus("ESCALATED_TO_CASE");
        record.setCaseId(caseId);
        record.setUpdatedAt(OffsetDateTime.now());
        ConvocationRecord saved = convocations.save(record);

        audit.event("CONVOCATION_ESCALATED", "UPDATE")
                .actor(user).target("convocation", id)
                .classification(record.getClearanceLevel())
                .before(Map.of("status", previous))
                .after(Map.of(
                        "status", "ESCALATED_TO_CASE",
                        "case_id", String.valueOf(caseId),
                        "reason", request.reason().trim()))
                .context(ctx).save();

        return ConvocationResponse.from(saved, suspects.findById(record.getSuspectId()).orElse(null));
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    private Case saveWithGeneratedReference(Case record) {
        String prefix = "RWA-RIB-" + Year.now().getValue() + "-";
        record.setCaseReference(prefix + String.format("%05d", cases.countByReferencePrefix(prefix) + 1));
        try {
            return cases.saveAndFlush(record);
        } catch (DataIntegrityViolationException e) {
            record.setCaseReference(prefix
                    + String.format("%05d", cases.countByReferencePrefix(prefix) + 1)
                    + "-" + System.currentTimeMillis() % 10000);
            try {
                return cases.saveAndFlush(record);
            } catch (DataIntegrityViolationException retry) {
                throw ApiException.conflict("Could not allocate a case reference — please retry");
            }
        }
    }

    private ConvocationRecord load(UUID id) {
        return convocations.findById(id)
                .orElseThrow(() -> ApiException.notFound("Convocation not found"));
    }

    /** Loaded, readable, and writable — convocations belong to RIB alone. */
    private ConvocationRecord writable(AuthPayload user, UUID id) {
        ConvocationRecord record = load(id);
        if (!allowed(user, record)) {
            throw ApiException.forbidden("Insufficient clearance for this record");
        }
        if (!"RIB".equals(user.institution())) {
            throw ApiException.forbidden(
                    "Convocations are issued and resolved by RIB — you are " + user.institution());
        }
        return record;
    }

    private boolean allowed(AuthPayload user, ConvocationRecord record) {
        return user.can("suspects:classify")
                || Rbac.allowedClearances(user.clearance()).contains(record.getClearanceLevel());
    }

    private List<ConvocationResponse> withSubjects(List<ConvocationRecord> rows) {
        if (rows.isEmpty()) {
            return List.of();
        }
        Map<UUID, Suspect> byId = suspects.findAllById(
                        rows.stream().map(ConvocationRecord::getSuspectId).distinct().toList())
                .stream().collect(Collectors.toMap(Suspect::getId, s -> s));
        return rows.stream()
                .map(c -> ConvocationResponse.from(c, byId.get(c.getSuspectId())))
                .toList();
    }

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

    private String sanitise(String q) {
        String safe = blankToNull(q);
        if (safe == null) {
            return null;
        }
        safe = safe.replaceAll("[,()*%]", " ").trim();
        return safe.isEmpty() ? null : safe;
    }

    private static String join(String existing, String addition) {
        return existing == null || existing.isBlank() ? addition : existing + "\n" + addition;
    }

    private static String blankToNull(String v) {
        return v == null || v.isBlank() ? null : v.trim();
    }

    private static long asLong(Object v) {
        return v instanceof Number n ? n.longValue() : 0L;
    }

    /** Today in UTC — the clock report_by was written against. */
    static LocalDate today() {
        return LocalDate.now(ZoneOffset.UTC);
    }
}
