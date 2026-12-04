package rw.gov.ims.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.annotations.UuidGenerator;
import org.hibernate.type.SqlTypes;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * An operational alert.
 *
 * <p>{@code source_tag}, {@code title} and {@code message} are all NOT NULL. Inserts
 * that supplied {@code type}/{@code description} instead — columns that do not exist —
 * failed silently for a long time, which is why no intrusion alert was ever created
 * despite the detection logic running.
 *
 * <p>Acknowledgement is recorded through {@code read_by}/{@code read_at}; there is no
 * {@code updated_at} column on this table.
 */
@Entity
@Table(name = "alerts")
@Getter
@Setter
public class Alert {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "intelligence_event_id")
    private UUID intelligenceEventId;

    @Column(name = "suspect_id")
    private UUID suspectId;

    @Column(name = "severity", nullable = false)
    private String severity = "HIGH";

    @Column(name = "source_tag", nullable = false)
    private String sourceTag;

    @Column(name = "title", nullable = false)
    private String title;

    @Column(name = "message", nullable = false)
    private String message;

    /** Postgres array of institution_type. Null means every institution. */
    @JdbcTypeCode(SqlTypes.ARRAY)
    @Column(name = "target_institutions")
    private String[] targetInstitutions;

    @Column(name = "is_read", nullable = false)
    private boolean read = false;

    @Column(name = "read_by")
    private UUID readBy;

    @Column(name = "read_at")
    private OffsetDateTime readAt;

    @Column(name = "requires_action", nullable = false)
    private boolean requiresAction = false;

    @Column(name = "suspect_name")
    private String suspectName;

    @Column(name = "expires_at")
    private OffsetDateTime expiresAt;

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();
}
