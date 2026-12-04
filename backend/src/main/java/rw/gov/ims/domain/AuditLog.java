package rw.gov.ims.domain;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.Immutable;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * The immutable record of who did what to which record, from where.
 *
 * <p>The table is {@code audit_log}, singular — {@code audit_logs} does not exist.
 * {@code gps_lat}/{@code gps_lng} are populated from the {@code X-GPS-Lat}/
 * {@code X-GPS-Lng} request headers the clients attach.
 *
 * <p>{@link Immutable} is load-bearing, not documentation. An audit row is written once
 * and never amended — the database enforces that with a trigger that raises "Audit log
 * records are immutable". Without this annotation Hibernate keeps the row under dirty
 * checking after {@code REQUIRES_NEW} has already committed it, and a later flush in
 * the surrounding request emits an UPDATE against it. The trigger then rejects the
 * statement and takes the caller's whole transaction down with it — so the request
 * fails <em>because</em> it was audited successfully. Marking the entity immutable
 * stops Hibernate generating the UPDATE at all.
 */
@Entity
@Immutable
@Table(name = "audit_log")
@Getter
@Setter
public class AuditLog {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Column(name = "id", updatable = false, nullable = false)
    private Long id;

    @Column(name = "event_type", nullable = false)
    private String eventType;

    @Column(name = "actor_id")
    private UUID actorId;

    @Column(name = "actor_role")
    private String actorRole;

    @Column(name = "actor_institution")
    private String actorInstitution;

    @Column(name = "actor_name")
    private String actorName;

    @Column(name = "actor_badge")
    private String actorBadge;

    @Column(name = "target_type")
    private String targetType;

    @Column(name = "target_id")
    private UUID targetId;

    @Column(name = "action", nullable = false)
    private String action;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "before_state")
    private JsonNode beforeState;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "after_state")
    private JsonNode afterState;

    @Column(name = "justification")
    private String justification;

    @Column(name = "classification")
    private String classification;

    @Column(name = "session_id")
    private UUID sessionId;

    @Column(name = "ip_address")
    private String ipAddress;

    @Column(name = "device_id")
    private String deviceId;

    @Column(name = "device_info")
    private String deviceInfo;

    @Column(name = "gps_lat")
    private BigDecimal gpsLat;

    @Column(name = "gps_lng")
    private BigDecimal gpsLng;

    @Column(name = "event_timestamp", nullable = false)
    private OffsetDateTime eventTimestamp = OffsetDateTime.now();
}
