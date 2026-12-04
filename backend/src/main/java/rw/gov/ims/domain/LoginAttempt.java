package rw.gov.ims.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.UuidGenerator;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * Every sign-in attempt, successful or not.
 *
 * <p>This table is the evidence base for the intrusion checks: credential stuffing
 * counts failures per IP, impossible travel compares the country of the last success,
 * and repeated-failure detection counts failures per badge.
 */
@Entity
@Table(name = "login_attempts")
@Getter
@Setter
public class LoginAttempt {

    /** Reasons the column's CHECK constraint accepts. Anything else is rejected outright. */
    public static final String UNKNOWN_BADGE = "UNKNOWN_BADGE";
    public static final String INVALID_PASSWORD = "INVALID_PASSWORD";
    public static final String ACCOUNT_LOCKED = "ACCOUNT_LOCKED";
    public static final String ACCOUNT_INACTIVE = "ACCOUNT_INACTIVE";
    public static final String SERVER_ERROR = "SERVER_ERROR";

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "user_id")
    private UUID userId;

    @Column(name = "badge_number", nullable = false)
    private String badgeNumber;

    @Column(name = "success", nullable = false)
    private boolean success;

    @Column(name = "failure_reason")
    private String failureReason;

    @Column(name = "ip_address")
    private String ipAddress;

    @Column(name = "user_agent")
    private String userAgent;

    @Column(name = "device_type")
    private String deviceType;

    @Column(name = "browser")
    private String browser;

    @Column(name = "os")
    private String os;

    @Column(name = "country_code")
    private String countryCode;

    @Column(name = "country_name")
    private String countryName;

    @Column(name = "city")
    private String city;

    @Column(name = "latitude")
    private BigDecimal latitude;

    @Column(name = "longitude")
    private BigDecimal longitude;

    @Column(name = "is_vpn", nullable = false)
    private boolean vpn = false;

    @Column(name = "is_proxy", nullable = false)
    private boolean proxy = false;

    @Column(name = "isp")
    private String isp;

    @Column(name = "full_name")
    private String fullName;

    @Column(name = "institution")
    private String institution;

    @Column(name = "role")
    private String role;

    @Column(name = "attempted_at", nullable = false)
    private OffsetDateTime attemptedAt = OffsetDateTime.now();
}
