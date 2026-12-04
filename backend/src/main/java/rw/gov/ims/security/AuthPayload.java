package rw.gov.ims.security;

import java.util.UUID;

/**
 * The authenticated caller, decoded from the access token.
 *
 * <p>Field names mirror the JWT claims minted by the legacy Next.js login route so
 * tokens issued before the migration keep verifying and keep carrying the same
 * meaning. {@code clearance} accepts either the {@code clearance} or the
 * {@code clearance_level} claim, both of which the old route wrote.
 */
public record AuthPayload(
        UUID userId,
        String badgeNumber,
        String fullName,
        String institution,
        String role,
        String clearance,
        UUID sessionId,
        Long exp,
        Boolean hasAcceptedPolicies) {

    public boolean can(String permission) {
        return Rbac.hasPermission(role, permission);
    }

    public int clearanceRank() {
        return Rbac.clearanceRank(clearance);
    }

    public boolean isLockdownExempt() {
        return Rbac.LOCKDOWN_EXEMPT_ROLES.contains(role);
    }
}
