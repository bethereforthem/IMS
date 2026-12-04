package rw.gov.ims.domain;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * A proposed amendment to a suspect registry record, held until a supervisor rules on it.
 *
 * <p>The registry is the identity spine the rest of the system resolves against, so an
 * edit is not applied when the officer saves it. It is parked here with its reason, and
 * the record only changes if someone with authority over that institution approves it.
 *
 * <p>{@link #changes} is {@code { field: { from, to } }}. The {@code from} side is
 * captured when the request is raised rather than when it is decided, so a reviewer sees
 * what the officer believed they were changing even if the file moved in between.
 */
@Entity
@Table(name = "suspect_edit_requests")
@Getter
@Setter
public class SuspectEditRequest {

    public static final String PENDING = "PENDING";
    public static final String APPROVED = "APPROVED";
    public static final String REJECTED = "REJECTED";
    public static final String WITHDRAWN = "WITHDRAWN";

    @Id
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id = UUID.randomUUID();

    @Column(name = "suspect_id", nullable = false)
    private UUID suspectId;

    @Column(name = "requested_by", nullable = false)
    private UUID requestedBy;

    @Column(name = "requested_at", nullable = false)
    private OffsetDateTime requestedAt = OffsetDateTime.now();

    @Column(name = "reason", nullable = false)
    private String reason;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "changes", nullable = false)
    private JsonNode changes;

    @Column(name = "status", nullable = false)
    private String status = PENDING;

    @Column(name = "decided_by")
    private UUID decidedBy;

    @Column(name = "decided_at")
    private OffsetDateTime decidedAt;

    @Column(name = "decision_note")
    private String decisionNote;

    /**
     * Whether the approved values reached the suspect row.
     *
     * <p>Deliberately distinct from {@code status = APPROVED}: approval is the decision,
     * this is its effect. If the write fails after the decision commits, a half-done
     * amendment must not read as a completed one.
     */
    @Column(name = "applied", nullable = false)
    private boolean applied;

    @Column(name = "applied_at")
    private OffsetDateTime appliedAt;
}
