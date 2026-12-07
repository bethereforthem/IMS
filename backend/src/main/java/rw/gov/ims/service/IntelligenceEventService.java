package rw.gov.ims.service;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.Pagination;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.Alert;
import rw.gov.ims.domain.IntelligenceEvent;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.domain.User;
import rw.gov.ims.repository.AlertRepository;
import rw.gov.ims.repository.IntelligenceEventRepository;
import rw.gov.ims.repository.SuspectRepository;
import rw.gov.ims.repository.UserRepository;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.Rbac;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * The intelligence event feed — sightings, scans and officer reports.
 */
@Service
public class IntelligenceEventService {

    private static final Set<String> SORTABLE = Set.of("event_timestamp", "created_at", "confidence");

    /** A criminal-record match from one of these raises a CRITICAL broadcast. */
    private static final Set<String> AUTO_ALERT_TAGS = Set.of("NID_SCAN", "FACE_SCAN");

    private static final Set<String> UPDATABLE = Set.of(
            "notes", "confidence", "alert_generated", "source_tag",
            "location_description", "location_lat", "location_lng");

    private static final int MAX_PAGE = 100;

    private final IntelligenceEventRepository events;
    private final SuspectRepository suspects;
    private final UserRepository users;
    private final AlertRaiser alertRaiser;
    private final AuditService audit;

    public IntelligenceEventService(IntelligenceEventRepository events,
                                    SuspectRepository suspects,
                                    UserRepository users,
                                    AlertRaiser alertRaiser,
                                    AuditService audit) {
        this.events = events;
        this.suspects = suspects;
        this.users = users;
        this.alertRaiser = alertRaiser;
        this.audit = audit;
    }

    public record EventPage(List<Map<String, Object>> events,
                            long total,
                            int page,
                            @com.fasterxml.jackson.annotation.JsonProperty("page_size") int pageSize) {
    }

    // ------------------------------------------------------------------
    // Read
    // ------------------------------------------------------------------

    @Transactional(readOnly = true)
    public EventPage list(AuthPayload user, String sourceTag, Boolean criminalRecordFound,
                          Boolean alertGenerated, Boolean hasLocation, OffsetDateTime since,
                          UUID officerId, UUID suspectId, String institution, String q,
                          String sort, String order, Pagination pagination) {

        String safeQ = blankToNull(q);
        if (safeQ != null) {
            safeQ = safeQ.replaceAll("[,()*%]", " ").trim();
            safeQ = safeQ.isEmpty() ? null : safeQ;
        }

        int pageSize = Math.min(MAX_PAGE, Math.max(1, pagination.pageSize()));

        Page<IntelligenceEvent> page = events.search(
                Rbac.allowedClearances(user.clearance()),
                blankToNull(sourceTag), criminalRecordFound, alertGenerated, hasLocation,
                since, officerId, suspectId, blankToNull(institution), safeQ,
                SORTABLE.contains(sort) ? sort : "event_timestamp",
                "asc".equals(order),
                PageRequest.of(pagination.offset() / pageSize, pageSize));

        Map<UUID, Suspect> subjects = loadSubjects(page.getContent());

        List<Map<String, Object>> rows = page.getContent().stream()
                .map(e -> toMap(e, subjects.get(e.getSuspectId()), null))
                .toList();

        return new EventPage(rows, page.getTotalElements(), pagination.page(), pageSize);
    }

    @Transactional(readOnly = true)
    public Map<String, Object> get(AuthPayload user, UUID id, RequestContext ctx) {
        IntelligenceEvent event = events.findById(id)
                .orElseThrow(() -> ApiException.notFound("Intelligence event not found"));

        audit.event("INTEL_EVENT_READ", "READ")
                .actor(user).target("intelligence_event", id)
                .classification(event.getClassification())
                .context(ctx).save();

        Suspect subject = event.getSuspectId() == null
                ? null : suspects.findById(event.getSuspectId()).orElse(null);
        User officer = event.getOfficerId() == null
                ? null : users.findById(event.getOfficerId()).orElse(null);

        return toMap(event, subject, officer);
    }

    // ------------------------------------------------------------------
    // Write
    // ------------------------------------------------------------------

    /**
     * Record an event.
     *
     * <p>A criminal-record match arriving from a NID or face scan raises a CRITICAL
     * broadcast alert and marks the event as having generated one. The alert insert is
     * best-effort — losing the notification must not lose the event.
     */
    private static final Set<String> NOT_CREATABLE = Set.of("CCTV_NODE", "GPS_TRACKER");

    @Transactional
    public Map<String, Object> create(AuthPayload user, Map<String, Object> body, RequestContext ctx) {
        String sourceTag = asString(body.get("source_tag"));
        if (isBlank(sourceTag)) {
            throw ApiException.badRequest("source_tag is required");
        }
        // Camera nodes are out of scope (proposal §1.3: GPS tracking is the only IoT
        // function); CCTV_NODE stays in the enum only for events recorded before.
        // GPS_TRACKER data arrives through the authenticated tracker broker, never here.
        if (NOT_CREATABLE.contains(sourceTag)) {
            throw ApiException.badRequest("Events with source " + sourceTag + " cannot be filed through this endpoint.");
        }

        IntelligenceEvent event = new IntelligenceEvent();
        event.setSourceTag(sourceTag);
        event.setSuspectId(asUuid(body.get("suspect_id")));
        // Attribution comes from the token, never the body.
        event.setOfficerId(user.userId());
        event.setInstitution(user.institution());
        event.setLocationLat(asDecimal(body.get("location_lat")));
        event.setLocationLng(asDecimal(body.get("location_lng")));
        event.setLocationDescription(asString(body.get("location_description")));
        event.setCriminalRecordFound(asBoolean(body.get("criminal_record_found")));
        event.setAlertGenerated(false);
        event.setConfidence(asDecimal(body.get("confidence")));
        event.setNotes(asString(body.get("notes")));
        event.setSourceDeviceId(asString(body.get("source_device_id")));
        event.setEventTimestamp(OffsetDateTime.now());
        event.setCreatedAt(OffsetDateTime.now());

        IntelligenceEvent saved = events.save(event);

        if (saved.isCriminalRecordFound() && AUTO_ALERT_TAGS.contains(sourceTag)) {
            // Raised in its own transaction: a failed insert would otherwise poison
            // this one and take the event down with it.
            UUID alertId = alertRaiser.raiseBroadcast(saved.getId(), saved.getSuspectId(),
                    "CRITICAL", sourceTag, "Criminal Record Match — " + sourceTag,
                    "A criminal record match was detected via " + sourceTag
                            + ". Immediate action required.", true, null, OffsetDateTime.now());
            if (alertId != null) {
                saved.setAlertGenerated(true);
                saved = events.save(saved);
            }
        }

        audit.event("INTELLIGENCE_EVENT_CREATED", "CREATE")
                .actor(user).target("intelligence_event", saved.getId())
                .classification(saved.getClassification())
                .after(toMap(saved, null, null)).context(ctx).save();

        return toMap(saved, null, null);
    }

    @Transactional
    public Map<String, Object> update(AuthPayload user, UUID id, Map<String, Object> body,
                                      RequestContext ctx) {
        IntelligenceEvent event = events.findById(id)
                .orElseThrow(() -> ApiException.notFound("Intelligence event not found"));

        if (UPDATABLE.stream().noneMatch(body::containsKey)) {
            throw ApiException.badRequest("No valid fields to update");
        }

        Map<String, Object> before = toMap(event, null, null);

        if (body.containsKey("notes")) {
            event.setNotes(asString(body.get("notes")));
        }
        if (body.containsKey("confidence")) {
            event.setConfidence(asDecimal(body.get("confidence")));
        }
        if (body.containsKey("alert_generated")) {
            event.setAlertGenerated(asBoolean(body.get("alert_generated")));
        }
        if (body.containsKey("source_tag")) {
            event.setSourceTag(asString(body.get("source_tag")));
        }
        if (body.containsKey("location_description")) {
            event.setLocationDescription(asString(body.get("location_description")));
        }
        if (body.containsKey("location_lat")) {
            event.setLocationLat(asDecimal(body.get("location_lat")));
        }
        if (body.containsKey("location_lng")) {
            event.setLocationLng(asDecimal(body.get("location_lng")));
        }

        IntelligenceEvent saved = events.save(event);

        audit.event("INTEL_EVENT_UPDATED", "UPDATE")
                .actor(user).target("intelligence_event", id)
                .classification(saved.getClassification())
                .before(before).after(toMap(saved, null, null))
                .context(ctx).save();

        return toMap(saved, null, null);
    }

    /** A hard delete, deliberately gated behind {@code admin:write}. */
    @Transactional
    public Map<String, Object> delete(AuthPayload user, UUID id, RequestContext ctx) {
        IntelligenceEvent event = events.findById(id)
                .orElseThrow(() -> ApiException.notFound("Intelligence event not found"));

        Map<String, Object> before = toMap(event, null, null);
        events.delete(event);

        audit.event("INTEL_EVENT_DELETED", "DELETE")
                .actor(user).target("intelligence_event", id)
                .classification(event.getClassification())
                .before(before).context(ctx).save();

        return Map.of("deleted", true, "id", id);
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    private Map<UUID, Suspect> loadSubjects(List<IntelligenceEvent> rows) {
        List<UUID> ids = rows.stream().map(IntelligenceEvent::getSuspectId)
                .filter(java.util.Objects::nonNull).distinct().toList();
        if (ids.isEmpty()) {
            return Map.of();
        }
        return suspects.findAllById(ids).stream()
                .collect(Collectors.toMap(Suspect::getId, Function.identity(), (a, b) -> a));
    }

    /**
     * The response shape.
     *
     * <p>Three aliases are emitted alongside the columns because the clients bind them:
     * {@code reporting_officer_id} for {@code officer_id}, {@code confidence_score} for
     * {@code confidence}, and {@code created_at} carrying the event time rather than the
     * row's insert time.
     */
    private static Map<String, Object> toMap(IntelligenceEvent e, Suspect subject, User officer) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", e.getId());
        m.put("source_tag", e.getSourceTag());
        m.put("source_device_id", e.getSourceDeviceId());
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
        m.put("confidence_score", e.getConfidence());
        m.put("camera_node_id", e.getCameraNodeId());
        m.put("notes", e.getNotes());
        m.put("event_timestamp", e.getEventTimestamp());
        m.put("created_at", e.getEventTimestamp() != null ? e.getEventTimestamp() : e.getCreatedAt());

        m.put("suspect_name", subject == null ? null : subject.getFullName());
        m.put("suspect_status", subject == null ? null : subject.getStatus());
        m.put("suspect_threat_level", subject == null ? null : subject.getThreatLevel());
        m.put("suspect_ims_reference", subject == null ? null : subject.getImsReference());

        if (subject != null) {
            m.put("suspects", Map.of(
                    "full_name", nullToEmpty(subject.getFullName()),
                    "ims_reference", nullToEmpty(subject.getImsReference()),
                    "status", nullToEmpty(subject.getStatus()),
                    "threat_level", subject.getThreatLevel() == null ? 0 : subject.getThreatLevel()));
        }
        if (officer != null) {
            m.put("users", Map.of(
                    "full_name", nullToEmpty(officer.getFullName()),
                    "badge_number", nullToEmpty(officer.getBadgeNumber())));
        }
        return m;
    }

    private static String nullToEmpty(String s) {
        return s == null ? "" : s;
    }

    private static String asString(Object v) {
        return v == null ? null : String.valueOf(v);
    }

    private static UUID asUuid(Object v) {
        String s = asString(v);
        if (s == null || s.isBlank() || "null".equals(s)) {
            return null;
        }
        try {
            return UUID.fromString(s.trim());
        } catch (IllegalArgumentException e) {
            throw ApiException.badRequest("Malformed identifier: " + s);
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
            throw ApiException.badRequest("Malformed number: " + s);
        }
    }

    private static boolean asBoolean(Object v) {
        if (v instanceof Boolean b) {
            return b;
        }
        return v != null && Boolean.parseBoolean(String.valueOf(v));
    }

    private static boolean isBlank(String v) {
        return v == null || v.isBlank();
    }

    private static String blankToNull(String v) {
        return isBlank(v) ? null : v;
    }
}
