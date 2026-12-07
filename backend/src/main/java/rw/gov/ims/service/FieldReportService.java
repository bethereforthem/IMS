package rw.gov.ims.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.Pagination;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.FieldReport;
import rw.gov.ims.domain.IntelligenceEvent;
import rw.gov.ims.domain.User;
import rw.gov.ims.repository.AlertRepository;
import rw.gov.ims.repository.FieldReportRepository;
import rw.gov.ims.repository.IntelligenceEventRepository;
import rw.gov.ims.repository.UserRepository;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.storage.LocalMediaStore;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Incident reports filed from the field.
 *
 * <p>Submitting one is a three-part write: an intelligence event so the position appears
 * on the existing maps, an alert so a commander is told, and the report itself.
 *
 * <p>It used to be four. P08 removed the live tracking session that followed the officer
 * who filed it — that watched the officer, not the incident, and the incident is what
 * the mandate is about. The report, its position and its alert are untouched.
 */
@Service
public class FieldReportService {

    private static final Set<String> VALID_INSTITUTIONS =
            Set.of("NISS", "RDF", "RNP", "RIB", "RCS");

    private static final Set<String> VALID_STATUSES =
            Set.of("OPEN", "ASSIGNED", "INVESTIGATING", "CLOSED", "PAUSED");

    private static final Set<String> UPDATABLE = Set.of(
            "title", "category", "description", "priority", "status", "notes",
            "location_lat", "location_lng", "location_description", "assigned_to", "media_urls");

    private static final int MAX_PAGE = 100;

    private final FieldReportRepository reports;
    private final IntelligenceEventRepository events;
    private final AlertRepository alerts;
    private final UserRepository users;
    private final AlertRaiser alertRaiser;
    private final AuditService audit;
    private final ObjectMapper objectMapper;

    private final LocalMediaStore media;

    public FieldReportService(FieldReportRepository reports,
                              IntelligenceEventRepository events,
                              AlertRepository alerts,
                              UserRepository users,
                              AlertRaiser alertRaiser,
                              AuditService audit,
                              ObjectMapper objectMapper,
                              LocalMediaStore media) {
        this.media = media;
        this.reports = reports;
        this.events = events;
        this.alerts = alerts;
        this.users = users;
        this.alertRaiser = alertRaiser;
        this.audit = audit;
        this.objectMapper = objectMapper;
    }

    public record ReportPage(List<Map<String, Object>> reports, long total) {
    }

    // ------------------------------------------------------------------
    // Read
    // ------------------------------------------------------------------

    /**
     * <p>NISS sees every institution's reports; everyone else sees only those filed by
     * their own institution's agents. The scope is on the <em>agent's</em> institution,
     * not the report, because the report carries none of its own.
     */
    @Transactional(readOnly = true)
    public ReportPage list(AuthPayload user, String status, String priority, Pagination pagination) {
        String scope = "NISS".equals(user.institution()) ? null : user.institution();
        int limit = Math.min(MAX_PAGE, Math.max(1, pagination.pageSize()));

        Page<FieldReport> page = reports.search(scope, blankToNull(status), blankToNull(priority),
                PageRequest.of(pagination.offset() / limit, limit));

        Map<UUID, User> agents = loadAgents(page.getContent());

        List<Map<String, Object>> rows = page.getContent().stream()
                .map(r -> present(r, agents.get(r.getAgentId())))
                .toList();

        return new ReportPage(rows, page.getTotalElements());
    }

    @Transactional(readOnly = true)
    public Map<String, Object> get(AuthPayload user, UUID id) {
        FieldReport report = reports.findById(id)
                .orElseThrow(() -> ApiException.notFound("Not found"));

        User agent = report.getAgentId() == null
                ? null : users.findById(report.getAgentId()).orElse(null);

        boolean own = report.getAgentId() != null && report.getAgentId().equals(user.userId());
        boolean sameInstitution = agent != null && user.institution().equals(agent.getInstitution());
        if (!"NISS".equals(user.institution()) && !sameInstitution && !own) {
            throw ApiException.forbidden("Forbidden");
        }

        return present(report, agent);
    }

    // ------------------------------------------------------------------
    // Write
    // ------------------------------------------------------------------

    /**
     * File a report.
     *
     * <p>{@code offline_id} makes this idempotent for agents syncing from a device that
     * was out of coverage: a repeat submission returns the original ids rather than
     * creating a second incident.
     */
    @Transactional
    public Map<String, Object> create(AuthPayload user, Map<String, Object> body, RequestContext ctx) {
        String title = trimToNull(asString(body.get("title")));
        String category = trimToNull(asString(body.get("category")));
        String description = trimToNull(asString(body.get("description")));

        if (title == null) {
            throw ApiException.badRequest("title is required");
        }
        if (category == null) {
            throw ApiException.badRequest("category is required");
        }
        if (description == null) {
            throw ApiException.badRequest("description is required");
        }

        String offlineId = trimToNull(asString(body.get("offline_id")));
        if (offlineId != null) {
            List<FieldReport> existing = reports.findByOfflineId(offlineId);
            if (!existing.isEmpty()) {
                FieldReport already = existing.get(0);
                Map<String, Object> out = new LinkedHashMap<>();
                out.put("id", already.getId());
                out.put("alert_id", already.getAlertId());
                out.put("already_synced", true);
                return out;
            }
        }

        String priority = orDefault(asString(body.get("priority")), "MEDIUM");
        BigDecimal lat = asDecimal(body.get("location_lat"));
        BigDecimal lng = asDecimal(body.get("location_lng"));
        OffsetDateTime incidentDate = parseTimestamp(asString(body.get("incident_date")));
        String notes = trimToNull(asString(body.get("notes")));

        // 1. The event, so the position lands on the existing location maps.
        IntelligenceEvent event = new IntelligenceEvent();
        event.setSourceTag("OFFICER_REPORT");
        event.setOfficerId(user.userId());
        event.setInstitution(user.institution());
        event.setLocationLat(lat);
        event.setLocationLng(lng);
        event.setLocationDescription(trimToNull(asString(body.get("location_description"))));
        event.setCriminalRecordFound(false);
        event.setAlertGenerated(false);
        event.setNotes(writeJson(Map.of(
                "title", title, "category", category, "priority", priority,
                "description", description, "notes", notes == null ? "" : notes)));
        event.setEventTimestamp(incidentDate != null ? incidentDate : OffsetDateTime.now());
        event.setCreatedAt(OffsetDateTime.now());
        IntelligenceEvent savedEvent = events.save(event);

        // 2. The alert. Targeted at NISS plus the reporter's own institution, so it is
        //    a native insert — target_institutions is institution_type[].
        String coordNote = (lat != null && lng != null)
                ? " GPS: " + lat.setScale(5, RoundingMode.HALF_UP).toPlainString() + ", "
                    + lng.setScale(5, RoundingMode.HALF_UP).toPlainString() + "."
                : "";
        List<String> targets = new ArrayList<>();
        targets.add("NISS");
        if (!"NISS".equals(user.institution())) {
            targets.add(user.institution());
        }

        UUID alertId = UUID.randomUUID();
        alerts.insertTargeted(
                alertId, savedEvent.getId(), null,
                priority, "OFFICER_REPORT",
                "[FIELD REPORT] " + title,
                category + " — reported by " + user.fullName() + " (" + user.institution()
                        + " · " + user.badgeNumber() + ")." + coordNote + " Priority: " + priority
                        + ". " + description.substring(0, Math.min(300, description.length())),
                "{" + String.join(",", targets) + "}",
                false, true, null, OffsetDateTime.now());

        savedEvent.setAlertGenerated(true);
        events.save(savedEvent);

        // 3. The report itself.
        FieldReport report = new FieldReport();
        report.setAgentId(user.userId());
        report.setTitle(title);
        report.setCategory(category);
        report.setDescription(description);
        report.setPriority(priority);
        report.setIncidentDate(incidentDate != null ? incidentDate : OffsetDateTime.now());
        report.setNotes(notes);
        report.setLocationLat(lat);
        report.setLocationLng(lng);
        report.setLocationDescription(trimToNull(asString(body.get("location_description"))));
        report.setAlertId(alertId);
        report.setIntelligenceEventId(savedEvent.getId());
        report.setMediaUrls(asStringArray(body.get("media_urls")));
        report.setOfflineId(offlineId);
        report.setSyncedAt(OffsetDateTime.now());
        report.setCreatedAt(OffsetDateTime.now());
        report.setUpdatedAt(OffsetDateTime.now());
        FieldReport savedReport = reports.save(report);

        // A fourth write used to happen here: a live tracking session following the
        // officer who filed the report. Removed in P08 — it watched the officer, not
        // the incident. The event, the alert and the report above are unchanged.

        audit.event("FIELD_REPORT_SUBMITTED", "CREATE")
                .actor(user).target("field_report", savedReport.getId())
                .after(Map.of("priority", priority, "category", category,
                        "location_lat", String.valueOf(lat), "location_lng", String.valueOf(lng)))
                .context(ctx).save();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", savedReport.getId());
        out.put("alert_id", alertId);
        out.put("intelligence_event_id", savedEvent.getId());
        return out;
    }

    @Transactional
    public Map<String, Object> update(AuthPayload user, UUID id, Map<String, Object> body,
                                      RequestContext ctx) {
        FieldReport report = reports.findById(id)
                .orElseThrow(() -> ApiException.notFound("Not found"));

        assertMayWrite(user, report);

        if (UPDATABLE.stream().noneMatch(body::containsKey)) {
            throw ApiException.badRequest("No updatable fields in request");
        }

        Map<String, Object> before = toMap(report, null);

        if (body.containsKey("title")) {
            report.setTitle(asString(body.get("title")));
        }
        if (body.containsKey("category")) {
            report.setCategory(asString(body.get("category")));
        }
        if (body.containsKey("description")) {
            report.setDescription(asString(body.get("description")));
        }
        if (body.containsKey("priority")) {
            report.setPriority(asString(body.get("priority")));
        }
        if (body.containsKey("status")) {
            String next = asString(body.get("status"));
            if (next != null && !VALID_STATUSES.contains(next)) {
                throw ApiException.badRequest("status must be one of "
                        + String.join(", ", new java.util.TreeSet<>(VALID_STATUSES)));
            }
            report.setStatus(next);
        }
        if (body.containsKey("notes")) {
            report.setNotes(asString(body.get("notes")));
        }
        if (body.containsKey("location_lat")) {
            report.setLocationLat(asDecimal(body.get("location_lat")));
        }
        if (body.containsKey("location_lng")) {
            report.setLocationLng(asDecimal(body.get("location_lng")));
        }
        if (body.containsKey("location_description")) {
            report.setLocationDescription(asString(body.get("location_description")));
        }
        if (body.containsKey("assigned_to")) {
            report.setAssignedTo(asStringArray(body.get("assigned_to")));
        }
        if (body.containsKey("media_urls")) {
            report.setMediaUrls(asStringArray(body.get("media_urls")));
        }

        report.setUpdatedAt(OffsetDateTime.now());
        FieldReport saved = reports.save(report);

        audit.event("FIELD_REPORT_UPDATED", "UPDATE")
                .actor(user).target("field_report", id)
                .before(before).after(toMap(saved, null))
                .context(ctx).save();

        return present(saved, null);
    }

    /** Soft close. The report is retained. */
    @Transactional
    public Map<String, Object> close(AuthPayload user, UUID id, RequestContext ctx) {
        FieldReport report = reports.findById(id)
                .orElseThrow(() -> ApiException.notFound("Not found"));

        assertMayWrite(user, report);

        Map<String, Object> before = toMap(report, null);
        report.setStatus("CLOSED");
        report.setUpdatedAt(OffsetDateTime.now());
        FieldReport saved = reports.save(report);

        audit.event("FIELD_REPORT_DELETED", "DELETE")
                .actor(user).target("field_report", id)
                .before(before).after(toMap(saved, null))
                .context(ctx).save();

        return Map.of("deleted", true, "id", id);
    }

    /**
     * Assign a report to institutions.
     *
     * <p>Closing it also closes any live tracking session, so the agent leaves the
     * commander map. Re-opening a closed report starts a <em>fresh</em> session, so the
     * mobile client picks the assignment back up — without that, a reopened
     * investigation left the agent invisible.
     */
    @Transactional
    public Map<String, Object> assign(AuthPayload user, UUID id, Map<String, Object> body,
                                      RequestContext ctx) {
        List<String> assignedTo = asStringList(body.get("assigned_to"));
        if (assignedTo == null || assignedTo.isEmpty()) {
            throw ApiException.badRequest(
                    "assigned_to must be a non-empty array of institution codes");
        }

        List<String> invalid = assignedTo.stream()
                .filter(i -> !VALID_INSTITUTIONS.contains(i)).toList();
        if (!invalid.isEmpty()) {
            throw ApiException.badRequest("Invalid institutions: " + String.join(", ", invalid));
        }

        FieldReport report = reports.findById(id)
                .orElseThrow(() -> ApiException.notFound("Report not found"));

        String requested = asString(body.get("status"));
        String nextStatus = (requested != null && VALID_STATUSES.contains(requested))
                ? requested : "ASSIGNED";

        boolean wasClosed = "CLOSED".equals(report.getStatus());
        boolean reopening = wasClosed && !"CLOSED".equals(nextStatus);

        report.setAssignedTo(assignedTo.toArray(new String[0]));
        report.setStatus(nextStatus);
        report.setUpdatedAt(OffsetDateTime.now());
        FieldReport saved = reports.save(report);

        // Closing used to close the agent's live tracking session, and reopening used
        // to start a fresh one. Both went with the subsystem in P08. `reopening` is
        // still computed and still audited: whether a closed investigation was
        // restarted is a fact about the case, not about the tracking that hung off it.

        audit.event("FIELD_REPORT_ASSIGNED", "UPDATE")
                .actor(user).target("field_report", id)
                .after(Map.of("assigned_to", assignedTo, "status", nextStatus,
                        "reopened", reopening))
                .context(ctx).save();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", saved.getId());
        out.put("status", saved.getStatus());
        out.put("assigned_to", saved.getAssignedTo());
        return out;
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    /** An agent may amend their own report; otherwise only NISS may. */
    private static void assertMayWrite(AuthPayload user, FieldReport report) {
        boolean own = report.getAgentId() != null && report.getAgentId().equals(user.userId());
        if (!own && !"NISS".equals(user.institution())) {
            throw ApiException.forbidden("Forbidden");
        }
    }

    private Map<UUID, User> loadAgents(List<FieldReport> rows) {
        List<UUID> ids = rows.stream().map(FieldReport::getAgentId)
                .filter(java.util.Objects::nonNull).distinct().toList();
        if (ids.isEmpty()) {
            return Map.of();
        }
        return users.findAllById(ids).stream()
                .collect(Collectors.toMap(User::getId, Function.identity(), (a, b) -> a));
    }

    /**
     * What a caller receives: attachments, stored as media:// references to files on
     * this server, become short-lived signed links. The audit log keeps the references
     * ({@link #toMap}), which do not expire.
     */
    private Map<String, Object> present(FieldReport r, User agent) {
        Map<String, Object> m = toMap(r, agent);
        if (r.getMediaUrls() != null) {
            m.put("media_urls", java.util.Arrays.stream(r.getMediaUrls()).map(media::signedLink).toList());
        }
        return m;
    }

    private static Map<String, Object> toMap(FieldReport r, User agent) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", r.getId());
        m.put("agent_id", r.getAgentId());
        m.put("title", r.getTitle());
        m.put("category", r.getCategory());
        m.put("description", r.getDescription());
        m.put("priority", r.getPriority());
        m.put("incident_date", r.getIncidentDate());
        m.put("notes", r.getNotes());
        m.put("location_lat", r.getLocationLat());
        m.put("location_lng", r.getLocationLng());
        m.put("location_description", r.getLocationDescription());
        m.put("assigned_to", r.getAssignedTo());
        m.put("status", r.getStatus());
        m.put("alert_id", r.getAlertId());
        m.put("intelligence_event_id", r.getIntelligenceEventId());
        m.put("media_urls", r.getMediaUrls());
        m.put("offline_id", r.getOfflineId());
        m.put("synced_at", r.getSyncedAt());
        m.put("created_at", r.getCreatedAt());
        m.put("updated_at", r.getUpdatedAt());

        m.put("agent_name", agent == null ? null : agent.getFullName());
        m.put("agent_badge", agent == null ? null : agent.getBadgeNumber());
        m.put("agent_institution", agent == null ? null : agent.getInstitution());
        if (agent != null) {
            Map<String, Object> nested = new LinkedHashMap<>();
            nested.put("full_name", agent.getFullName());
            nested.put("badge_number", agent.getBadgeNumber());
            nested.put("institution", agent.getInstitution());
            nested.put("role", agent.getRole());
            m.put("users", nested);
        }
        // `agent_tracking_sessions` and `tracking_session_id` used to be emitted here.
        // Both are gone with P08. The mobile client and the commander console read the
        // report, its position and its alert — none of which changed.
        return m;
    }

    private String writeJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (Exception e) {
            return "{}";
        }
    }

    @SuppressWarnings("unchecked")
    private static List<String> asStringList(Object v) {
        if (v instanceof List<?> l) {
            return l.stream().map(String::valueOf).toList();
        }
        return null;
    }

    private static String[] asStringArray(Object v) {
        List<String> list = asStringList(v);
        return list == null ? new String[0] : list.toArray(new String[0]);
    }

    private static OffsetDateTime parseTimestamp(String raw) {
        if (raw == null || raw.isBlank() || "null".equals(raw)) {
            return null;
        }
        try {
            return OffsetDateTime.parse(raw.trim());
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

    private static String trimToNull(String v) {
        if (v == null) {
            return null;
        }
        String t = v.trim();
        return t.isEmpty() || "null".equals(t) ? null : t;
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
