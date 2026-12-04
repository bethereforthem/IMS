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
 * The system administrator's grant letting one institution's leaders open accounts
 * for their own members.
 *
 * <p>The institution is the primary key: this is a property of a service, not of a
 * person. A commander is a post, and when the post changes hands the delegation has
 * to follow it — a per-person grant would either lapse silently or, worse, persist
 * for someone who has moved on.
 *
 * <p>{@code maxClearance} is the institution's ceiling. It is never the only one:
 * {@code Rbac.canGrantClearance} caps every grant at the granting leader's own
 * clearance as well, and the lower of the two wins. An administrator who sets an
 * institution to TOP_SECRET has not thereby promoted its commander.
 *
 * <p>Rows exist for all five delegatable services, disabled, from the migration
 * onward. "No row" would be indistinguishable from "table never migrated".
 */
@Entity
@Table(name = "institution_account_delegations")
@Getter
@Setter
public class InstitutionAccountDelegation {

    @Id
    @Column(name = "institution", nullable = false, updatable = false)
    private String institution;

    /** Checked on every call, not at sign-in, so switching it off takes effect at once. */
    @Column(name = "enabled", nullable = false)
    private boolean enabled = false;

    @Column(name = "max_clearance", nullable = false)
    private String maxClearance = "UNCLASSIFIED";

    @Column(name = "granted_by")
    private UUID grantedBy;

    /**
     * Kept alongside the id rather than joined: the audit answer to "who opened this
     * door" has to survive the granting administrator's account being deleted.
     */
    @Column(name = "granted_by_name")
    private String grantedByName;

    @Column(name = "granted_by_badge")
    private String grantedByBadge;

    @Column(name = "granted_at")
    private OffsetDateTime grantedAt;

    /** The administrator's own words on why this service was trusted with it. */
    @Column(name = "note")
    private String note;

    @Column(name = "updated_at", nullable = false)
    private OffsetDateTime updatedAt = OffsetDateTime.now();
}
