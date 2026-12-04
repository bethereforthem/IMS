package rw.gov.ims.domain;

import com.fasterxml.jackson.databind.JsonNode;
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
 * One firing of a SIEM detection rule.
 *
 * <p>Distinct from {@link SecurityIncident}: an incident is raised by the login path
 * against a specific sign-in, whereas these are produced by the rule engine sweeping the
 * estate. They share a severity vocabulary and both feed the NISS console, but neither
 * supersedes the other.
 *
 * <p>{@code severity} and {@code actorInstitution} map Postgres enum columns
 * ({@code alert_priority}, {@code institution_type}) and are held as {@code String} —
 * the JDBC URL sets {@code stringtype=unspecified} so the server infers the target type.
 * Binding them as a Java enum would send {@code varchar} and fail the cast.
 *
 * <p>The column is {@code rule_name}, not the {@code rule_id} in {@code schema.sql};
 * the live Supabase schema is the one in {@code supabase_migration.sql}.
 */
@Entity
@Table(name = "siem_events")
@Getter
@Setter
public class SiemEvent {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "rule_name", nullable = false)
    private String ruleName;

    @Column(name = "severity", nullable = false)
    private String severity = "MEDIUM";

    @Column(name = "actor_id")
    private UUID actorId;

    @Column(name = "actor_institution")
    private String actorInstitution;

    @Column(name = "description", nullable = false)
    private String description;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "raw_data")
    private JsonNode rawData;

    @Column(name = "auto_action")
    private String autoAction;

    @Column(name = "auto_actioned", nullable = false)
    private boolean autoActioned = false;

    @Column(name = "reviewed", nullable = false)
    private boolean reviewed = false;

    @Column(name = "reviewed_by")
    private UUID reviewedBy;

    @Column(name = "reviewed_at")
    private OffsetDateTime reviewedAt;

    @Column(name = "review_notes")
    private String reviewNotes;

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();
}
