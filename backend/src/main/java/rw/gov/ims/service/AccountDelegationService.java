package rw.gov.ims.service;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.InstitutionAccountDelegation;
import rw.gov.ims.domain.User;
import rw.gov.ims.repository.InstitutionAccountDelegationRepository;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.Rbac;

import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Who may administer which accounts, and up to what clearance.
 *
 * <p>Two kinds of account administrator exist:
 *
 * <ul>
 *   <li>The <strong>system administrator</strong> ({@code admin:users}) — the whole
 *       estate, every institution.</li>
 *   <li>A <strong>delegated institution leader</strong>
 *       ({@code admin:users:own_institution}) — their own service only, and only while
 *       the system administrator has switched delegation on for it.</li>
 * </ul>
 *
 * <p><strong>Both are capped by their own clearance.</strong> That rule has no
 * exception and is the reason this class exists as one place rather than as a check
 * repeated at five call sites. Creating an account is choosing its password; an
 * administrator who could mint an account above their own clearance could read
 * material they are not cleared for by signing in as it a moment later. The ladder
 * must not be climbable by whoever happens to be standing next to it.
 *
 * <p>A delegate is capped twice — by their own clearance and by the institution
 * ceiling the system administrator set — and the lower of the two wins. Raising an
 * institution's ceiling therefore does not promote its commander.
 */
@Service
public class AccountDelegationService {

    private final InstitutionAccountDelegationRepository delegations;
    private final AuditService audit;

    public AccountDelegationService(InstitutionAccountDelegationRepository delegations,
                                    AuditService audit) {
        this.delegations = delegations;
        this.audit = audit;
    }

    // ------------------------------------------------------------------
    // Scope
    // ------------------------------------------------------------------

    /**
     * What an administrator may do, resolved once per request.
     *
     * @param estateWide      true for {@code admin:users}: every institution.
     * @param institution     the only institution a delegate may touch; null when estate-wide.
     * @param grantCeiling    highest clearance this actor may hand out, as a rank.
     * @param actorClearance  the actor's own clearance rank — the limit on which existing
     *                        accounts they may act on at all.
     */
    public record AdminScope(boolean estateWide, String institution,
                             int grantCeiling, int actorClearance) {

        /** The ceiling as a label, for error messages and for the UI's menu. */
        public String grantCeilingLabel() {
            return Rbac.CLEARANCE_ORDER.get(Math.min(grantCeiling, Rbac.CLEARANCE_ORDER.size() - 1));
        }

        public List<String> grantableClearances() {
            return Rbac.CLEARANCE_ORDER.stream()
                    .filter(level -> Rbac.clearanceRank(level) <= grantCeiling)
                    .toList();
        }
    }

    /**
     * Resolve the caller's administrative reach, or refuse.
     *
     * <p>A delegate whose institution has delegation switched off is refused here rather
     * than at each operation, so turning the switch off stops them mid-session instead of
     * whenever their token expires.
     */
    @Transactional(readOnly = true)
    public AdminScope scopeFor(AuthPayload actor) {
        int own = Rbac.clearanceRank(actor.clearance());

        if (actor.can("admin:users")) {
            return new AdminScope(true, null, own, own);
        }

        if (!actor.can("admin:users:own_institution")) {
            throw ApiException.forbidden(
                    "Insufficient permissions — requires admin:users or admin:users:own_institution");
        }

        String institution = actor.institution();
        InstitutionAccountDelegation grant = delegations.findById(institution).orElse(null);

        if (grant == null || !grant.isEnabled()) {
            throw ApiException.forbidden("Account administration has not been delegated to "
                    + institution + ". A system administrator must enable it first.");
        }

        // The lower of the two ceilings. Raising the institution's cap does not raise the
        // leader's own clearance, and a leader promoted above the cap is still held to it.
        int ceiling = Math.min(own, Rbac.clearanceRank(grant.getMaxClearance()));
        return new AdminScope(false, institution, ceiling, own);
    }

    /**
     * The caller's own reach, as the account screens need to draw it.
     *
     * <p>Returns the roles and clearances this administrator may actually hand out, so
     * a form never offers a choice the server will refuse. Every account endpoint
     * re-derives the same scope, so this is a convenience for the UI and not a guard.
     */
    @Transactional(readOnly = true)
    public Map<String, Object> describeScope(AuthPayload actor) {
        AdminScope scope = scopeFor(actor);

        // Roles the caller may assign. Estate-wide administrators get the whole matrix;
        // a delegate gets their own institution's roles minus the estate-reaching ones.
        List<String> roles = Rbac.PERMISSIONS.keySet().stream()
                .filter(role -> scope.estateWide()
                        || (!Rbac.DELEGATION_FORBIDDEN_ROLES.contains(role)
                            && scope.institution().equals(Rbac.institutionForRole(role))))
                .sorted()
                .toList();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("estate_wide", scope.estateWide());
        out.put("institution", scope.institution());
        out.put("actor_clearance", actor.clearance());
        out.put("max_grantable_clearance", scope.grantCeilingLabel());
        out.put("grantable_clearances", scope.grantableClearances());
        out.put("assignable_roles", roles);
        return out;
    }

    // ------------------------------------------------------------------
    // Guards
    // ------------------------------------------------------------------

    /** Refuse a clearance above what this actor may hand out. */
    public void assertMayGrantClearance(AdminScope scope, String clearance) {
        if (Rbac.clearanceRank(clearance) <= scope.grantCeiling()) {
            return;
        }
        String limit = scope.grantCeilingLabel();
        throw ApiException.forbidden(scope.estateWide()
                ? "You may not grant " + clearance + " — your own clearance is " + limit
                  + ". Nobody grants access above their own level."
                : "You may not grant " + clearance + " — the highest you may assign is "
                  + limit + ", the lower of your own clearance and the ceiling set for "
                  + scope.institution() + ".");
    }

    /**
     * Refuse an operation on an account outside the actor's reach.
     *
     * <p>Clearance is checked against the actor's <em>own</em> level rather than the grant
     * ceiling: the institution cap limits what a leader may hand out, not which of their
     * own members they may manage. Acting on an account cleared above you is refused
     * because resetting its password is taking it over.
     */
    public void assertMayActOn(AdminScope scope, User target) {
        if (!scope.estateWide() && !scope.institution().equals(target.getInstitution())) {
            throw ApiException.forbidden("This account belongs to " + target.getInstitution()
                    + ". Your account administration is limited to " + scope.institution() + ".");
        }
        if (Rbac.clearanceRank(target.getClearanceLevel()) > scope.actorClearance()) {
            throw ApiException.forbidden("This account is cleared to "
                    + target.getClearanceLevel() + ", above your own level. "
                    + "You may not administer an account cleared above you.");
        }
    }

    /**
     * Refuse a role a delegate may not assign.
     *
     * <p>Delegation hands out the ability to enrol members of one service. It must not
     * become a route into the administration console, so the roles that carry
     * estate-wide reach are closed to delegates, and the role must belong to the
     * delegate's own institution — the role prefix is what decides that, so a role from
     * another service would refile the account out of the delegate's reach on creation.
     */
    public void assertMayAssignRole(AdminScope scope, String role) {
        if (scope.estateWide()) {
            return;
        }
        if (Rbac.DELEGATION_FORBIDDEN_ROLES.contains(role)) {
            throw ApiException.forbidden("Role " + role + " cannot be assigned by a delegated "
                    + "institution administrator — it carries access beyond "
                    + scope.institution() + ".");
        }
        String roleInstitution = Rbac.institutionForRole(role);
        if (!scope.institution().equals(roleInstitution)) {
            throw ApiException.forbidden("Role " + role + " belongs to " + roleInstitution
                    + ". You may only enrol members of " + scope.institution() + ".");
        }
    }

    // ------------------------------------------------------------------
    // The grants themselves — system administrator only
    // ------------------------------------------------------------------

    /** Every delegatable institution and the state of its grant. */
    @Transactional(readOnly = true)
    public Map<String, Object> list() {
        List<Map<String, Object>> rows = delegations.findAllByOrderByInstitutionAsc().stream()
                .map(AccountDelegationService::summary)
                .toList();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("delegations", rows);
        out.put("clearance_levels", Rbac.CLEARANCE_ORDER);
        // The roles that would receive the grant, so the panel can name them rather than
        // asking the administrator to know the matrix by heart.
        out.put("leader_roles", Rbac.PERMISSIONS.entrySet().stream()
                .filter(e -> e.getValue().contains("admin:users:own_institution"))
                .map(Map.Entry::getKey)
                .sorted()
                .toList());
        return out;
    }

    /**
     * Switch an institution's delegation on or off, and set its ceiling.
     *
     * <p>The administrator's own clearance caps what they may set here, for the same
     * reason it caps everything else: an administrator cleared to SECRET who could set
     * RNP's ceiling to TOP_SECRET would have manufactured a TOP_SECRET account through
     * the commander rather than directly.
     */
    @Transactional
    public Map<String, Object> update(AuthPayload actor, String institution,
                                      Map<String, Object> body, RequestContext ctx) {
        if (!Rbac.DELEGATABLE_INSTITUTIONS.contains(institution)) {
            throw ApiException.badRequest("Account administration cannot be delegated to "
                    + institution + ". Delegatable institutions: "
                    + String.join(", ", Rbac.DELEGATABLE_INSTITUTIONS));
        }

        InstitutionAccountDelegation grant = delegations.findById(institution)
                .orElseThrow(() -> ApiException.notFound(
                        "No delegation row for " + institution
                        + " — institution_delegation_migration.sql has not been applied."));

        Object enabledRaw = body.get("enabled");
        String maxClearance = body.get("max_clearance") == null
                ? null : String.valueOf(body.get("max_clearance")).trim();
        String note = body.get("note") == null ? null : String.valueOf(body.get("note")).trim();

        if (enabledRaw == null && maxClearance == null && note == null) {
            throw ApiException.badRequest("Nothing to change — send enabled, max_clearance or note");
        }

        if (maxClearance != null) {
            if (!Rbac.CLEARANCE_RANK.containsKey(maxClearance)) {
                throw ApiException.badRequest("Unknown clearance level \"" + maxClearance
                        + "\". Valid levels: " + String.join(", ", Rbac.CLEARANCE_ORDER));
            }
            if (!Rbac.canGrantClearance(actor.clearance(), maxClearance)) {
                throw ApiException.forbidden("You may not set a ceiling of " + maxClearance
                        + " — your own clearance is " + actor.clearance()
                        + ". Nobody delegates access above their own level.");
            }
        }

        boolean wasEnabled = grant.isEnabled();
        String wasClearance = grant.getMaxClearance();

        if (enabledRaw != null) {
            grant.setEnabled(Boolean.parseBoolean(String.valueOf(enabledRaw)));
        }
        if (maxClearance != null) {
            grant.setMaxClearance(maxClearance);
        }
        if (note != null) {
            grant.setNote(note.isEmpty() ? null : note);
        }

        // Stamp the grantor whenever the door is opened or widened, so the record names
        // whoever is answerable for the current state rather than whoever first touched it.
        boolean widened = (!wasEnabled && grant.isEnabled())
                || (maxClearance != null && Rbac.clearanceRank(maxClearance) > Rbac.clearanceRank(wasClearance));
        if (widened) {
            grant.setGrantedBy(actor.userId());
            grant.setGrantedByName(actor.fullName());
            grant.setGrantedByBadge(actor.badgeNumber());
            grant.setGrantedAt(OffsetDateTime.now());
        }
        grant.setUpdatedAt(OffsetDateTime.now());
        delegations.save(grant);

        Map<String, Object> before = new LinkedHashMap<>();
        before.put("enabled", wasEnabled);
        before.put("max_clearance", wasClearance);
        Map<String, Object> after = new LinkedHashMap<>();
        after.put("enabled", grant.isEnabled());
        after.put("max_clearance", grant.getMaxClearance());
        after.put("institution", institution);

        // targetRef, not target: the institution is a name, and target_id is a UUID
        // column. It is carried in after_state, which is why "institution" is a key there.
        audit.event("ADMIN_ACTION",
                        grant.isEnabled() ? "admin_delegation_grant" : "admin_delegation_revoke")
                .actor(actor).targetRef("institution_delegation", institution)
                .before(before).after(after).context(ctx).save();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("updated", true);
        out.put("delegation", summary(grant));
        return out;
    }

    private static Map<String, Object> summary(InstitutionAccountDelegation g) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("institution", g.getInstitution());
        m.put("enabled", g.isEnabled());
        m.put("max_clearance", g.getMaxClearance());
        m.put("granted_by_name", g.getGrantedByName());
        m.put("granted_by_badge", g.getGrantedByBadge());
        m.put("granted_at", g.getGrantedAt());
        m.put("note", g.getNote());
        m.put("updated_at", g.getUpdatedAt());
        return m;
    }
}
