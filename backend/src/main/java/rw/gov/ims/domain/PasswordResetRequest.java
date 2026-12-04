package rw.gov.ims.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * An unauthenticated "I have forgotten my password" request, awaiting an administrator.
 *
 * <p><strong>This object grants nothing.</strong> It is a message from a stranger. Every
 * field on it except {@link #matchedUserId} was typed by somebody the system cannot
 * identify, and treating any of them as fact is the one mistake this whole mechanism
 * exists to prevent. A self-service reset would be the conventional design and is refused
 * here deliberately: the platform holds classified material, and an e-mailed reset link
 * makes a compromised mailbox equivalent to a compromised account with no human in the
 * loop.
 *
 * <p>What the administrator gets is a queue entry with a phone number on it. They verify
 * the person out of band and then reset the credential through the ordinary audited
 * administrative path, which is a different endpoint entirely. {@link #status} of
 * {@code HANDLED} therefore means "I dealt with this person", never "the password was
 * reset" — the two are recorded separately on purpose.
 *
 * @see rw.gov.ims.service.auth.PasswordResetRequestService
 */
@Entity
@Table(name = "password_reset_requests")
@Getter
@Setter
public class PasswordResetRequest {

    public static final String PENDING = "PENDING";
    public static final String HANDLED = "HANDLED";
    public static final String DISMISSED = "DISMISSED";

    @Id
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id = UUID.randomUUID();

    // ── Self-reported, unverified ────────────────────────────────────────────

    @Column(name = "full_name", nullable = false)
    private String fullName;

    @Column(name = "institution", nullable = false)
    private String institution;

    @Column(name = "badge_number", nullable = false)
    private String badgeNumber;

    @Column(name = "email", nullable = false)
    private String email;

    @Column(name = "phone", nullable = false)
    private String phone;

    // ── Observed by the server ───────────────────────────────────────────────

    @Column(name = "ip_address")
    private String ipAddress;

    @Column(name = "user_agent")
    private String userAgent;

    /**
     * The account this badge really belongs to, or null if there is no such badge.
     *
     * <p>Resolved once, at submission. <strong>Never leaves the server towards the
     * requester.</strong> The submission response is byte-identical whether this is set
     * or null, because a form that answered "no such badge" would be a badge-number
     * oracle available to anyone with a browser — and unlike the login screen's, it
     * would need no password guess to operate.
     */
    @Column(name = "matched_user_id")
    private UUID matchedUserId;

    @Column(name = "requested_at", nullable = false)
    private OffsetDateTime requestedAt = OffsetDateTime.now();

    // ── The administrator's disposition ──────────────────────────────────────

    @Column(name = "status", nullable = false)
    private String status = PENDING;

    @Column(name = "reviewed_by")
    private UUID reviewedBy;

    @Column(name = "reviewed_at")
    private OffsetDateTime reviewedAt;

    @Column(name = "review_note")
    private String reviewNote;
}
