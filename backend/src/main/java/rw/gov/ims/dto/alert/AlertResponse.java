package rw.gov.ims.dto.alert;

import com.fasterxml.jackson.annotation.JsonProperty;
import rw.gov.ims.domain.Alert;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * An alert as the consoles read it.
 *
 * <p>Two names are carried for the same column on purpose:
 *
 * <ul>
 *   <li>{@code is_read} — the entity field is {@code read}, which global SNAKE_CASE
 *       would emit as {@code read}. The clients bind {@code is_read}, so it is
 *       declared explicitly; without it every alert renders as unread forever.</li>
 *   <li>{@code event_id} — an alias for {@code intelligence_event_id} added by the
 *       previous implementation. {@code mapAlertUtils} on the client reads
 *       {@code event_id}, so both are emitted.</li>
 * </ul>
 */
public record AlertResponse(
        UUID id,
        @JsonProperty("intelligence_event_id") UUID intelligenceEventId,
        @JsonProperty("event_id") UUID eventId,
        @JsonProperty("suspect_id") UUID suspectId,
        String severity,
        @JsonProperty("source_tag") String sourceTag,
        String title,
        String message,
        @JsonProperty("target_institutions") String[] targetInstitutions,
        @JsonProperty("is_read") boolean read,
        @JsonProperty("read_by") UUID readBy,
        @JsonProperty("read_at") OffsetDateTime readAt,
        @JsonProperty("requires_action") boolean requiresAction,
        @JsonProperty("suspect_name") String suspectName,
        @JsonProperty("expires_at") OffsetDateTime expiresAt,
        @JsonProperty("created_at") OffsetDateTime createdAt) {

    public static AlertResponse from(Alert a) {
        return new AlertResponse(
                a.getId(),
                a.getIntelligenceEventId(),
                a.getIntelligenceEventId(),
                a.getSuspectId(),
                a.getSeverity(),
                a.getSourceTag(),
                a.getTitle(),
                a.getMessage(),
                a.getTargetInstitutions(),
                a.isRead(),
                a.getReadBy(),
                a.getReadAt(),
                a.isRequiresAction(),
                a.getSuspectName(),
                a.getExpiresAt(),
                a.getCreatedAt());
    }
}
