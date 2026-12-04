package rw.gov.ims.service;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.Pagination;
import rw.gov.ims.domain.SiemEvent;
import rw.gov.ims.repository.SiemEventRepository;
import rw.gov.ims.security.AuthPayload;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * The SIEM event register: what the rule engine detected, and the NISS triage of it.
 *
 * <p>Reading is gated on {@code siem:read} and writing on {@code siem:manage} at the
 * controller. Nothing here is institution-scoped — SIEM is a NISS-only surface by
 * permission, so a second filter would be redundant.
 */
@Service
public class SiemService {

    private static final String CRITICAL = "CRITICAL";

    private final SiemEventRepository events;
    private final AlertRaiser alerts;
    private final AuditService audit;

    public SiemService(SiemEventRepository events, AlertRaiser alerts, AuditService audit) {
        this.events = events;
        this.alerts = alerts;
        this.audit = audit;
    }

    public record EventView(UUID id,
                            String rule_name,
                            String severity,
                            UUID actor_id,
                            String actor_institution,
                            String description,
                            JsonNode raw_data,
                            String auto_action,
                            boolean auto_actioned,
                            boolean reviewed,
                            UUID reviewed_by,
                            OffsetDateTime reviewed_at,
                            String review_notes,
                            OffsetDateTime created_at) {
    }

    public record EventList(List<EventView> events, long total) {
    }

    /**
     * Newest first, optionally narrowed to a review state or a severity.
     *
     * <p>{@code total} is the count matching the filters, not the size of the returned
     * page — the console shows "showing N of M" and needs the unpaged figure.
     */
    @Transactional(readOnly = true)
    public EventList list(Boolean reviewed, String severity, Pagination pagination) {
        Page<SiemEvent> page = events.findAll(
                SiemEventRepository.matching(reviewed, severity),
                PageRequest.of(pagination.offset() / pagination.pageSize(),
                        pagination.pageSize(),
                        Sort.by(Sort.Direction.DESC, "createdAt")));

        return new EventList(page.getContent().stream().map(SiemService::toView).toList(),
                page.getTotalElements());
    }

    public record CreateRequest(String rule_name,
                                String severity,
                                String description,
                                String auto_action,
                                UUID actor_id,
                                String actor_institution,
                                JsonNode raw_data) {
    }

    /**
     * Record a rule firing.
     *
     * <p>The actor defaults to the caller. That is right for a manually filed event, and
     * the rule engine supplies the real subject explicitly when it files on someone
     * else's behalf.
     *
     * <p>A {@code CRITICAL} event also broadcasts an alert. The raise runs in its own
     * transaction inside {@link AlertRaiser} and swallows its own failures, so a
     * malfunctioning alert path cannot lose the SIEM record itself.
     */
    @Transactional
    public EventView create(AuthPayload user, CreateRequest req) {
        if (req == null || isBlank(req.rule_name()) || isBlank(req.severity())
                || isBlank(req.description())) {
            throw ApiException.badRequest("rule_name, severity, and description are required");
        }

        SiemEvent row = new SiemEvent();
        row.setRuleName(req.rule_name());
        row.setSeverity(req.severity());
        row.setActorId(req.actor_id() != null ? req.actor_id() : user.userId());
        row.setActorInstitution(req.actor_institution() != null
                ? req.actor_institution() : user.institution());
        row.setDescription(req.description());
        row.setRawData(req.raw_data());
        row.setAutoAction(req.auto_action());
        row.setAutoActioned(false);
        row.setReviewed(false);
        SiemEvent saved = events.save(row);

        if (CRITICAL.equalsIgnoreCase(req.severity())) {
            alerts.raiseBroadcast(null, null, CRITICAL, "SYSTEM_ALERT",
                    "SIEM: " + req.rule_name(), req.description(),
                    true, null, OffsetDateTime.now());
        }

        audit.event("SIEM_EVENT_CREATED", "CREATE")
                .actor(user)
                .target("siem_event", saved.getId())
                .after(Map.of("rule_name", saved.getRuleName(), "severity", saved.getSeverity()))
                .currentContext()
                .save();

        return toView(saved);
    }

    public record Reviewed(String message) {
    }

    /**
     * Mark an event triaged.
     *
     * <p>Unlike the Next.js route, a missing id is a 404 rather than a silent success:
     * the old {@code update ... eq('id', id)} matched zero rows and still reported
     * "reviewed", so a mistyped id looked like a completed triage.
     */
    @Transactional
    public Reviewed review(AuthPayload user, UUID id, String notes) {
        SiemEvent event = events.findById(id)
                .orElseThrow(() -> ApiException.notFound("SIEM event not found"));

        event.setReviewed(true);
        event.setReviewedBy(user.userId());
        event.setReviewedAt(OffsetDateTime.now());
        event.setReviewNotes(notes);
        events.save(event);

        audit.event("SIEM_EVENT_REVIEWED", "UPDATE")
                .actor(user)
                .target("siem_event", id)
                .after(Map.of("reviewed", true,
                        "reviewed_by", user.userId(),
                        "review_notes", notes == null ? "" : notes))
                .currentContext()
                .save();

        return new Reviewed("SIEM event reviewed");
    }

    private static EventView toView(SiemEvent e) {
        return new EventView(e.getId(), e.getRuleName(), e.getSeverity(), e.getActorId(),
                e.getActorInstitution(), e.getDescription(), e.getRawData(), e.getAutoAction(),
                e.isAutoActioned(), e.isReviewed(), e.getReviewedBy(), e.getReviewedAt(),
                e.getReviewNotes(), e.getCreatedAt());
    }

    private static boolean isBlank(String s) {
        return s == null || s.isBlank();
    }
}
