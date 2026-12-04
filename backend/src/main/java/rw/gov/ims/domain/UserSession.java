package rw.gov.ims.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * A login session. The primary key is the {@code session_id} claim carried in every
 * access token, which is what makes per-session revocation possible.
 *
 * <p>The hash column is {@code refresh_token_hash}, not {@code token_hash} — a
 * long-standing source of silent insert failures against this table.
 */
@Entity
@Table(name = "user_sessions")
@Getter
@Setter
public class UserSession {

    @Id
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    /** SHA-256 hex digest of the refresh token. The token itself is never stored. */
    @Column(name = "refresh_token_hash", nullable = false)
    private String refreshTokenHash;

    @Column(name = "device_id")
    private String deviceId;

    @Column(name = "ip_address")
    private String ipAddress;

    @Column(name = "user_agent")
    private String userAgent;

    @Column(name = "expires_at", nullable = false)
    private OffsetDateTime expiresAt;

    @Column(name = "revoked", nullable = false)
    private boolean revoked = false;

    @Column(name = "revoked_at")
    private OffsetDateTime revokedAt;

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();

    // Enrichment used by the Live Activity console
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

    @Column(name = "current_page")
    private String currentPage;

    @Column(name = "last_active_at")
    private OffsetDateTime lastActiveAt;

    @Column(name = "full_name")
    private String fullName;

    @Column(name = "badge_number")
    private String badgeNumber;

    @Column(name = "institution")
    private String institution;

    @Column(name = "role")
    private String role;
}
