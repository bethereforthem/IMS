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

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * A report filed from the field.
 *
 * <p>The table still has a {@code tracking_session_id} column. It is deliberately NOT
 * mapped: P08 removed the officer-rescue subsystem that populated it, and mapping a
 * column nothing reads or writes would keep the dead relationship alive in the entity
 * graph. The column itself is left in place — see
 * {@code database/deprecate_agent_tracking.sql}, which marks it deprecated rather than
 * dropping it, because the rows it points at may have evidential value.
 *
 * <p>{@code assigned_to} and {@code media_urls} are Postgres TEXT[]; mapping them as
 * {@code String[]} with {@link SqlTypes#ARRAY} keeps them arrays on the wire rather
 * than the JSON string a naive mapping produces.
 *
 * <p>{@code priority} and {@code status} are CHECK constraints, not enums — an invalid
 * value fails the insert rather than being coerced.
 */
@Entity
@Table(name = "field_reports")
@Getter
@Setter
public class FieldReport {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "agent_id", nullable = false)
    private UUID agentId;

    @Column(name = "title", nullable = false)
    private String title;

    @Column(name = "category", nullable = false)
    private String category;

    @Column(name = "description", nullable = false)
    private String description;

    @Column(name = "priority", nullable = false)
    private String priority = "MEDIUM";

    @Column(name = "incident_date", nullable = false)
    private OffsetDateTime incidentDate = OffsetDateTime.now();

    @Column(name = "notes")
    private String notes;

    @Column(name = "location_lat")
    private BigDecimal locationLat;

    @Column(name = "location_lng")
    private BigDecimal locationLng;

    @Column(name = "location_description")
    private String locationDescription;

    @JdbcTypeCode(SqlTypes.ARRAY)
    @Column(name = "assigned_to")
    private String[] assignedTo;

    @Column(name = "status", nullable = false)
    private String status = "OPEN";

    @Column(name = "alert_id")
    private UUID alertId;

    @Column(name = "intelligence_event_id")
    private UUID intelligenceEventId;

    @JdbcTypeCode(SqlTypes.ARRAY)
    @Column(name = "media_urls")
    private String[] mediaUrls;

    /** Client-generated, for de-duplicating reports synced from an offline device. */
    @Column(name = "offline_id")
    private String offlineId;

    @Column(name = "synced_at")
    private OffsetDateTime syncedAt;

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();

    @Column(name = "updated_at", nullable = false)
    private OffsetDateTime updatedAt = OffsetDateTime.now();
}
