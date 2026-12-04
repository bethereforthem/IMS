package rw.gov.ims.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.Alert;
import rw.gov.ims.domain.CommunityThreatRecord;
import rw.gov.ims.domain.IntelligenceEvent;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.repository.AlertRepository;
import rw.gov.ims.repository.CommunityThreatRecordRepository;
import rw.gov.ims.repository.IntelligenceEventRepository;
import rw.gov.ims.repository.SuspectRepository;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.location.RwLocationService;
import rw.gov.ims.service.location.RwLocationService.LocationCheck;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * The patrol and community-screening surface.
 *
 * <p>Three of these four operations are deliberately <em>result-only</em>: a village
 * leader learns whether a person has a record and how dangerous they are, and never
 * their identity. Only {@code officer-check}, which needs {@code nid:scan} rather than
 * {@code nid:scan:result_only}, returns a name.
 *
 * <p><b>Identity resolution here belongs to {@link ClearanceCheckService} (P10).</b>
 * These endpoints keep their own request validation and their own response shapes —
 * their callers are unchanged — but the lookup underneath is the one the whole estate
 * uses. Three implementations of "find this person by National ID" is three chances for
 * a checkpoint, a village gate and a border post to disagree about who is standing in
 * front of them, and the single-row form two of them used
 * ({@code .maybeSingle()} against a NON-unique index) reported "no match" whenever a
 * person had duplicate rows.
 */
@Service
public class PatrolService {

    private static final Logger log = LoggerFactory.getLogger(PatrolService.class);

    /** Statuses that make a screening match worth waking RNP for. */
    private static final Set<String> ALERT_STATUSES = Set.of("WANTED", "INTERPOL_FLAGGED");

    /** Below this many digits a query is a name, not an identity number. */
    private static final int MIN_ID_DIGITS = 8;

    private static final int MIN_SCREEN_QUERY_LENGTH = 3;
    private static final int MAX_SCREEN_MATCHES = 5;
    private static final int MAX_OWN_REPORTS = 100;

    private final SuspectRepository suspects;
    private final IntelligenceEventRepository events;
    private final AlertRaiser alertRaiser;
    private final RwLocationService locations;
    private final AuditService audit;
    private final ObjectMapper objectMapper;
    private final PersonResolutionService persons;
    private final CommunityThreatRecordRepository communityRecords;
    private final CommunityThreatService communityThreats;
    private final ClearanceCheckService clearance;
    private final SightingRecorder sightings;

    public PatrolService(SuspectRepository suspects, IntelligenceEventRepository events,
                         AlertRaiser alertRaiser, RwLocationService locations,
                         AuditService audit, ObjectMapper objectMapper,
                         PersonResolutionService persons,
                         CommunityThreatRecordRepository communityRecords,
                         CommunityThreatService communityThreats,
                         ClearanceCheckService clearance,
                         SightingRecorder sightings) {
        this.suspects = suspects;
        this.events = events;
        this.alertRaiser = alertRaiser;
        this.locations = locations;
        this.audit = audit;
        this.objectMapper = objectMapper;
        this.persons = persons;
        this.communityRecords = communityRecords;
        this.communityThreats = communityThreats;
        this.clearance = clearance;
        this.sightings = sightings;
    }

    /**
     * Look a person up through the shared resolver.
     *
     * <p>{@code alive} drops DECEASED records, which are not an actionable match for a
     * village leader — dispatching a patrol to detain somebody who has died is worse
     * than no answer. The officer-grade scan deliberately keeps them: an officer holding
     * the document needs to know that is who they are looking at.
     */
    private List<Suspect> lookup(String field, String value, boolean alive) {
        List<Suspect> matches = clearance.resolve(Map.of(field, value)).matches();
        return alive
                ? matches.stream().filter(s -> !"DECEASED".equals(s.getStatus())).toList()
                : matches;
    }

    // ------------------------------------------------------------------
    // Village-leader NID check — classification only
    // ------------------------------------------------------------------

    /**
     * <p>Returns status, threat level and owning institution — never a name. A match
     * records a sighting and raises a CRITICAL broadcast so police can respond.
     *
     * <p>DECEASED records are excluded: they are not an actionable match, and
     * dispatching a patrol to detain someone who has died is worse than no answer.
     */
    @Transactional
    public Map<String, Object> check(AuthPayload user, Map<String, Object> body, RequestContext ctx) {
        String nid = asString(body.get("nid"));
        if (nid == null || !nid.matches("\\d{16}")) {
            throw ApiException.badRequest("NID must be exactly 16 digits");
        }

        List<Suspect> matches = lookup("national_id", nid, true);

        if (matches.isEmpty()) {
            audit.event("NID_CHECK", "READ")
                    .actor(user).after(Map.of("found", false)).context(ctx).save();
            return Map.of("found", false);
        }

        Suspect suspect = matches.get(0);
        IntelligenceEvent event = recordSighting(user, suspect.getId(), "NID_SCAN",
                body, BigDecimal.ONE, "NID check via Village Leader portal", true);

        raiseBroadcast(event, suspect.getId(), "NID_SCAN",
                "VILLAGE INTEL — Criminal Record Found",
                "A village leader has detained an individual with a confirmed criminal record via NID scan."
                        + locationNote(body) + " Immediate police response required.");

        audit.event("NID_CHECK", "READ")
                .actor(user).target("suspect", suspect.getId())
                .after(Map.of("found", true, "alert_sent", true)).context(ctx).save();

        Map<String, Object> classification = new LinkedHashMap<>();
        classification.put("status", suspect.getStatus());
        classification.put("threat_level", suspect.getThreatLevel());
        classification.put("owning_institution", suspect.getOwningInstitution());

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("found", true);
        out.put("classification", classification);
        return out;
    }

    // ------------------------------------------------------------------
    // Officer-grade NID scan — full identity
    // ------------------------------------------------------------------

    /**
     * <p>Unlike {@link #check}, this returns the subject's identity, which is why it
     * needs {@code nid:scan}. DECEASED records are <em>not</em> filtered here: an
     * officer holding the document needs to know that is who they are looking at.
     */
    @Transactional
    public Map<String, Object> officerCheck(AuthPayload user, Map<String, Object> body,
                                            RequestContext ctx) {
        String nid = asString(body.get("nid"));
        if (nid == null || !nid.matches("\\d{16}")) {
            throw ApiException.badRequest("NID must be exactly 16 digits");
        }

        List<Suspect> matches = lookup("national_id", nid, false);

        audit.event("NID_CHECK", "READ")
                .actor(user)
                .target("suspect", matches.isEmpty() ? null : matches.get(0).getId())
                .after(Map.of("found", !matches.isEmpty(), "officer_grade", true))
                .context(ctx).save();

        if (matches.isEmpty()) {
            return Map.of("found", false);
        }

        Suspect suspect = matches.get(0);
        boolean active = !"CLEARED".equals(suspect.getStatus());

        IntelligenceEvent event = recordSighting(user, suspect.getId(), "NID_SCAN", body,
                BigDecimal.ONE, "Mobile NID scan by " + user.institution() + " officer", active);

        if (active) {
            raiseBroadcast(event, suspect.getId(), "NID_SCAN",
                    "NID Match — " + (suspect.getFullName() == null ? "Suspect Identified" : suspect.getFullName()),
                    user.institution() + " officer confirmed NID match: " + suspect.getFullName()
                            + ". Status: " + suspect.getStatus()
                            + ". Threat Level: " + suspect.getThreatLevel() + "/10."
                            + locationNote(body));
        }

        Map<String, Object> identity = new LinkedHashMap<>();
        identity.put("id", suspect.getId());
        identity.put("full_name", suspect.getFullName());
        identity.put("ims_reference", suspect.getImsReference());
        identity.put("status", suspect.getStatus());
        identity.put("threat_level", suspect.getThreatLevel());
        identity.put("owning_institution", suspect.getOwningInstitution());
        identity.put("nationality", suspect.getNationality());

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("found", true);
        out.put("suspect", identity);
        return out;
    }

    // ------------------------------------------------------------------
    // Community screening
    // ------------------------------------------------------------------

    /**
     * Screen a newcomer by name or identity number.
     *
     * <p>Name matching is a case-insensitive <strong>exact</strong> match, never a
     * prefix or substring. A partial search here would let anyone holding the lowest
     * permission in the system enumerate the entire registry a letter at a time.
     */
    @Transactional
    public Map<String, Object> screen(AuthPayload user, Map<String, Object> body, RequestContext ctx) {
        String query = asString(body.get("query"));
        String q = query == null ? "" : query.trim();
        if (q.length() < MIN_SCREEN_QUERY_LENGTH) {
            throw ApiException.badRequest(
                    "Provide a full name or an ID number (at least 3 characters)");
        }

        String digits = q.replaceAll("\\D", "");
        boolean idQuery = digits.length() >= MIN_ID_DIGITS;

        List<Suspect> matches = (idQuery
                ? lookup("national_id", digits, true)
                : lookup("full_name", q, true)).stream()
                .limit(MAX_SCREEN_MATCHES)
                .toList();

        if (matches.isEmpty()) {
            audit.event("COMMUNITY_SCREENING", "READ")
                    .actor(user)
                    .after(Map.of("found", false, "query_type", idQuery ? "ID" : "NAME"))
                    .context(ctx).save();
            return Map.of("found", false);
        }

        boolean alerted = false;
        for (Suspect suspect : matches) {
            IntelligenceEvent event = recordSighting(user, suspect.getId(), "NID_MANUAL", body,
                    idQuery ? BigDecimal.ONE : new BigDecimal("0.8"),
                    "Community screening via Village Leader portal ("
                            + (idQuery ? "ID" : "name") + " match)",
                    true);

            if (ALERT_STATUSES.contains(suspect.getStatus())) {
                alerted = true;
                raiseBroadcast(event, suspect.getId(), "NID_MANUAL",
                        "VILLAGE INTEL — Wanted Person Sighted",
                        "A village leader screened a newcomer and matched a "
                                + suspect.getStatus().replace('_', ' ') + " record."
                                + locationNote(body) + " Immediate police follow-up required.");
            }
        }

        audit.event("COMMUNITY_SCREENING", "READ")
                .actor(user).target("suspect", matches.get(0).getId())
                .after(Map.of("found", true, "match_count", matches.size(),
                        "query_type", idQuery ? "ID" : "NAME", "alert_sent", alerted))
                .context(ctx).save();

        // Classification only — never identity.
        List<Map<String, Object>> classified = matches.stream().map(m -> {
            Map<String, Object> c = new LinkedHashMap<>();
            c.put("status", m.getStatus());
            c.put("threat_level", m.getThreatLevel());
            c.put("owning_institution", m.getOwningInstitution());
            return c;
        }).toList();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("found", true);
        out.put("matches", classified);
        return out;
    }

    // ------------------------------------------------------------------
    // Community reports
    // ------------------------------------------------------------------

    public record ReportFeed(List<Map<String, Object>> events, long total) {
    }

    /**
     * The caller's own reports.
     *
     * <p>A separate endpoint because the general feed requires
     * {@code source_attribution:read}, which VILLAGE_LEADER deliberately lacks — that
     * feed has no institution scoping, so granting it would expose every institution's
     * events. This returns only what this officer filed.
     */
    @Transactional(readOnly = true)
    public ReportFeed myReports(AuthPayload user, Integer limit) {
        int capped = Math.min(MAX_OWN_REPORTS, Math.max(1, limit == null ? 50 : limit));
        List<IntelligenceEvent> rows =
                events.findByOfficerIdOrderByEventTimestampDesc(user.userId(), capped);

        List<Map<String, Object>> mapped = rows.stream().map(e -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", e.getId());
            m.put("source_tag", e.getSourceTag());
            m.put("officer_id", e.getOfficerId());
            m.put("reporting_officer_id", e.getOfficerId());
            m.put("institution", e.getInstitution());
            m.put("suspect_id", e.getSuspectId());
            m.put("location_lat", e.getLocationLat());
            m.put("location_lng", e.getLocationLng());
            m.put("location_description", e.getLocationDescription());
            m.put("classification", e.getClassification());
            m.put("criminal_record_found", e.isCriminalRecordFound());
            m.put("alert_generated", e.isAlertGenerated());
            m.put("confidence", e.getConfidence());
            m.put("notes", e.getNotes());
            m.put("event_timestamp", e.getEventTimestamp());
            m.put("created_at", e.getEventTimestamp() != null ? e.getEventTimestamp() : e.getCreatedAt());
            return m;
        }).toList();

        return new ReportFeed(mapped, mapped.size());
    }

    /**
     * File a community insecurity report.
     *
     * <p>The reported person is resolved against the registry — by National ID hash
     * first, then by exact name — or registered if unknown, so the report is
     * permanently linked to everything else held on them. A name match is refused when
     * the registry record carries a <em>different</em> verified National ID: two people
     * can share a name, and merging them would attach one person's history to another.
     *
     * <p>The plaintext National ID is never stored. It is hashed for matching and the
     * copy kept in the report profile is masked.
     */
    @Transactional
    public Map<String, Object> report(AuthPayload user, Map<String, Object> body, RequestContext ctx) {
        String insecurityType = asString(body.get("insecurity_type"));
        String description = asString(body.get("description"));
        if (isBlank(insecurityType) || isBlank(description)) {
            throw ApiException.badRequest("insecurity_type and description are required");
        }

        @SuppressWarnings("unchecked")
        Map<String, Object> profile = body.get("person") instanceof Map<?, ?> m
                ? (Map<String, Object>) m : new LinkedHashMap<>();
        @SuppressWarnings("unchecked")
        Map<String, Object> location = body.get("location") instanceof Map<?, ?> m
                ? (Map<String, Object>) m : null;

        // The client cascade is the only thing enforcing these on the way in, and a
        // village name is ambiguous without its parents.
        List<String> errors = locations.validateAll(List.of(
                new LocationCheck("Incident location", location, null, "village", false),
                new LocationCheck("Place of birth", profile, RwLocationService.BIRTHPLACE_FIELDS, "district", false),
                new LocationCheck("Residential address", profile, RwLocationService.RESIDENTIAL_FIELDS, "village", false),
                new LocationCheck("Domicile address", profile, RwLocationService.DOMICILE_FIELDS, "village", false)));
        if (!errors.isEmpty()) {
            throw ApiException.badRequest(String.join("; ", errors));
        }

        // `person_name` is the older flat field; the 20-field profile supersedes it but
        // both shapes are still posted by clients in the field.
        String fullName = firstNonBlank(asString(profile.get("full_name")), asString(body.get("person_name")));
        fullName = fullName == null ? "" : fullName.trim();

        // Identity resolution is NOT done here. Every institution's intake goes through
        // PersonResolutionService so that the same human being resolves to one registry
        // row no matter which form recorded them — the whole point of mandate clause 1.
        Map<String, Object> forResolution = new LinkedHashMap<>(profile);
        forResolution.put("full_name", fullName);

        PersonResolutionService.PersonIdentity identity = persons.normalise(forResolution);
        PersonResolutionService.Resolution resolution = persons.resolve(
                user, identity, "RNP",
                "Registered from a village leader community report by "
                        + user.badgeNumber() + " (" + user.fullName() + ") on "
                        + LocalDate.now() + ". Suspected: " + insecurityType.replace('_', ' ') + ".",
                ctx);

        UUID suspectId = resolution.suspectId();
        boolean matchedExisting = resolution.matchedExisting();

        // The extended civil profile has a real home in person_profiles. It is STILL
        // mirrored into the event notes below: the community-report feed, the 360°
        // profile and SuspectDetailModal read it from there, and P07 keeps that read
        // path working through the transition rather than migrating readers and writers
        // in the same change.
        List<String> profileFields = persons.writeProfile(suspectId, forResolution);

        Map<String, Object> storedProfile = new LinkedHashMap<>(profile);
        storedProfile.put("full_name", fullName.isEmpty() ? "Unknown" : fullName);
        storedProfile.put("national_id_or_passport", identity.maskedId());

        Map<String, Object> notes = new LinkedHashMap<>();
        notes.put("person_name", fullName.isEmpty() ? "Unknown" : fullName);
        notes.put("insecurity_type", insecurityType);
        notes.put("description", description);
        notes.put("file_urls", body.get("file_urls") instanceof List<?> l ? l : List.of());
        notes.put("person_profile", storedProfile);
        notes.put("matched_existing_record", matchedExisting);
        // How the register decided this was an existing person, and what this submission
        // contributed. The form renders this as per-field provenance so an officer can
        // see which values were already held and which their report added.
        notes.put("resolution_method", resolution.method().name());
        notes.put("identity_fields_filled", resolution.filledFields());
        notes.put("profile_fields_written", profileFields);

        IntelligenceEvent event = new IntelligenceEvent();
        event.setSourceTag("OFFICER_REPORT");
        event.setSuspectId(suspectId);
        event.setOfficerId(user.userId());
        event.setInstitution(user.institution());
        event.setLocationLat(asDecimal(body.get("location_lat")));
        event.setLocationLng(asDecimal(body.get("location_lng")));
        event.setLocationDescription(asString(body.get("location_description")));
        event.setCriminalRecordFound(matchedExisting);
        event.setAlertGenerated(false);
        event.setNotes(writeJson(notes));
        event.setEventTimestamp(OffsetDateTime.now());
        event.setCreatedAt(OffsetDateTime.now());
        IntelligenceEvent saved = events.save(event);

        // The structured half of the same report (P07, mandate 2f). Written in THIS
        // transaction, not a REQUIRES_NEW one: the row carries an FK to the event above,
        // which a separate transaction could not yet see.
        CommunityThreatRecord structured = writeStructuredRecord(
                user, saved, suspectId, insecurityType, description, fullName,
                identity.maskedId(), storedProfile, body, location, matchedExisting,
                resolution, profileFields);

        // Escalation (mandate 2f). A community report about somebody who is already
        // wanted, already deserted, already summoned and absent, or already moving
        // under a recorded transit is not a new grievance — it is a sighting.
        List<String> escalationKinds = List.of();
        if (structured != null) {
            escalationKinds = communityThreats.escalationKinds(suspectId);
            if (!escalationKinds.isEmpty()) {
                structured.setEscalated(true);
                structured.setEscalationReasons(objectMapper.valueToTree(escalationKinds));
                structured.setEscalatedAt(OffsetDateTime.now());
                communityRecords.save(structured);
            }
        }

        String typeLabel = insecurityType.replace('_', ' ');
        raiseBroadcastWithSeverity(saved, suspectId, "OFFICER_REPORT", "HIGH",
                matchedExisting
                        ? "VILLAGE INTEL — Report on KNOWN IMS Subject"
                        : "VILLAGE INTEL — Community Insecurity Report",
                "Village leader reports: " + typeLabel + ". Person: "
                        + (fullName.isEmpty() ? "Unknown" : fullName) + "."
                        + (matchedExisting ? " Subject already has records in the IMS registry." : "")
                        + locationNote(body) + " "
                        + description.substring(0, Math.min(120, description.length())));

        // Targeted at RNP and RIB, and raised AFTER the record it describes exists: an
        // alert pointing at a report that failed to save is worse than no alert.
        if (!escalationKinds.isEmpty()) {
            communityThreats.raiseEscalation(user, structured,
                    suspects.findById(suspectId).orElse(null), escalationKinds);
        }

        audit.event("COMMUNITY_REPORT_SUBMITTED", "CREATE")
                .actor(user).target("intelligence_event", saved.getId())
                .after(Map.of(
                        "insecurity_type", insecurityType,
                        "person_name", fullName.isEmpty() ? "Unknown" : fullName,
                        "suspect_id", String.valueOf(suspectId),
                        "matched_existing_record", matchedExisting,
                        "community_threat_record_id",
                        structured == null ? "none" : String.valueOf(structured.getId()),
                        // The kinds, in the audit trail only. The reporter's response
                        // below carries none of this — see the escalation note there.
                        "escalated_on", escalationKinds.isEmpty() ? "none"
                                : String.join(",", escalationKinds)))
                .context(ctx).save();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", saved.getId());
        out.put("source_tag", saved.getSourceTag());
        out.put("officer_id", saved.getOfficerId());
        out.put("institution", saved.getInstitution());
        out.put("location_lat", saved.getLocationLat());
        out.put("location_lng", saved.getLocationLng());
        out.put("location_description", saved.getLocationDescription());
        out.put("classification", saved.getClassification());
        out.put("criminal_record_found", saved.isCriminalRecordFound());
        out.put("alert_generated", saved.isAlertGenerated());
        out.put("notes", saved.getNotes());
        out.put("event_timestamp", saved.getEventTimestamp());
        out.put("created_at", saved.getCreatedAt());
        out.put("suspect_id", suspectId);
        out.put("matched_existing_record", matchedExisting);
        // The id of the structured record, so the reporter's own feed can link to it.
        //
        // Nothing about escalation is returned. Escalation fires on warrants,
        // desertions, convocations and transits — records a village leader holds no
        // clearance for and, under the P06 compartment rule, must not learn the
        // existence of. `matched_existing_record` is a different and deliberate
        // disclosure: it says the register already knows this person, which is exactly
        // what the screening channel already tells them.
        out.put("community_threat_record_id", structured == null ? null : structured.getId());
        return out;
    }

    /**
     * Write the structured half of a community report.
     *
     * <p>Returns {@code null} — without failing the report — when the person could not
     * be resolved, or when {@code community_register_migration.sql} has not been applied
     * yet. The report itself is already saved as an event by the time this runs, and
     * losing it because an optional side table is absent would be the worse outcome.
     *
     * <p>The table check is a {@code to_regclass} probe rather than a try/catch around
     * the insert. Once any statement fails inside a Postgres transaction the whole
     * transaction is poisoned, so catching the exception would hide the failure without
     * undoing it and the caller would then fail somewhere unrelated — and this
     * particular insert cannot be moved to a transaction of its own, because it carries
     * an FK to an event that transaction could not yet see.
     */
    private CommunityThreatRecord writeStructuredRecord(
            AuthPayload user, IntelligenceEvent event, UUID suspectId,
            String insecurityType, String description, String fullName, String maskedId,
            Map<String, Object> storedProfile, Map<String, Object> body,
            Map<String, Object> location, boolean matchedExisting,
            PersonResolutionService.Resolution resolution, List<String> profileFields) {

        if (suspectId == null) {
            // Parity with the pre-P07 behaviour: an unidentifiable submission still
            // lands as an event. It cannot become a register record, because a record
            // about nobody is not a record.
            log.warn("Community report {} has no resolved subject — structured record skipped",
                    event.getId());
            return null;
        }

        if (!communityRecords.tableExists()) {
            log.warn("community_threat_records is absent — apply "
                    + "database/community_register_migration.sql. Report {} stored as an event only.",
                    event.getId());
            return null;
        }

        // Idempotent by event, matching the unique partial index. Re-filing the same
        // event — which the backfill can also do — must not double-count the register.
        CommunityThreatRecord record = communityRecords
                .findByIntelligenceEventId(event.getId())
                .orElseGet(CommunityThreatRecord::new);

        record.setSuspectId(suspectId);
        record.setIntelligenceEventId(event.getId());
        record.setReporterId(user.userId());
        record.setInstitution(user.institution());
        record.setInsecurityType(insecurityType);
        record.setDescription(description);
        record.setPersonName(fullName == null || fullName.isEmpty() ? null : fullName);
        record.setMaskedNationalId(maskedId == null || maskedId.isEmpty() ? null : maskedId);
        record.setPersonProfile(objectMapper.valueToTree(storedProfile));
        record.setFileUrls(objectMapper.valueToTree(
                body.get("file_urls") instanceof List<?> l ? l : List.of()));

        if (location != null) {
            record.setProvince(asString(location.get("province")));
            record.setDistrict(asString(location.get("district")));
            record.setSector(asString(location.get("sector")));
            record.setCell(asString(location.get("cell")));
            record.setVillage(asString(location.get("village")));
        }
        record.setLocationLat(event.getLocationLat());
        record.setLocationLng(event.getLocationLng());
        record.setLocationDescription(event.getLocationDescription());

        record.setMatchedExistingRecord(matchedExisting);
        record.setResolutionMethod(resolution.method().name());
        record.setIdentityFieldsFilled(objectMapper.valueToTree(resolution.filledFields()));
        record.setProfileFieldsWritten(objectMapper.valueToTree(profileFields));

        record.setReportedAt(event.getEventTimestamp() == null
                ? OffsetDateTime.now() : event.getEventTimestamp());
        record.setUpdatedAt(OffsetDateTime.now());

        return communityRecords.save(record);
    }

    // ------------------------------------------------------------------
    // Shared internals
    // ------------------------------------------------------------------

    private IntelligenceEvent recordSighting(AuthPayload user, UUID suspectId, String sourceTag,
                                             Map<String, Object> body, BigDecimal confidence,
                                             String notes, boolean criminalRecordFound) {
        IntelligenceEvent event = new IntelligenceEvent();
        event.setSourceTag(sourceTag);
        event.setSuspectId(suspectId);
        event.setOfficerId(user.userId());
        event.setInstitution(user.institution());
        event.setLocationLat(asDecimal(body.get("location_lat")));
        event.setLocationLng(asDecimal(body.get("location_lng")));
        event.setLocationDescription(asString(body.get("location_description")));
        event.setCriminalRecordFound(criminalRecordFound);
        event.setAlertGenerated(false);
        event.setConfidence(confidence);
        event.setNotes(notes);
        event.setEventTimestamp(OffsetDateTime.now());
        event.setCreatedAt(OffsetDateTime.now());
        // Committed before the alert that references it. AlertRaiser runs in its own
        // transaction and cannot see an uncommitted row, so alerts.intelligence_event_id
        // failed its foreign key on every match — and the resulting rollback surfaced as
        // a 500 from the check itself. See SightingRecorder.
        UUID id = sightings.record(event);
        event.setId(id);
        return event;
    }

    private void raiseBroadcast(IntelligenceEvent event, UUID suspectId, String sourceTag,
                                String title, String message) {
        raiseBroadcastWithSeverity(event, suspectId, sourceTag, "CRITICAL", title, message);
    }

    /**
     * Raise an untargeted (estate-wide) alert and mark the event as having produced one.
     *
     * <p>Delegated to {@link AlertRaiser} so it commits separately. Catching the
     * exception here instead would hide the failure without undoing it: a failed
     * statement poisons the whole Postgres transaction, so the sighting this was meant
     * to protect would then fail too, with an unrelated error.
     */
    private void raiseBroadcastWithSeverity(IntelligenceEvent event, UUID suspectId,
                                            String sourceTag, String severity,
                                            String title, String message) {
        // After-commit for the same foreign-key reason as the desertion register: a
        // village report resolves-or-creates the person it names, and this alert
        // references them.
        final UUID eventId = event.getId();
        AfterCommit.run("patrol broadcast", () -> {
            UUID alertId = alertRaiser.raiseBroadcast(eventId, suspectId, severity, sourceTag,
                    title, message, true, null, OffsetDateTime.now());
            if (alertId != null) {
                sightings.markAlerted(eventId);
            }
        });
    }

    // ------------------------------------------------------------------
    // Small helpers
    // ------------------------------------------------------------------

    private String locationNote(Map<String, Object> body) {
        String description = asString(body.get("location_description"));
        return isBlank(description) ? "" : " Location: " + description + ".";
    }




    private String writeJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (Exception e) {
            return "{}";
        }
    }

    private static String firstNonBlank(String a, String b) {
        if (a != null && !a.isBlank()) {
            return a;
        }
        return (b != null && !b.isBlank()) ? b : null;
    }

    private static LocalDate parseDate(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return LocalDate.parse(raw.length() > 10 ? raw.substring(0, 10) : raw);
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static BigDecimal asDecimal(Object v) {
        if (v == null) {
            return null;
        }
        if (v instanceof Number n) {
            return new BigDecimal(n.toString());
        }
        String s = String.valueOf(v).trim();
        if (s.isEmpty() || "null".equals(s)) {
            return null;
        }
        try {
            return new BigDecimal(s);
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private static String asString(Object v) {
        return v == null ? null : String.valueOf(v);
    }

    private static boolean isBlank(String v) {
        return v == null || v.isBlank();
    }
}
