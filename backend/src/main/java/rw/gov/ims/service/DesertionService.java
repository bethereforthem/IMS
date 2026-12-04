package rw.gov.ims.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.Pagination;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.ServiceDesertion;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.dto.desertion.CreateDesertionRequest;
import rw.gov.ims.dto.desertion.DesertionResponse;
import rw.gov.ims.dto.desertion.ResolveDesertionRequest;
import rw.gov.ims.repository.ServiceDesertionRepository;
import rw.gov.ims.repository.SuspectRepository;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.DesertionAccess;
import rw.gov.ims.security.Rbac;

import java.time.LocalDate;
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
 * The desertion register (mandate 2a-2e).
 *
 * <p>An officer of RNP, RIB, RDF, NISS or RCS who has left service without authority.
 * They are trained, frequently armed, and know how the institutions that would look
 * for them operate — which is why the record is held nationally rather than inside
 * the service that lost them.
 *
 * <p>Three properties every read path here maintains:
 *
 * <ul>
 *   <li>Clearance and institution scope are applied <b>in SQL</b>, so a hidden record
 *       cannot be inferred from a total that disagrees with the rows returned.</li>
 *   <li>A denied by-id read is audited as {@code DESERTION_READ_DENIED} and returns
 *       the same shape whether the record is out of clearance or out of scope.</li>
 *   <li>Writing is own-institution only, with no cross-institution exception — see
 *       {@link DesertionAccess}.</li>
 * </ul>
 */
@Service
public class DesertionService {

    private static final Set<String> STATUSES =
            Set.of("DESERTED", "RETURNED", "APPREHENDED", "DECEASED", "CLEARED");

    /** The statuses that close a record. DESERTED is the only open one. */
    private static final Set<String> RESOLVED_STATUSES =
            Set.of("RETURNED", "APPREHENDED", "DECEASED", "CLEARED");

    private static final Set<String> SORTABLE =
            Set.of("declared_deserted_at", "created_at", "status");

    private static final List<String> VALID_CLEARANCES =
            List.of("CONFIDENTIAL", "SECRET", "TOP_SECRET");

    private final ServiceDesertionRepository desertions;
    private final SuspectRepository suspects;
    private final PersonResolutionService persons;
    private final AlertRaiser alertRaiser;
    private final AuditService audit;
    private final ObjectMapper objectMapper;

    public DesertionService(ServiceDesertionRepository desertions,
                            SuspectRepository suspects,
                            PersonResolutionService persons,
                            AlertRaiser alertRaiser,
                            AuditService audit,
                            ObjectMapper objectMapper) {
        this.desertions = desertions;
        this.suspects = suspects;
        this.persons = persons;
        this.alertRaiser = alertRaiser;
        this.audit = audit;
        this.objectMapper = objectMapper;
    }

    // ------------------------------------------------------------------
    // Read
    // ------------------------------------------------------------------

    @Transactional(readOnly = true)
    public DesertionResponse.Page list(AuthPayload user,
                                       String institution,
                                       String status,
                                       Boolean weaponOnly,
                                       String district,
                                       String q,
                                       String sort,
                                       String order,
                                       Pagination pagination) {

        // The scope the caller cannot widen. NISS and RNP see every institution's
        // desertions; everybody else sees their own, whatever `institution` they ask
        // for. Applied on top of the requested filter, never instead of it.
        String scope = DesertionAccess.CROSS_INSTITUTION.contains(user.institution())
                ? null
                : user.institution();

        String clearances = clearanceFilter(user);
        String safeQ = sanitise(q);
        String statuses = normaliseStatuses(status);
        String safeSort = SORTABLE.contains(sort) ? sort : "declared_deserted_at";
        boolean asc = "asc".equalsIgnoreCase(order);

        List<ServiceDesertion> rows = desertions.search(
                scope, blankToNull(institution), statuses, clearances,
                weaponOnly, blankToNull(district), safeQ,
                safeSort, asc, pagination.pageSize(), pagination.offset());

        long total = desertions.countMatching(
                scope, blankToNull(institution), statuses, clearances,
                weaponOnly, blankToNull(district), safeQ);

        return new DesertionResponse.Page(
                withSubjects(rows), total, pagination.page(), pagination.pageSize());
    }

    @Transactional(readOnly = true)
    public DesertionResponse get(AuthPayload user, UUID id, RequestContext ctx) {
        ServiceDesertion record = desertions.findById(id)
                .orElseThrow(() -> ApiException.notFound("Desertion record not found"));

        String denial = DesertionAccess.readDenial(user, record);
        if (denial != null) {
            audit.event("DESERTION_READ_DENIED", "DENY")
                    .actor(user).target("service_desertion", id)
                    .classification(record.getClearanceLevel())
                    .after(Map.of("reason", denial))
                    .context(ctx).save();
            throw ApiException.forbidden(denial);
        }

        return DesertionResponse.from(record, suspects.findById(record.getSuspectId()).orElse(null));
    }

    @Transactional(readOnly = true)
    public DesertionResponse.Stats stats(AuthPayload user) {
        String scope = DesertionAccess.CROSS_INSTITUTION.contains(user.institution())
                ? null
                : user.institution();
        Map<String, Object> row = desertions.stats(scope, clearanceFilter(user));
        return new DesertionResponse.Stats(
                asLong(row.get("open_count")),
                asLong(row.get("armed_count")),
                asLong(row.get("total_count")),
                asLong(row.get("longest_days")));
    }

    /** Desertion history for one person, for the 360° profile. */
    @Transactional(readOnly = true)
    public List<DesertionResponse> forSubject(AuthPayload user, UUID suspectId) {
        List<ServiceDesertion> rows =
                desertions.findForProfile(suspectId, clearanceFilter(user));
        // Institution scope applies here too: a record NISS can see on a shared person
        // must not appear on an RCS officer's copy of the same profile.
        List<ServiceDesertion> visible = rows.stream()
                .filter(d -> DesertionAccess.readDenial(user, d) == null)
                .toList();
        return withSubjects(visible);
    }

    // ------------------------------------------------------------------
    // Write
    // ------------------------------------------------------------------

    @Transactional
    public DesertionResponse create(AuthPayload user, CreateDesertionRequest request,
                                    RequestContext ctx) {

        // An institution may only declare its OWN people deserters. This is the whole
        // integrity of the register: a soldier goes on it on the word of the RDF, not
        // on the word of whoever happened to be logged in.
        DesertionAccess.assertMayWriteFor(user, request.institution());

        String clearance = request.clearanceLevel() == null
                ? "CONFIDENTIAL"
                : request.clearanceLevel().trim().toUpperCase(Locale.ROOT);
        if (!VALID_CLEARANCES.contains(clearance)) {
            throw ApiException.badRequest(
                    "clearance_level must be one of " + VALID_CLEARANCES
                            + " — a desertion is never UNCLASSIFIED");
        }
        // A record nobody can read is not a record. Refuse rather than silently
        // creating something the author themselves cannot open.
        if (Rbac.clearanceRank(clearance) > Rbac.clearanceRank(user.clearance())
                && !user.can("suspects:classify")) {
            throw ApiException.forbidden(
                    "You cannot classify a record above your own clearance");
        }

        // Resolve the person against the register first: a deserter already known to
        // the system — named in a case, reported by a village leader — attaches to
        // their existing file rather than opening a second one.
        Map<String, Object> identity = new LinkedHashMap<>();
        identity.put("full_name", request.fullName());
        identity.put("national_id_or_passport", request.nationalIdOrPassport());
        identity.put("date_of_birth",
                request.dateOfBirth() == null ? null : request.dateOfBirth().toString());
        identity.put("sex", request.sex());
        identity.put("nationality", request.nationality());

        PersonResolutionService.PersonIdentity person = persons.normalise(identity);
        PersonResolutionService.Resolution resolution = persons.resolve(
                user, person, request.institution(),
                "Recorded on the national desertion register by " + user.badgeNumber()
                        + " (" + user.fullName() + ") for " + request.institution()
                        + " on " + LocalDate.now() + ".",
                ctx);

        if (!resolution.resolved()) {
            throw ApiException.badRequest(
                    "Could not identify the person — a full name is required");
        }
        persons.writeProfile(resolution.suspectId(), request.personProfile());

        boolean armed = Boolean.TRUE.equals(request.weaponTaken());

        ServiceDesertion record = new ServiceDesertion();
        record.setSuspectId(resolution.suspectId());
        record.setInstitution(request.institution());
        record.setServiceNumber(blankToNull(request.serviceNumber()));
        record.setServiceRank(blankToNull(request.serviceRank()));
        record.setUnit(blankToNull(request.unit()));
        record.setDutyStation(blankToNull(request.dutyStation()));
        record.setProvince(blankToNull(request.province()));
        record.setDistrict(blankToNull(request.district()));
        record.setSector(blankToNull(request.sector()));
        record.setLastSeenOnDuty(request.lastSeenOnDuty());
        record.setDeclaredDesertedAt(
                request.declaredDesertedAt() == null ? LocalDate.now() : request.declaredDesertedAt());
        record.setWeaponTaken(armed);
        record.setWeaponDescription(blankToNull(request.weaponDescription()));
        record.setEquipmentTaken(objectMapper.valueToTree(
                request.equipmentTaken() == null ? List.of() : request.equipmentTaken()));
        record.setCircumstances(blankToNull(request.circumstances()));
        record.setStatus("DESERTED");
        record.setClearanceLevel(clearance);
        record.setRecordedBy(user.userId());
        record.setCreatedAt(OffsetDateTime.now());
        record.setUpdatedAt(OffsetDateTime.now());

        ServiceDesertion saved = desertions.save(record);

        Suspect subject = suspects.findById(resolution.suspectId()).orElse(null);

        // The institution's call, not an automatic consequence: an officer absent
        // without leave is not necessarily a wanted person, but one who left with a
        // weapon usually is.
        if (Boolean.TRUE.equals(request.markWanted()) && subject != null) {
            subject.setStatus("WANTED");
            subject.setUpdatedAt(OffsetDateTime.now());
            suspects.save(subject);
        }

        raiseAlert(user, saved, subject, armed);

        audit.event("DESERTION_RECORDED", "CREATE")
                .actor(user).target("service_desertion", saved.getId())
                .classification(clearance)
                .after(Map.of(
                        "institution", saved.getInstitution(),
                        "suspect_id", String.valueOf(saved.getSuspectId()),
                        "weapon_taken", String.valueOf(armed),
                        "marked_wanted", String.valueOf(Boolean.TRUE.equals(request.markWanted())),
                        "resolution", resolution.method().name()))
                .context(ctx).save();

        return DesertionResponse.from(saved, subject);
    }

    /**
     * Close a desertion.
     *
     * <p>Resolving lifts the WANTED flag by default. Leaving a returned officer wanted
     * would have them detained at the next checkpoint they passed — the register would
     * be actively causing the harm it exists to prevent.
     */
    @Transactional
    public DesertionResponse resolve(AuthPayload user, UUID id,
                                     ResolveDesertionRequest request, RequestContext ctx) {

        ServiceDesertion record = desertions.findById(id)
                .orElseThrow(() -> ApiException.notFound("Desertion record not found"));

        DesertionAccess.assertMayWriteFor(user, record.getInstitution());

        String status = request.status() == null
                ? "" : request.status().trim().toUpperCase(Locale.ROOT);
        if (!RESOLVED_STATUSES.contains(status)) {
            throw ApiException.badRequest("status must be one of " + RESOLVED_STATUSES);
        }
        if (!"DESERTED".equals(record.getStatus())) {
            throw ApiException.badRequest(
                    "This record is already resolved as " + record.getStatus());
        }

        String previous = record.getStatus();
        record.setStatus(status);
        record.setResolutionNotes(request.resolutionNotes().trim());
        record.setResolvedAt(OffsetDateTime.now());
        record.setResolvedBy(user.userId());
        record.setUpdatedAt(OffsetDateTime.now());
        ServiceDesertion saved = desertions.save(record);

        Suspect subject = suspects.findById(record.getSuspectId()).orElse(null);
        boolean clearWanted = request.clearWanted() == null || request.clearWanted();
        if (clearWanted && subject != null && "WANTED".equals(subject.getStatus())) {
            // DECEASED is a registry status in its own right; anything else returns the
            // person to ACTIVE rather than leaving them flagged.
            subject.setStatus("DECEASED".equals(status) ? "DECEASED" : "ACTIVE");
            subject.setUpdatedAt(OffsetDateTime.now());
            suspects.save(subject);
        }

        audit.event("DESERTION_RESOLVED", "UPDATE")
                .actor(user).target("service_desertion", id)
                .classification(record.getClearanceLevel())
                .before(Map.of("status", previous))
                .after(Map.of(
                        "status", status,
                        "resolution_notes", saved.getResolutionNotes(),
                        "wanted_flag_cleared", String.valueOf(clearWanted)))
                .context(ctx).save();

        return DesertionResponse.from(saved, subject);
    }

    /**
     * Amend a record's descriptive fields.
     *
     * <p>Status is deliberately NOT updatable here — closing a desertion goes through
     * {@link #resolve}, which forces a reason. A PATCH that could set status would be a
     * way to close a record silently.
     */
    @Transactional
    public DesertionResponse patch(AuthPayload user, UUID id, Map<String, Object> updates,
                                   RequestContext ctx) {

        ServiceDesertion record = desertions.findById(id)
                .orElseThrow(() -> ApiException.notFound("Desertion record not found"));
        DesertionAccess.assertMayWriteFor(user, record.getInstitution());

        if (updates.containsKey("status")) {
            throw ApiException.badRequest(
                    "Use POST /desertions/{id}/resolve to change status — it requires a reason");
        }
        if (updates.containsKey("institution")) {
            throw ApiException.badRequest("A record cannot be moved to another institution");
        }

        Map<String, Object> before = new LinkedHashMap<>();
        Map<String, Object> after = new LinkedHashMap<>();

        if (updates.containsKey("weapon_taken")) {
            before.put("weapon_taken", record.isWeaponTaken());
            record.setWeaponTaken(Boolean.TRUE.equals(updates.get("weapon_taken")));
            after.put("weapon_taken", record.isWeaponTaken());
        }
        applyText(updates, "service_number", record::getServiceNumber, record::setServiceNumber, before, after);
        applyText(updates, "service_rank", record::getServiceRank, record::setServiceRank, before, after);
        applyText(updates, "unit", record::getUnit, record::setUnit, before, after);
        applyText(updates, "duty_station", record::getDutyStation, record::setDutyStation, before, after);
        applyText(updates, "province", record::getProvince, record::setProvince, before, after);
        applyText(updates, "district", record::getDistrict, record::setDistrict, before, after);
        applyText(updates, "sector", record::getSector, record::setSector, before, after);
        applyText(updates, "weapon_description", record::getWeaponDescription, record::setWeaponDescription, before, after);
        applyText(updates, "circumstances", record::getCircumstances, record::setCircumstances, before, after);

        if (after.isEmpty()) {
            throw ApiException.badRequest("No updatable field supplied");
        }

        record.setUpdatedAt(OffsetDateTime.now());
        ServiceDesertion saved = desertions.save(record);

        audit.event("DESERTION_UPDATED", "UPDATE")
                .actor(user).target("service_desertion", id)
                .classification(record.getClearanceLevel())
                .before(before).after(after)
                .context(ctx).save();

        return DesertionResponse.from(saved, suspects.findById(record.getSuspectId()).orElse(null));
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    /**
     * Alert NISS and RNP — the two institutions with national reach — plus the losing
     * institution itself.
     *
     * <p>CRITICAL when a firearm is outstanding, HIGH otherwise. That distinction is
     * the point of recording the weapon separately: a commander triaging a feed needs
     * to see instantly which absconder is armed.
     */
    private void raiseAlert(AuthPayload user, ServiceDesertion record, Suspect subject, boolean armed) {
        List<String> targets = new ArrayList<>(List.of("NISS", "RNP"));
        if (!targets.contains(record.getInstitution())) {
            targets.add(record.getInstitution());
        }

        String name = subject == null ? "Unnamed" : subject.getFullName();
        String severity = armed ? "CRITICAL" : "HIGH";

        String message = record.getInstitution() + " reports "
                + (record.getServiceRank() == null ? "" : record.getServiceRank() + " ")
                + name
                + (record.getServiceNumber() == null ? "" : " (" + record.getServiceNumber() + ")")
                + " as deserted from service"
                + (record.getUnit() == null ? "" : ", " + record.getUnit())
                + ", declared " + record.getDeclaredDesertedAt() + "."
                + (armed
                    ? " ARMED — weapon outstanding"
                        + (record.getWeaponDescription() == null
                            ? "." : ": " + record.getWeaponDescription() + ".")
                    : "")
                + " Recorded by " + user.badgeNumber() + ".";

        // Deferred to after-commit: the deserter may have been created by
        // persons.resolve() moments ago in THIS transaction, and AlertRaiser's
        // REQUIRES_NEW transaction cannot see an uncommitted row — the alert insert
        // failed the suspect_id foreign key and took the whole desertion down with
        // it. See AfterCommit.
        final UUID subjectId = record.getSuspectId();
        final String title = (armed ? "ARMED DESERTION — " : "DESERTION — ")
                + record.getInstitution();
        AfterCommit.run("desertion alert", () -> alertRaiser.raiseTargeted(
                null, subjectId, severity, "OFFICER_REPORT",
                title, message, targets, true, name, OffsetDateTime.now()));
    }

    /** Subject names joined in one batched query rather than one per row. */
    private List<DesertionResponse> withSubjects(List<ServiceDesertion> rows) {
        if (rows.isEmpty()) {
            return List.of();
        }
        Map<UUID, Suspect> byId = suspects.findAllById(
                        rows.stream().map(ServiceDesertion::getSuspectId).distinct().toList())
                .stream().collect(Collectors.toMap(Suspect::getId, s -> s));
        return rows.stream()
                .map(d -> DesertionResponse.from(d, byId.get(d.getSuspectId())))
                .toList();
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
