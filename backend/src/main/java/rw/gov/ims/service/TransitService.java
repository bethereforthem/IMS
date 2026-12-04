package rw.gov.ims.service;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.Pagination;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.domain.TransitRecord;
import rw.gov.ims.dto.transit.CreateTransitRequest;
import rw.gov.ims.dto.transit.TransitResponse;
import rw.gov.ims.repository.SuspectRepository;
import rw.gov.ims.repository.TransitRecordRepository;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.CaseAccess;
import rw.gov.ims.security.Rbac;
import rw.gov.ims.service.location.RwLocationService;
import rw.gov.ims.service.location.RwLocationService.LocationCheck;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * The movement register (mandate 2a).
 *
 * <p>The half of the system goal concerned with knowing <em>when they are going</em>,
 * not merely where they have been. Origin and destination are <b>recorded</b>, not
 * sensed — an officer's typed claim must never be mistaken for a detection, which is
 * why this table is separate from {@code location_records} and the camera layer.
 *
 * <p>Recording a journey runs the shared {@link AdverseRecordService} check over the
 * subject. That is what makes this a prevention tool rather than a logbook: a person
 * who is wanted, has an outstanding warrant, has deserted, or is ignoring a
 * convocation cannot be entered as an ordinary traveller without a CRITICAL alert
 * reaching the destination district's command.
 */
@Service
public class TransitService {

    private static final Set<String> STATUSES =
            Set.of("PLANNED", "IN_TRANSIT", "ARRIVED", "ABORTED");

    private static final Set<String> SORTABLE =
            Set.of("departure_at", "created_at", "risk_assessment");

    private static final List<String> VALID_CLEARANCES =
            List.of("UNCLASSIFIED", "CONFIDENTIAL", "SECRET", "TOP_SECRET");

    /** The only fields a PATCH may touch. Status moves through its own transitions. */
    private static final Set<String> UPDATABLE = Set.of(
            "mode_of_travel", "carrier_name", "vehicle_plate", "purpose",
            "risk_notes", "risk_assessment", "expected_arrival_at",
            "actual_arrival_at", "status", "destination_description");

    private static final int TOP_DESTINATIONS = 5;

    private final TransitRecordRepository transits;
    private final SuspectRepository suspects;
    private final PersonResolutionService persons;
    private final AdverseRecordService adverse;
    private final AlertRaiser alertRaiser;
    private final AuditService audit;
    private final RwLocationService locations;

    public TransitService(TransitRecordRepository transits,
                          SuspectRepository suspects,
                          PersonResolutionService persons,
                          AdverseRecordService adverse,
                          AlertRaiser alertRaiser,
                          AuditService audit,
                          RwLocationService locations) {
        this.transits = transits;
        this.suspects = suspects;
        this.persons = persons;
        this.adverse = adverse;
        this.alertRaiser = alertRaiser;
        this.audit = audit;
        this.locations = locations;
    }

    // ------------------------------------------------------------------
    // Read
    // ------------------------------------------------------------------

    @Transactional(readOnly = true)
    public TransitResponse.Page list(AuthPayload user, String status, Boolean adverseOnly,
                                     String originDistrict, String destinationDistrict,
                                     OffsetDateTime since, String q,
                                     String sort, String order, Pagination pagination) {

        String scope = CaseAccess.CROSS_INSTITUTION.contains(user.institution())
                ? null
                : user.institution();
        String clearances = clearanceFilter(user);
        String safeSort = SORTABLE.contains(sort) ? sort : "departure_at";
        boolean asc = "asc".equalsIgnoreCase(order);

        List<TransitRecord> rows = transits.search(
                scope, normaliseStatuses(status), clearances, adverseOnly,
                blankToNull(originDistrict), blankToNull(destinationDistrict),
                since, sanitise(q), safeSort, asc,
                pagination.pageSize(), pagination.offset());

        long total = transits.countMatching(
                scope, normaliseStatuses(status), clearances, adverseOnly,
                blankToNull(originDistrict), blankToNull(destinationDistrict),
                since, sanitise(q));

        return new TransitResponse.Page(
                withSubjects(rows), total, pagination.page(), pagination.pageSize());
    }

    @Transactional(readOnly = true)
    public TransitResponse get(AuthPayload user, UUID id, RequestContext ctx) {
        TransitRecord record = transits.findById(id)
                .orElseThrow(() -> ApiException.notFound("Transit record not found"));

        String denial = readDenial(user, record);
        if (denial != null) {
            audit.event("TRANSIT_READ_DENIED", "DENY")
                    .actor(user).target("transit_record", id)
                    .classification(record.getClearanceLevel())
                    .after(Map.of("reason", denial))
                    .context(ctx).save();
            throw ApiException.forbidden(denial);
        }
        return TransitResponse.from(record, suspects.findById(record.getSuspectId()).orElse(null));
    }

    @Transactional(readOnly = true)
    public TransitResponse.Stats stats(AuthPayload user) {
        String scope = CaseAccess.CROSS_INSTITUTION.contains(user.institution())
                ? null
                : user.institution();
        String clearances = clearanceFilter(user);

        Map<String, Object> row = transits.stats(scope, clearances);
        List<Map<String, Object>> destinations =
                transits.topDestinations(scope, clearances, TOP_DESTINATIONS);

        return new TransitResponse.Stats(
                asLong(row.get("today_count")),
                asLong(row.get("high_risk_count")),
                asLong(row.get("in_transit_count")),
                destinations);
    }

    /** This person's movement timeline, for the 360° profile. */
    @Transactional(readOnly = true)
    public List<TransitResponse> forSubject(AuthPayload user, UUID suspectId) {
        List<TransitRecord> visible = transits.findForProfile(suspectId, clearanceFilter(user))
                .stream()
                .filter(t -> readDenial(user, t) == null)
                .toList();
        return withSubjects(visible);
    }

    // ------------------------------------------------------------------
    // Write
    // ------------------------------------------------------------------

    @Transactional
    public TransitResponse create(AuthPayload user, CreateTransitRequest request,
                                  RequestContext ctx) {

        // Validate the administrative chains before anything is written. A village
        // name without its parents is ambiguous — nine cells are called Karambi — and
        // the client cascade is the only other thing enforcing this.
        List<String> errors = locations.validateAll(List.of(
                new LocationCheck("Origin", request.origin(), null, "district", false),
                new LocationCheck("Destination", request.destination(), null, "district", false)));
        if (!errors.isEmpty()) {
            throw ApiException.badRequest(String.join("; ", errors));
        }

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
                user, person, user.institution(),
                "Recorded in transit by " + user.badgeNumber()
                        + " (" + user.fullName() + ") on " + java.time.LocalDate.now() + ".",
                ctx);

        if (!resolution.resolved()) {
            throw ApiException.badRequest("Could not identify the person — a full name is required");
        }
        persons.writeProfile(resolution.suspectId(), request.personProfile());

        // THE PREVENTION STEP. Recording a journey is the moment the system can still
        // act, so the register is asked what it holds about this person before the
        // record is closed. The finding is stored as a flag and alerted on; it is
        // never merely displayed and forgotten.
        AdverseRecordService.Finding finding = adverse.check(resolution.suspectId());

        TransitRecord record = new TransitRecord();
        record.setSuspectId(resolution.suspectId());
        record.setInstitution(user.institution());
        record.setOriginProvince(chain(request.origin(), "province"));
        record.setOriginDistrict(chain(request.origin(), "district"));
        record.setOriginSector(chain(request.origin(), "sector"));
        record.setOriginDescription(blankToNull(request.originDescription()));
        record.setOriginLat(request.originLat());
        record.setOriginLng(request.originLng());
        record.setDestinationProvince(chain(request.destination(), "province"));
        record.setDestinationDistrict(chain(request.destination(), "district"));
        record.setDestinationSector(chain(request.destination(), "sector"));
        record.setDestinationDescription(blankToNull(request.destinationDescription()));
        record.setDestinationLat(request.destinationLat());
        record.setDestinationLng(request.destinationLng());
        record.setModeOfTravel(blankToNull(request.modeOfTravel()));
        record.setCarrierName(blankToNull(request.carrierName()));
        record.setVehiclePlate(blankToNull(request.vehiclePlate()));
        record.setDepartureAt(request.departureAt() == null
                ? OffsetDateTime.now() : request.departureAt());
        record.setExpectedArrivalAt(request.expectedArrivalAt());
        record.setPurpose(blankToNull(request.purpose()));
        record.setRiskAssessment(request.riskAssessment());
        record.setRiskNotes(blankToNull(request.riskNotes()));
        record.setAdverseRecordFound(finding.adverse());
        record.setStatus("PLANNED");
        record.setClearanceLevel(clearance);
        record.setRecordedBy(user.userId());
        record.setCreatedAt(OffsetDateTime.now());
        record.setUpdatedAt(OffsetDateTime.now());

        TransitRecord saved = transits.save(record);
        Suspect subject = suspects.findById(resolution.suspectId()).orElse(null);

        if (finding.adverse()) {
            raiseAdverseAlert(user, saved, subject, finding);
        }

        audit.event("TRANSIT_RECORDED", "CREATE")
                .actor(user).target("transit_record", saved.getId())
                .classification(clearance)
                .after(Map.of(
                        "suspect_id", String.valueOf(saved.getSuspectId()),
                        "origin_district", String.valueOf(saved.getOriginDistrict()),
                        "destination_district", String.valueOf(saved.getDestinationDistrict()),
                        "adverse_record_found", String.valueOf(finding.adverse()),
                        "adverse_kinds", String.join(",", finding.kinds())))
                .context(ctx).save();

        // The finding is returned so the officer sees it immediately rather than
        // completing the entry and moving on. "Block silent completion" means the
        // response cannot be mistaken for an ordinary success.
        return TransitResponse.from(saved, subject, adverse.describe(finding));
    }

    @Transactional
    public TransitResponse patch(AuthPayload user, UUID id, Map<String, Object> updates,
                                 RequestContext ctx) {
        TransitRecord record = transits.findById(id)
                .orElseThrow(() -> ApiException.notFound("Transit record not found"));

        String denial = readDenial(user, record);
        if (denial != null) {
            throw ApiException.forbidden(denial);
        }
        // Reading another institution's record is allowed for NISS and RNP; amending
        // one is not. The register's author owns their entry.
        if (!record.getInstitution().equals(user.institution())) {
            throw ApiException.forbidden("This transit record belongs to another institution");
        }

        Map<String, Object> before = new LinkedHashMap<>();
        Map<String, Object> after = new LinkedHashMap<>();

        for (String key : updates.keySet()) {
            if (!UPDATABLE.contains(key)) {
                throw ApiException.badRequest("Field not updatable: " + key);
            }
        }

        if (updates.containsKey("status")) {
            String next = String.valueOf(updates.get("status")).trim().toUpperCase(Locale.ROOT);
            if (!STATUSES.contains(next)) {
                throw ApiException.badRequest("status must be one of " + STATUSES);
            }
            before.put("status", record.getStatus());
            record.setStatus(next);
            after.put("status", next);
            // Arriving without an arrival time leaves a journey that reads as complete
            // but has no completion; stamp it rather than leaving the gap.
            if ("ARRIVED".equals(next) && record.getActualArrivalAt() == null) {
                record.setActualArrivalAt(OffsetDateTime.now());
                after.put("actual_arrival_at", record.getActualArrivalAt());
            }
        }
        applyText(updates, "mode_of_travel", record::getModeOfTravel, record::setModeOfTravel, before, after);
        applyText(updates, "carrier_name", record::getCarrierName, record::setCarrierName, before, after);
        applyText(updates, "vehicle_plate", record::getVehiclePlate, record::setVehiclePlate, before, after);
        applyText(updates, "purpose", record::getPurpose, record::setPurpose, before, after);
        applyText(updates, "risk_notes", record::getRiskNotes, record::setRiskNotes, before, after);
        applyText(updates, "destination_description",
                record::getDestinationDescription, record::setDestinationDescription, before, after);

        if (updates.containsKey("risk_assessment")) {
            Object raw = updates.get("risk_assessment");
            Integer next = raw instanceof Number n ? n.intValue() : null;
            if (next != null && (next < 1 || next > 5)) {
                throw ApiException.badRequest("risk_assessment must be between 1 and 5");
            }
            before.put("risk_assessment", record.getRiskAssessment());
            record.setRiskAssessment(next);
            after.put("risk_assessment", next);
        }

        if (after.isEmpty()) {
            throw ApiException.badRequest("No updatable field supplied");
        }

        record.setUpdatedAt(OffsetDateTime.now());
        TransitRecord saved = transits.save(record);

        audit.event("TRANSIT_UPDATED", "UPDATE")
                .actor(user).target("transit_record", id)
                .classification(record.getClearanceLevel())
                .before(before).after(after)
                .context(ctx).save();

        return TransitResponse.from(saved, suspects.findById(record.getSuspectId()).orElse(null));
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    /**
     * Alert the destination district's command.
     *
     * <p>Titled for the destination rather than the origin on purpose: the officers
     * who need to know are the ones this person is arriving among, not the ones they
     * have already left.
     */
    private void raiseAdverseAlert(AuthPayload user, TransitRecord record,
                                   Suspect subject, AdverseRecordService.Finding finding) {
        List<String> targets = new ArrayList<>(List.of("RNP", "NISS"));
        if (!targets.contains(record.getInstitution())) {
            targets.add(record.getInstitution());
        }

        String name = subject == null ? "Unnamed subject" : subject.getFullName();
        String destination = record.getDestinationDistrict() == null
                ? "an unrecorded destination" : record.getDestinationDistrict();

        String title = "TRANSIT — " + destination + " — subject of interest inbound";
        String message = name
                + (subject != null && subject.getImsReference() != null
                    ? " (" + subject.getImsReference() + ")" : "")
                + " recorded in transit from "
                + (record.getOriginDistrict() == null ? "an unrecorded origin" : record.getOriginDistrict())
                + " to " + destination
                + (record.getVehiclePlate() == null ? "" : ", vehicle " + record.getVehiclePlate())
                + ", departing " + record.getDepartureAt() + ". "
                + "Register findings: " + String.join("; ", finding.reasons()) + ". "
                + "Recorded by " + user.badgeNumber() + ".";

        // Same after-commit reason as the desertion register: the traveller may have
        // been created by persons.resolve() in this very transaction.
        final UUID subjectId = record.getSuspectId();
        final String severity = finding.severity();
        AfterCommit.run("transit alert", () -> alertRaiser.raiseTargeted(
                null, subjectId, severity, "OFFICER_REPORT",
                title, message, targets, true, name, OffsetDateTime.now()));
    }

    /**
     * Read scope: NISS and RNP see every institution's movements, everyone else sees
     * their own. Same rule as cases and desertions, deliberately.
     */
    private String readDenial(AuthPayload user, TransitRecord record) {
        int userRank = Rbac.clearanceRank(user.clearance());
        int recordRank = Rbac.clearanceRank(record.getClearanceLevel());
        if (recordRank > userRank && !user.can("suspects:classify")) {
            return "Insufficient clearance — this record is classified "
                    + record.getClearanceLevel();
        }
        if (!CaseAccess.CROSS_INSTITUTION.contains(user.institution())
                && !record.getInstitution().equals(user.institution())) {
            return "This transit record belongs to another institution";
        }
        return null;
    }

    private List<TransitResponse> withSubjects(List<TransitRecord> rows) {
        if (rows.isEmpty()) {
            return List.of();
        }
        Map<UUID, Suspect> byId = suspects.findAllById(
                        rows.stream().map(TransitRecord::getSuspectId).distinct().toList())
                .stream().collect(Collectors.toMap(Suspect::getId, s -> s));
        return rows.stream()
                .map(t -> TransitResponse.from(t, byId.get(t.getSuspectId())))
                .toList();
    }

    private String clearanceFilter(AuthPayload user) {
        if (user.can("suspects:classify")) {
            return null;
        }
        return String.join(",", Rbac.allowedClearances(user.clearance()));
    }

    private static String chain(Map<String, Object> location, String level) {
        if (location == null) {
            return null;
        }
        Object v = location.get(level);
        return v == null || String.valueOf(v).isBlank() ? null : String.valueOf(v).trim();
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

    private void applyText(Map<String, Object> updates, String key,
                           java.util.function.Supplier<String> getter,
                           java.util.function.Consumer<String> setter,
                           Map<String, Object> before, Map<String, Object> after) {
        if (!updates.containsKey(key)) {
            return;
        }
        Object raw = updates.get(key);
        String next = raw == null ? null : blankToNull(String.valueOf(raw));
        before.put(key, getter.get());
        setter.accept(next);
        after.put(key, next);
    }

    private static String blankToNull(String v) {
        return v == null || v.isBlank() ? null : v.trim();
    }

    private static long asLong(Object v) {
        return v instanceof Number n ? n.longValue() : 0L;
    }
}
