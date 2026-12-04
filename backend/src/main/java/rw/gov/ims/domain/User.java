package rw.gov.ims.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.UuidGenerator;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * An operator account.
 *
 * <p>Postgres enum columns ({@code institution_type}, {@code user_role},
 * {@code clearance_level}) are mapped as {@code String}. The datasource sets
 * {@code stringtype=unspecified} so the server infers the enum type from context —
 * without it every write to these columns fails with "column is of type user_role
 * but expression is of type character varying".
 */
@Entity
@Table(name = "users")
@Getter
@Setter
public class User {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "institution", nullable = false)
    private String institution;

    @Column(name = "role", nullable = false)
    private String role;

    @Column(name = "clearance_level", nullable = false)
    private String clearanceLevel;

    @Column(name = "badge_number", nullable = false, unique = true)
    private String badgeNumber;

    @Column(name = "full_name", nullable = false)
    private String fullName;

    @Column(name = "email", nullable = false, unique = true)
    private String email;

    @Column(name = "phone")
    private String phone;

    /** BCrypt digest. Never leaves the service layer — no DTO exposes it. */
    @Column(name = "password_hash", nullable = false)
    private String passwordHash;

    @Column(name = "active", nullable = false)
    private boolean active = true;

    @Column(name = "locked", nullable = false)
    private boolean locked = false;

    @Column(name = "mfa_failures", nullable = false)
    private int mfaFailures = 0;

    @Column(name = "last_login_at")
    private OffsetDateTime lastLoginAt;

    @Column(name = "last_login_ip")
    private String lastLoginIp;

    @Column(name = "last_login_country")
    private String lastLoginCountry;

    @Column(name = "password_changed_at", nullable = false)
    private OffsetDateTime passwordChangedAt = OffsetDateTime.now();

    /**
     * True while this account stands on a password its holder did not choose — the
     * standard temporary one, or one an administrator typed in at creation or reset.
     *
     * <p>Such a credential is <strong>single-use</strong>: it authenticates once and is
     * then refused, even though it still verifies against the digest. See
     * {@link #issuedPasswordUsedAt}. A self-service password change clears this flag,
     * and from then on the password behaves normally.
     *
     * <p>Defaults to false, which is the settled "the holder chose this" state. That is
     * also what every account predating the rule was left at, deliberately — see the
     * migration.
     */
    @Column(name = "password_issued", nullable = false)
    private boolean passwordIssued = false;

    /**
     * When the issued password was first used to sign in, or null if it has not been.
     *
     * <p>Only meaningful while {@link #passwordIssued} is true. Non-null with the flag
     * still set is the spent state that login refuses; the pair is always read together,
     * never one alone.
     */
    @Column(name = "issued_password_used_at")
    private OffsetDateTime issuedPasswordUsedAt;

    @Column(name = "has_accepted_policies", nullable = false)
    private boolean hasAcceptedPolicies = false;

    @Column(name = "totp_secret")
    private String totpSecret;

    @Column(name = "fingerprint_template")
    private String fingerprintTemplate;

    @Column(name = "fido2_credential_id")
    private String fido2CredentialId;

    /**
     * Who opened this account.
     *
     * <p>Added with delegated account administration: once institution leaders can
     * enrol their own members, "which commander enrolled this officer" is a question
     * asked of the account itself, usually while the audit log is being searched for
     * something else. Name and badge are denormalised beside the id so the answer
     * outlives the creator's own account.
     */
    @Column(name = "created_by")
    private UUID createdBy;

    @Column(name = "created_by_name")
    private String createdByName;

    @Column(name = "created_by_badge")
    private String createdByBadge;

    @Column(name = "created_at", nullable = false, updatable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();

    @Column(name = "updated_at", nullable = false)
    private OffsetDateTime updatedAt = OffsetDateTime.now();
}
