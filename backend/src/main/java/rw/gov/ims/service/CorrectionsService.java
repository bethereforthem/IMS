package rw.gov.ims.service;

import org.springframework.data.domain.Page;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.Pagination;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.CorrectionsRecord;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.dto.corrections.CorrectionsResponse;
import rw.gov.ims.dto.corrections.CreateCorrectionsRequest;
import rw.gov.ims.repository.AlertRepository;
import rw.gov.ims.repository.AuditLogRepository;
import rw.gov.ims.repository.CorrectionsRecordRepository;
import rw.gov.ims.repository.SuspectRepository;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.location.RwLocationService;
import rw.gov.ims.service.location.RwLocationService.LocationCheck;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * The custody register: intake, amendment, release, the activity feed and the
 * aggregates the RCS dashboards render.
 */
@Service
public class CorrectionsService {

    private static final Set<String> SORTABLE = Set.of(
            "created_at", "intake_date", "next_review", "threat_level",
            "facility_name", "custody_status", "sentence_years", "release_date");

    /** The {@code custody_status} enum. A value outside it fails the write in Postgres. */
    private static final Set<String> CUSTODY_STATUSES = Set.of(
            "PRE_TRIAL", "SENTENCED", "TRANSFERRED", "RELEASED", "ESCAPED", "DECEASED");

    /** The statuses that mean the person is physically inside. */
    private static final List<String> IN_CUSTODY = List.of("PRE_TRIAL", "SENTENCED");

    private static final Set<String> UPDATABLE = Set.of(
            "custody_status", "release_date", "threat_level", "next_review", "notes",
            "cell_block", "facility_name", "sentence_end", "sentence_years",
            "court_name", "intake_date", "offense_description");

    /**
     * Intake fields the live schema cannot store.
     *
     * <p>Named explicitly so the response can tell the caller precisely what was
     * dropped, instead of reporting a clean save for a form that was two thirds
     * discarded. Applying {@code corrections_personal_info_migration.sql} is what
     * removes this list.
     */
    private static final List<String> AWAITING_MIGRATION = List.of(
            "father_name", "mother_name", "sex", "place_of_birth", "residential_address",
            "domicile_address", "phone_number", "email", "national_id", "marital_status",
            "profession", "properties_owned", "health_status", "education_level",
            "children_count", "alternative_contact", "party_status", "passport_photo_url",
            "presiding_judge", "verdict_date", "sentence_type", "court_conclusion", "visitor_log");

    static final String MIGRATION_HINT =
            "Run database/corrections_personal_info_migration.sql to store these fields.";

    private static final int MONTHS_OF_HISTORY = 6;
    private static final int RECENT_WINDOW_DAYS = 30;
    private static final int REVIEW_WINDOW_DAYS = 14;

    private final CorrectionsRecordRepository records;
    private final SuspectRepository suspects;
    private final AlertRaiser alertRaiser;
    private final AuditLogRepository auditLog;
    private final RwLocationService locations;
    private final AuditService audit;

    public CorrectionsService(CorrectionsRecordRepository records,
                              SuspectRepository suspects,
                              AlertRaiser alertRaiser,
                              AuditLogRepository auditLog,
                              RwLocationService locations,
                              AuditService audit) {
        this.records = records;
        this.suspects = suspects;
        this.alertRaiser = alertRaiser;
        this.auditLog = auditLog;
        this.locations = locations;
        this.audit = audit;
    }

    public record CorrectionsPage(List<CorrectionsResponse> records,
                                  long total,
                                  int page,
                                  @com.fasterxml.jackson.annotation.JsonProperty("page_size") int pageSize) {
    }

    // ------------------------------------------------------------------
    // Read
    // ------------------------------------------------------------------

    @Transactional(readOnly = true)
    public CorrectionsPage list(String custodyStatus, String facilityName, Integer threatLevel,
                                String q, String sort, String order, Pagination pagination) {

        String safeQ = blankToNull(q);
        if (safeQ != null) {
            // Commas and parentheses terminate a filter list in the previous query
            // language; stripped so a search box cannot smuggle extra predicates.
            safeQ = safeQ.replaceAll("[,()*%]", " ").trim();
            safeQ = safeQ.isEmpty() ? null : safeQ;
        }

        Page<CorrectionsRecord> page = records.search(
                normaliseStatuses(custodyStatus),
                blankToNull(facilityName),
                threatLevel,
                safeQ,
                SORTABLE.contains(sort) ? sort : "created_at",
                "asc".equals(order),
                pagination.toPageable());

        Map<UUID, Suspect> subjects = loadSubjects(page.getContent());

        return new CorrectionsPage(
                page.getContent().stream()
                        .map(r -> CorrectionsResponse.withSubject(r, subjects.get(r.getSuspectId())))
                        .toList(),
                page.getTotalElements(), pagination.page(), pagination.pageSize());
    }

    @Transactional(readOnly = true)
    public CorrectionsResponse get(UUID id) {
        CorrectionsRecord record = records.findById(id)
                .orElseThrow(() -> ApiException.notFound("Corrections record not found"));
        Suspect subject = suspects.findById(record.getSuspectId()).orElse(null);
        return CorrectionsResponse.withNestedSubject(record, subject);
    }

    // ------------------------------------------------------------------
    // Write
    // ------------------------------------------------------------------

    @Transactional
    public Map<String, Object> create(AuthPayload user, CreateCorrectionsRequest request,
                                      RequestContext ctx) {
        if (request.suspectId() == null || isBlank(request.facilityName())) {
            throw ApiException.badRequest("suspect_id and facility_name are required");
        }

        // Village and cell names repeat across the country, so a chain is only
        // trustworthy once each level has been checked against its parent.
        List<String> errors = locations.validateAll(List.of(
                LocationCheck.of("Residential address", request.residence()),
                LocationCheck.of("Domicile address", request.domicile())));
        if (!errors.isEmpty()) {
            throw ApiException.badRequest(String.join("; ", errors));
        }

        if (!suspects.existsById(request.suspectId())) {
            throw ApiException.notFound("Suspect not found");
        }

        String status = orDefault(request.custodyStatus(), "PRE_TRIAL");
        assertCustodyStatus(status);
        assertThreatLevel(request.threatLevel());

        // NOT NULL on the table — an intake recorded without one used to fail with a
        // bare 500 rather than defaulting to now.
        OffsetDateTime intake = request.intakeDate() == null ? OffsetDateTime.now() : request.intakeDate();

        CorrectionsRecord record = new CorrectionsRecord();
        record.setSuspectId(request.suspectId());
        record.setFacilityName(request.facilityName());
        record.setCellBlock(blankToNull(request.cellBlock()));
        record.setCustodyStatus(status);
        record.setIntakeDate(intake);
        record.setSentenceStart(intake.toLocalDate());
        record.setSentenceYears(request.sentenceYears());
        record.setSentenceEnd(request.sentenceYears() == null
                ? null
                : intake.toLocalDate().plusYears(request.sentenceYears()));
        record.setCourtName(blankToNull(request.courtName()));
        record.setOffenseDescription(blankToNull(request.offenseDescription()));
        record.setNextReview(request.nextReview());
        record.setThreatLevel(request.threatLevel());
        record.setNotes(blankToNull(request.notes()));
        record.setCreatedAt(OffsetDateTime.now());
        record.setUpdatedAt(OffsetDateTime.now());

        CorrectionsRecord saved = records.save(record);
        CorrectionsResponse response = CorrectionsResponse.from(saved);

        audit.event("CORRECTIONS_CREATED", "CREATE")
                .actor(user).target("corrections_record", saved.getId())
                .after(response).context(ctx).save();

        List<String> dropped = suppliedButUnsupported(request);
        Map<String, Object> body = new LinkedHashMap<>(toMap(response));
        if (!dropped.isEmpty()) {
            body.put("unsupported_fields", dropped);
            body.put("warning", MIGRATION_HINT);
        }
        return body;
    }

    @Transactional
    public Map<String, Object> update(AuthPayload user, UUID id, Map<String, Object> patch,
                                      RequestContext ctx) {
        CorrectionsRecord record = records.findById(id)
                .orElseThrow(() -> ApiException.notFound("Corrections record not found"));

        boolean touchesSomething = UPDATABLE.stream().anyMatch(patch::containsKey);
        List<String> dropped = AWAITING_MIGRATION.stream().filter(patch::containsKey).toList();
        if (!touchesSomething) {
            // Refused before touching the row: a body of nothing but unrecognised keys
            // would otherwise bump updated_at and write an audit entry for an edit that
            // changed nothing.
            throw ApiException.badRequest("No updatable fields in request");
        }

        CorrectionsResponse before = CorrectionsResponse.from(record);
        String previousStatus = record.getCustodyStatus();

        if (patch.containsKey("custody_status")) {
            String next = asString(patch.get("custody_status"));
            assertCustodyStatus(next);
            record.setCustodyStatus(next);
        }
        if (patch.containsKey("threat_level")) {
            Integer level = asInt(patch.get("threat_level"));
            assertThreatLevel(level);
            record.setThreatLevel(level);
        }
        if (patch.containsKey("facility_name")) {
            record.setFacilityName(asString(patch.get("facility_name")));
        }
        if (patch.containsKey("cell_block")) {
            record.setCellBlock(asString(patch.get("cell_block")));
        }
        if (patch.containsKey("court_name")) {
            record.setCourtName(asString(patch.get("court_name")));
        }
        if (patch.containsKey("offense_description")) {
            record.setOffenseDescription(asString(patch.get("offense_description")));
        }
        if (patch.containsKey("notes")) {
            record.setNotes(asString(patch.get("notes")));
        }
        if (patch.containsKey("sentence_years")) {
            record.setSentenceYears(asInt(patch.get("sentence_years")));
        }
        if (patch.containsKey("release_date")) {
            record.setReleaseDate(asDate(patch.get("release_date")));
        }
        if (patch.containsKey("next_review")) {
            record.setNextReview(asDate(patch.get("next_review")));
        }
        if (patch.containsKey("sentence_end")) {
            record.setSentenceEnd(asDate(patch.get("sentence_end")));
        }
        if (patch.containsKey("intake_date")) {
            record.setIntakeDate(asTimestamp(patch.get("intake_date")));
        }

        String nextStatus = record.getCustodyStatus();
        boolean statusChanged = !nextStatus.equals(previousStatus);

        // A release recorded through this route left actual_release_at empty, which is
        // the column both the events feed and the release statistics read.
        if (statusChanged
                && ("RELEASED".equals(nextStatus) || "TRANSFERRED".equals(nextStatus))
                && record.getActualReleaseAt() == null) {
            record.setActualReleaseAt(patch.containsKey("actual_release_at")
                    ? asTimestamp(patch.get("actual_release_at"))
                    : OffsetDateTime.now());
        }

        record.setUpdatedAt(OffsetDateTime.now());
        CorrectionsRecord saved = records.save(record);
        CorrectionsResponse response = CorrectionsResponse.from(saved);

        audit.event("CORRECTIONS_UPDATED", "UPDATE")
                .actor(user).target("corrections_record", id)
                .before(before).after(response).context(ctx).save();

        Map<String, Object> body = new LinkedHashMap<>(toMap(response));
        if (!dropped.isEmpty()) {
            body.put("unsupported_fields", dropped);
            body.put("warning", MIGRATION_HINT);
        }

        if (statusChanged && "ESCAPED".equals(nextStatus)) {
            UUID alertId = raiseEscapeAlert(user, saved, ctx);
            if (alertId != null) {
                body.put("escape_alert_id", alertId);
            }
        }

        return body;
    }

    /** Recording a release. The record is retained — nothing is deleted here. */
    @Transactional
    public Map<String, Object> release(AuthPayload user, UUID id, RequestContext ctx) {
        CorrectionsRecord record = records.findById(id)
                .orElseThrow(() -> ApiException.notFound("Corrections record not found"));

        CorrectionsResponse before = CorrectionsResponse.from(record);
        record.setCustodyStatus("RELEASED");
        record.setActualReleaseAt(OffsetDateTime.now());
        record.setUpdatedAt(OffsetDateTime.now());
        CorrectionsRecord saved = records.save(record);

        audit.event("CORRECTIONS_RELEASED", "DELETE")
                .actor(user).target("corrections_record", id)
                .before(before).after(CorrectionsResponse.from(saved))
                .context(ctx).save();

        return Map.of("released", true, "id", id);
    }

    /**
     * Raise the CRITICAL cross-institutional alert an escape is supposed to generate.
     *
     * <p>The Custody Overview has always told operators that an escape auto-notifies
     * RNP, NISS and RDF. A failure here is swallowed rather than propagated: the record
     * saying the inmate is gone matters more than the notification about it.
     */
    private UUID raiseEscapeAlert(AuthPayload user, CorrectionsRecord record, RequestContext ctx) {
        Suspect subject = suspects.findById(record.getSuspectId()).orElse(null);
        String name = subject == null || subject.getFullName() == null
                ? "Unknown inmate" : subject.getFullName();
        String reference = subject == null || subject.getImsReference() == null
                ? "—" : subject.getImsReference();
        Integer threat = record.getThreatLevel() != null
                ? record.getThreatLevel()
                : (subject == null ? null : subject.getThreatLevel());

        // Raised in its own transaction. A try/catch here would hide a failure without
        // undoing it — one bad statement aborts the whole Postgres transaction, so the
        // status change this was meant to protect would fail afterwards regardless.
        UUID alertId = alertRaiser.raiseTargeted(
                null, record.getSuspectId(), "CRITICAL", "OFFICER_REPORT",
                "ESCAPE — " + name + " (" + reference + ")",
                "Inmate " + name + " (" + reference + ") has been reported ESCAPED from "
                        + (record.getFacilityName() == null ? "unknown facility" : record.getFacilityName())
                        + (record.getCellBlock() == null ? "" : ", cell " + record.getCellBlock())
                        + ". Threat level " + (threat == null ? "unknown" : threat) + ". "
                        + "Reported by " + user.fullName() + " (" + user.badgeNumber() + ", "
                        + user.institution() + "). Escape protocol triggered — locate and detain.",
                // An escape is not an RCS-only concern; this is the set the Custody
                // Overview names.
                List.of("RCS", "RNP", "NISS", "RDF"),
                true, name, OffsetDateTime.now());

        audit.event("CORRECTIONS_ESCAPE_REPORTED", "CREATE")
                .actor(user).target("corrections_record", record.getId())
                .after(Map.of("escaped", true, "alert_id", String.valueOf(alertId)))
                .context(ctx).save();

        return alertId;
    }

    // ------------------------------------------------------------------
    // Custody events feed
    // ------------------------------------------------------------------

    private static final Map<String, String> AUDIT_EVENT_LABELS = Map.of(
            "CORRECTIONS_CREATED", "Custody record created",
            "CORRECTIONS_UPDATED", "Custody record updated",
            "CORRECTIONS_RELEASED", "Release recorded",
            "CORRECTIONS_ESCAPE_REPORTED", "Escape reported");

    private static final Map<String, String> AUDIT_EVENT_TYPE = Map.of(
            "CORRECTIONS_CREATED", "RECORD_UPDATE",
            "CORRECTIONS_UPDATED", "RECORD_UPDATE",
            "CORRECTIONS_RELEASED", "RELEASE",
            "CORRECTIONS_ESCAPE_REPORTED", "INCIDENT");

    private static final Set<String> VALID_EVENT_TYPES = Set.of(
            "INTAKE", "RELEASE", "REVIEW", "INCIDENT", "TRANSFER", "RECORD_UPDATE");

    public record CustodyEvent(String id,
                               @com.fasterxml.jackson.annotation.JsonProperty("event_type") String eventType,
                               @com.fasterxml.jackson.annotation.JsonProperty("occurred_at") OffsetDateTime occurredAt,
                               String description,
                               String status,
                               @com.fasterxml.jackson.annotation.JsonProperty("correction_id") UUID correctionId,
                               @com.fasterxml.jackson.annotation.JsonProperty("inmate_name") String inmateName,
                               @com.fasterxml.jackson.annotation.JsonProperty("ims_reference") String imsReference,
                               String facility,
                               @com.fasterxml.jackson.annotation.JsonProperty("cell_block") String cellBlock,
                               @com.fasterxml.jackson.annotation.JsonProperty("custody_status") String custodyStatus,
                               @com.fasterxml.jackson.annotation.JsonProperty("officer_name") String officerName,
                               @com.fasterxml.jackson.annotation.JsonProperty("officer_badge") String officerBadge,
                               @com.fasterxml.jackson.annotation.JsonProperty("officer_institution") String officerInstitution) {
    }

    public record EventFeed(List<CustodyEvent> events,
                            long total,
                            int page,
                            @com.fasterxml.jackson.annotation.JsonProperty("page_size") int pageSize,
                            Map<String, Long> counts,
                            List<String> facilities) {
    }

    /**
     * The custody activity feed.
     *
     * <p>There is no {@code custody_events} table — activity is read back off the
     * records themselves. Doing that in the browser meant the feed only ever covered
     * whichever records fitted in one page of the register, and it could not say
     * <em>who</em> recorded an event, because the actor lives in {@code audit_log}.
     * Both sources are combined here.
     *
     * <p>Escape and recapture events are absent because the live table has no
     * {@code escape_reported_at} / {@code escape_recaptured_at} columns; an escape is
     * still represented, through its audit entry.
     */
    @Transactional(readOnly = true)
    public EventFeed events(String typeFilter, String facilityFilter, String q,
                            String order, Pagination pagination) {

        List<CustodyEvent> events = new ArrayList<>();
        OffsetDateTime now = OffsetDateTime.now();

        Map<UUID, CorrectionsRecordRepository.EventRow> byId = new LinkedHashMap<>();
        for (CorrectionsRecordRepository.EventRow r : records.eventRows()) {
            byId.put(r.getId(), r);

            if (r.getIntakeDate() != null) {
                events.add(event(r, ":intake", "INTAKE", at(r.getIntakeDate()), "COMPLETED",
                        "Intake registered" + (r.getCellBlock() == null ? "" : " · cell " + r.getCellBlock()),
                        null, null, null));
            }

            if (r.getActualReleaseAt() != null) {
                events.add(event(r, ":release", "RELEASE", at(r.getActualReleaseAt()), "COMPLETED",
                        "Released from custody", null, null, null));
            } else if (r.getReleaseDate() != null) {
                OffsetDateTime scheduled = atStartOfDay(r.getReleaseDate());
                events.add(event(r, ":release-scheduled", "RELEASE", scheduled,
                        scheduled.isAfter(now) ? "SCHEDULED" : "OVERDUE",
                        "Scheduled release", null, null, null));
            }

            if (r.getNextReview() != null) {
                OffsetDateTime review = atStartOfDay(r.getNextReview());
                boolean future = review.isAfter(now);
                boolean inCustody = IN_CUSTODY.contains(r.getCustodyStatus());
                events.add(event(r, ":review", "REVIEW", review,
                        future ? "SCHEDULED" : inCustody ? "OVERDUE" : "COMPLETED",
                        future ? "Case review scheduled" : "Case review date passed",
                        null, null, null));
            }

            if ("TRANSFERRED".equals(r.getCustodyStatus())) {
                OffsetDateTime at = r.getActualReleaseAt() != null
                        ? at(r.getActualReleaseAt())
                        : (r.getReleaseDate() == null ? null : atStartOfDay(r.getReleaseDate()));
                if (at != null) {
                    events.add(event(r, ":transfer", "TRANSFER", at, "COMPLETED",
                            "Transferred out of " + (r.getFacilityName() == null ? "facility" : r.getFacilityName()),
                            null, null, null));
                }
            }
        }

        // One query for every actor, joined in memory — the alternative is a lookup per
        // event, which is exactly the N+1 this feed exists to avoid.
        for (var a : auditLog.findRecentByTargetType("corrections_record", 500)) {
            if (a.getEventTimestamp() == null) {
                continue;
            }
            var r = a.getTargetId() == null ? null : byId.get(a.getTargetId());
            events.add(new CustodyEvent(
                    "audit:" + a.getId(),
                    AUDIT_EVENT_TYPE.getOrDefault(a.getEventType(), "RECORD_UPDATE"),
                    // Already an OffsetDateTime: this comes back as a mapped entity, not
                    // a projection, so Hibernate has done the conversion.
                    a.getEventTimestamp(),
                    AUDIT_EVENT_LABELS.getOrDefault(a.getEventType(),
                            a.getEventType().replace('_', ' ').toLowerCase()),
                    "COMPLETED",
                    a.getTargetId(),
                    r == null ? null : r.getFullName(),
                    r == null ? null : r.getImsReference(),
                    r == null ? null : r.getFacilityName(),
                    r == null ? null : r.getCellBlock(),
                    r == null ? null : r.getCustodyStatus(),
                    a.getActorName(), a.getActorBadge(), a.getActorInstitution()));
        }

        List<String> facilities = events.stream()
                .map(CustodyEvent::facility).filter(f -> f != null && !f.isBlank())
                .distinct().sorted().toList();

        String search = q == null ? null : q.trim().toLowerCase();
        List<CustodyEvent> filtered = events.stream()
                .filter(e -> typeFilter == null || !VALID_EVENT_TYPES.contains(typeFilter)
                        || e.eventType().equals(typeFilter))
                .filter(e -> facilityFilter == null || facilityFilter.isBlank()
                        || facilityFilter.equals(e.facility()))
                .filter(e -> search == null || search.isEmpty() || (
                        (nullToEmpty(e.inmateName()) + " " + nullToEmpty(e.imsReference()) + " "
                                + nullToEmpty(e.officerName()) + " " + nullToEmpty(e.description()))
                                .toLowerCase().contains(search)))
                .sorted("asc".equals(order)
                        ? Comparator.comparing(CustodyEvent::occurredAt)
                        : Comparator.comparing(CustodyEvent::occurredAt).reversed())
                .toList();

        Map<String, Long> counts = new TreeMap<>();
        filtered.forEach(e -> counts.merge(e.eventType(), 1L, Long::sum));

        int from = Math.min(pagination.offset(), filtered.size());
        int to = Math.min(from + pagination.pageSize(), filtered.size());

        return new EventFeed(filtered.subList(from, to), filtered.size(),
                pagination.page(), pagination.pageSize(), counts, facilities);
    }

    private CustodyEvent event(CorrectionsRecordRepository.EventRow r, String suffix, String type,
                               OffsetDateTime at, String status, String description,
                               String officerName, String officerBadge, String officerInstitution) {
        return new CustodyEvent(r.getId() + suffix, type, at, description, status,
                r.getId(), r.getFullName(), r.getImsReference(), r.getFacilityName(),
                r.getCellBlock(), r.getCustodyStatus(),
                officerName, officerBadge, officerInstitution);
    }

    // ------------------------------------------------------------------
    // Aggregates
    // ------------------------------------------------------------------

    public record FacilityStat(@com.fasterxml.jackson.annotation.JsonProperty("facility_name") String facilityName,
                               long total,
                               @com.fasterxml.jackson.annotation.JsonProperty("in_custody") long inCustody,
                               @com.fasterxml.jackson.annotation.JsonProperty("pre_trial") long preTrial,
                               long sentenced) {
    }

    public record MonthStat(String month, long intake, long releases) {
    }

    /**
     * <p>Every RCS page used to derive its stat cards from whatever the first page of
     * the register happened to return, so "Total Inmates" was really "inmates on page
     * one". These are the same numbers taken from the whole table.
     */
    @Transactional(readOnly = true)
    public Map<String, Object> stats() {
        List<CorrectionsRecordRepository.StatsRow> rows = records.statsRows();
        OffsetDateTime now = OffsetDateTime.now();

        Map<String, Long> byStatus = new TreeMap<>();
        Map<String, Long> byThreat = new TreeMap<>();
        for (int i = 1; i <= 5; i++) {
            byThreat.put(String.valueOf(i), 0L);
        }
        Map<String, long[]> facilities = new LinkedHashMap<>();

        // Last N calendar months, oldest first, pre-seeded so a quiet month renders as
        // a zero bar rather than dropping off the axis.
        List<String> monthKeys = new ArrayList<>();
        Map<String, long[]> monthly = new LinkedHashMap<>();
        LocalDate firstOfThisMonth = LocalDate.now(ZoneOffset.UTC).withDayOfMonth(1);
        for (int i = MONTHS_OF_HISTORY - 1; i >= 0; i--) {
            LocalDate m = firstOfThisMonth.minusMonths(i);
            String key = String.format("%04d-%02d", m.getYear(), m.getMonthValue());
            monthKeys.add(key);
            monthly.put(key, new long[]{0, 0});
        }

        long inCustody = 0, highThreat = 0, reviewsDue = 0, reviewsOverdue = 0;
        long admissionsRecent = 0, releasesRecent = 0;
        long sentenceTotal = 0, sentenceCount = 0;

        for (var r : rows) {
            String status = r.getCustodyStatus() == null ? "UNKNOWN" : r.getCustodyStatus();
            byStatus.merge(status, 1L, Long::sum);
            boolean inside = IN_CUSTODY.contains(status);
            if (inside) {
                inCustody++;
            }

            if (r.getThreatLevel() != null) {
                byThreat.computeIfPresent(String.valueOf(r.getThreatLevel()), (k, v) -> v + 1);
                if (r.getThreatLevel() >= 4) {
                    highThreat++;
                }
            }

            String facility = (r.getFacilityName() == null || r.getFacilityName().isBlank())
                    ? "Unassigned" : r.getFacilityName().trim();
            long[] f = facilities.computeIfAbsent(facility, k -> new long[4]);
            f[0]++;
            if (inside) {
                f[1]++;
            }
            if ("PRE_TRIAL".equals(status)) {
                f[2]++;
            }
            if ("SENTENCED".equals(status)) {
                f[3]++;
            }

            if (r.getIntakeDate() != null) {
                OffsetDateTime intake = at(r.getIntakeDate());
                long[] bucket = monthly.get(monthKeyOf(intake));
                if (bucket != null) {
                    bucket[0]++;
                }
                if (ChronoUnit.DAYS.between(intake, now) <= RECENT_WINDOW_DAYS) {
                    admissionsRecent++;
                }
            }

            // A release only counts once actual_release_at is set; release_date on its
            // own is merely the scheduled date.
            if (r.getActualReleaseAt() != null) {
                OffsetDateTime released = at(r.getActualReleaseAt());
                long[] bucket = monthly.get(monthKeyOf(released));
                if (bucket != null) {
                    bucket[1]++;
                }
                if (ChronoUnit.DAYS.between(released, now) <= RECENT_WINDOW_DAYS) {
                    releasesRecent++;
                }
            }

            // A review that has come and gone without the record leaving custody is
            // overdue, and that is the number a superintendent needs to see.
            if (r.getNextReview() != null && inside) {
                long days = ChronoUnit.DAYS.between(now.toLocalDate(), r.getNextReview());
                if (days < 0) {
                    reviewsOverdue++;
                } else if (days <= REVIEW_WINDOW_DAYS) {
                    reviewsDue++;
                }
            }

            if ("SENTENCED".equals(status) && r.getSentenceYears() != null) {
                sentenceTotal += r.getSentenceYears();
                sentenceCount++;
            }
        }

        List<FacilityStat> byFacility = facilities.entrySet().stream()
                .map(e -> new FacilityStat(e.getKey(), e.getValue()[0], e.getValue()[1],
                        e.getValue()[2], e.getValue()[3]))
                .sorted(Comparator.comparingLong(FacilityStat::total).reversed())
                .toList();

        List<MonthStat> months = monthKeys.stream()
                .map(k -> new MonthStat(shortMonth(k), monthly.get(k)[0], monthly.get(k)[1]))
                .toList();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("total", (long) rows.size());
        out.put("in_custody", inCustody);
        out.put("pre_trial", byStatus.getOrDefault("PRE_TRIAL", 0L));
        out.put("sentenced", byStatus.getOrDefault("SENTENCED", 0L));
        out.put("released", byStatus.getOrDefault("RELEASED", 0L));
        out.put("transferred", byStatus.getOrDefault("TRANSFERRED", 0L));
        out.put("escaped", byStatus.getOrDefault("ESCAPED", 0L));
        out.put("deceased", byStatus.getOrDefault("DECEASED", 0L));
        out.put("high_threat", highThreat);
        out.put("reviews_due", reviewsDue);
        out.put("reviews_overdue", reviewsOverdue);
        out.put("admissions_recent", admissionsRecent);
        out.put("releases_recent", releasesRecent);
        out.put("recent_window_days", RECENT_WINDOW_DAYS);
        out.put("review_window_days", REVIEW_WINDOW_DAYS);
        out.put("avg_sentence_years", sentenceCount == 0
                ? null
                : Math.round((double) sentenceTotal / sentenceCount * 10.0) / 10.0);
        out.put("by_status", byStatus);
        out.put("by_threat", byThreat);
        out.put("by_facility", byFacility);
        out.put("monthly", months);
        return out;
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    private Map<UUID, Suspect> loadSubjects(List<CorrectionsRecord> rows) {
        List<UUID> ids = rows.stream().map(CorrectionsRecord::getSuspectId).distinct().toList();
        if (ids.isEmpty()) {
            return Map.of();
        }
        return suspects.findAllById(ids).stream()
                .collect(Collectors.toMap(Suspect::getId, Function.identity(), (a, b) -> a));
    }

    /** Which migration-dependent fields the caller actually sent. */
    private static List<String> suppliedButUnsupported(CreateCorrectionsRequest r) {
        List<String> out = new ArrayList<>();
        if (r.fatherName() != null) out.add("father_name");
        if (r.motherName() != null) out.add("mother_name");
        if (r.sex() != null) out.add("sex");
        if (r.placeOfBirth() != null) out.add("place_of_birth");
        if (r.residentialAddress() != null) out.add("residential_address");
        if (r.domicileAddress() != null) out.add("domicile_address");
        if (r.phoneNumber() != null) out.add("phone_number");
        if (r.email() != null) out.add("email");
        if (r.nationalId() != null) out.add("national_id");
        if (r.maritalStatus() != null) out.add("marital_status");
        if (r.profession() != null) out.add("profession");
        if (r.propertiesOwned() != null) out.add("properties_owned");
        if (r.healthStatus() != null) out.add("health_status");
        if (r.educationLevel() != null) out.add("education_level");
        if (r.childrenCount() != null) out.add("children_count");
        if (r.alternativeContact() != null) out.add("alternative_contact");
        if (r.partyStatus() != null) out.add("party_status");
        if (r.passportPhotoUrl() != null) out.add("passport_photo_url");
        if (r.presidingJudge() != null) out.add("presiding_judge");
        if (r.verdictDate() != null) out.add("verdict_date");
        if (r.sentenceType() != null) out.add("sentence_type");
        if (r.courtConclusion() != null) out.add("court_conclusion");
        return out;
    }

    private static void assertCustodyStatus(String status) {
        if (!CUSTODY_STATUSES.contains(status)) {
            throw ApiException.badRequest("custody_status must be one of "
                    + String.join(", ", new java.util.TreeSet<>(CUSTODY_STATUSES)));
        }
    }

    private static void assertThreatLevel(Integer level) {
        if (level != null && (level < 1 || level > 5)) {
            throw ApiException.badRequest("threat_level must be an integer between 1 and 5");
        }
    }

    private static Map<String, Object> toMap(CorrectionsResponse r) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", r.id());
        m.put("suspect_id", r.suspectId());
        m.put("case_id", r.caseId());
        m.put("facility_name", r.facilityName());
        m.put("facility", r.facility());
        m.put("cell_block", r.cellBlock());
        m.put("custody_status", r.custodyStatus());
        m.put("status", r.status());
        m.put("intake_date", r.intakeDate());
        m.put("sentence_start", r.sentenceStart());
        m.put("sentence_end", r.sentenceEnd());
        m.put("sentence_years", r.sentenceYears());
        m.put("offense_description", r.offenseDescription());
        m.put("court_name", r.courtName());
        m.put("next_review", r.nextReview());
        m.put("release_date", r.releaseDate());
        m.put("actual_release_at", r.actualReleaseAt());
        m.put("threat_level", r.threatLevel());
        m.put("notes", r.notes());
        m.put("created_at", r.createdAt());
        m.put("updated_at", r.updatedAt());
        return m;
    }

    private static String monthKeyOf(OffsetDateTime t) {
        OffsetDateTime utc = t.withOffsetSameInstant(ZoneOffset.UTC);
        return String.format("%04d-%02d", utc.getYear(), utc.getMonthValue());
    }

    private static String shortMonth(String key) {
        int year = Integer.parseInt(key.substring(0, 4));
        int month = Integer.parseInt(key.substring(5));
        return LocalDate.of(year, month, 1)
                .format(java.time.format.DateTimeFormatter.ofPattern("MMM", java.util.Locale.UK));
    }

    private static OffsetDateTime at(java.time.Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }

    private static OffsetDateTime atStartOfDay(LocalDate date) {
        return date.atStartOfDay().atOffset(ZoneOffset.UTC);
    }

    private static String normaliseStatuses(String status) {
        if (status == null || status.isBlank()) {
            return null;
        }
        return java.util.Arrays.stream(status.split(","))
                .map(String::trim).filter(s -> !s.isEmpty())
                .reduce((a, b) -> a + "," + b).orElse(null);
    }

    private static String nullToEmpty(String s) {
        return s == null ? "" : s;
    }

    private static String asString(Object v) {
        return v == null ? null : String.valueOf(v);
    }

    private static Integer asInt(Object v) {
        if (v == null) {
            return null;
        }
        if (v instanceof Number n) {
            return n.intValue();
        }
        try {
            return Integer.valueOf(String.valueOf(v).trim());
        } catch (NumberFormatException e) {
            throw ApiException.badRequest("threat_level must be an integer between 1 and 5");
        }
    }

    private static LocalDate asDate(Object v) {
        String s = asString(v);
        if (s == null || s.isBlank() || "null".equals(s)) {
            return null;
        }
        try {
            return LocalDate.parse(s.length() > 10 ? s.substring(0, 10) : s);
        } catch (RuntimeException e) {
            throw ApiException.badRequest("Malformed date: " + s);
        }
    }

    private static OffsetDateTime asTimestamp(Object v) {
        String s = asString(v);
        if (s == null || s.isBlank() || "null".equals(s)) {
            return null;
        }
        try {
            return OffsetDateTime.parse(s);
        } catch (RuntimeException e) {
            return asDate(v) == null ? null : asDate(v).atStartOfDay().atOffset(ZoneOffset.UTC);
        }
    }

    private static boolean isBlank(String v) {
        return v == null || v.isBlank();
    }

    private static String blankToNull(String v) {
        return isBlank(v) ? null : v;
    }

    private static String orDefault(String v, String fallback) {
        return isBlank(v) ? fallback : v;
    }
}
