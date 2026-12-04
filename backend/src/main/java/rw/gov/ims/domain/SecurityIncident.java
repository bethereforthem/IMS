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
 * An intrusion-detection finding raised against a sign-in.
 *
 * <p>{@code incident_type} and {@code severity} are both constrained by CHECK
 * constraints, so the accepted values are enumerated here rather than left to call
 * sites — a value outside the set fails the whole insert.
 */
@Entity
@Table(name = "security_incidents")
@Getter
@Setter
public class SecurityIncident {

    public static final String ACCESS_OUTSIDE_RWANDA = "ACCESS_OUTSIDE_RWANDA";
    public static final String VPN_DETECTED = "VPN_DETECTED";
    public static final String PROXY_DETECTED = "PROXY_DETECTED";
    public static final String MULTIPLE_FAILED_LOGINS = "MULTIPLE_FAILED_LOGINS";
    public static final String IMPOSSIBLE_TRAVEL = "IMPOSSIBLE_TRAVEL";
    public static final String UNUSUAL_HOUR_ACCESS = "UNUSUAL_HOUR_ACCESS";
    public static final String MASS_DATA_ACCESS = "MASS_DATA_ACCESS";
    public static final String PRIVILEGE_ESCALATION = "PRIVILEGE_ESCALATION";
    public static final String CREDENTIAL_STUFFING = "CREDENTIAL_STUFFING";
    public static final String SUSPICIOUS_LOCATION = "SUSPICIOUS_LOCATION";

    public static final String SEVERITY_MEDIUM = "MEDIUM";
    public static final String SEVERITY_HIGH = "HIGH";
    public static final String SEVERITY_CRITICAL = "CRITICAL";

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "incident_type", nullable = false)
    private String incidentType;

    @Column(name = "severity", nullable = false)
    private String severity = SEVERITY_HIGH;

    @Column(name = "user_id")
    private UUID userId;

    @Column(name = "session_id")
    private UUID sessionId;

    @Column(name = "badge_number")
    private String badgeNumber;

    @Column(name = "full_name")
    private String fullName;

    @Column(name = "institution")
    private String institution;

    @Column(name = "ip_address")
    private String ipAddress;

    @Column(name = "country_code")
    private String countryCode;

    @Column(name = "country_name")
    private String countryName;

    @Column(name = "city")
    private String city;

    @Column(name = "description", nullable = false)
    private String description;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "raw_data")
    private JsonNode rawData;

    @Column(name = "auto_blocked", nullable = false)
    private boolean autoBlocked = false;

    @Column(name = "resolved", nullable = false)
    private boolean resolved = false;

    @Column(name = "resolved_by")
    private UUID resolvedBy;

    @Column(name = "resolved_at")
    private OffsetDateTime resolvedAt;

    @Column(name = "resolution_notes")
    private String resolutionNotes;

    @Column(name = "alert_id")
    private UUID alertId;

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();
}
