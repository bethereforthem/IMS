package rw.gov.ims.service;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.config.ImsProperties;
import rw.gov.ims.domain.LoginAttempt;
import rw.gov.ims.domain.PageVisit;
import rw.gov.ims.domain.SecurityIncident;
import rw.gov.ims.domain.SystemControl;
import rw.gov.ims.domain.User;
import rw.gov.ims.domain.UserSession;
import rw.gov.ims.repository.LoginAttemptRepository;
import rw.gov.ims.repository.PageVisitRepository;
import rw.gov.ims.repository.SecurityIncidentRepository;
import rw.gov.ims.repository.SystemControlRepository;
import rw.gov.ims.repository.UserRepository;
import rw.gov.ims.repository.UserSessionRepository;
import rw.gov.ims.security.AccessEnforcementService;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.Rbac;
import rw.gov.ims.service.mail.EmailTemplates;
import rw.gov.ims.service.mail.MailService;

import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;

/**
 * The administration portal: accounts, live sessions, system controls, security
 * incidents and the estate's health.
 *
 * <p>A recurring rule runs through all of it — any change that reduces what an account
 * may do revokes that account's live sessions immediately. Disabling a user, locking
 * them, resetting their credentials, changing their role or locking the estate all take
 * effect on tokens already in circulation rather than at next sign-in.
 */
@Service
public class AdminService {

    /** Roles that survive an estate-wide lockdown, so it can always be lifted. */
    private static final List<String> PROTECTED_ROLES =
            List.of("NISS_DIRECTOR", "NISS_OFFICER", "SIEM_ANALYST");

    private static final Set<String> CONTROL_ACTIONS = Set.of(
            "lock_system", "unlock_system", "lock_institution", "unlock_institution",
            "disable_service", "enable_service");

    private static final int MIN_PASSWORD_LENGTH = 8;
    private static final int CHART_ROW_LIMIT = 20_000;

    /**
     * What a new account is opened with when the administrator does not choose a
     * password.
     *
     * <p>It is not a secret and is not meant to be one — it is printed in the welcome
     * letter, it is the same for every account, and anyone who has ever read this file
     * knows it. What makes it safe is that it is <em>temporary</em>: the letter tells
     * the recipient to replace it, and the account is not privately theirs until they
     * do. It is written this way, rather than as a random string, because the
     * administrator must be able to read it out over a phone when the mail does not
     * arrive — and because a random password that only ever existed inside an
     * undelivered e-mail locks the operator out of an account that was just created for
     * them.
     */
    public static final String DEFAULT_INITIAL_PASSWORD = "Password@123";

    private final UserRepository users;
    private final UserSessionRepository sessions;
    private final LoginAttemptRepository loginAttempts;
    private final SecurityIncidentRepository incidents;
    private final SystemControlRepository controls;
    private final PageVisitRepository pageVisits;
    private final AccessEnforcementService accessEnforcement;
    /** Who may administer which accounts, and up to what clearance. */
    private final AccountDelegationService delegation;
    private final AuditService audit;
    /** Delivers the welcome letter and the reset notice. Never throws — see MailService. */
    private final MailService mail;
    private final BCryptPasswordEncoder encoder;
    /** For the two "most recent row" lookups on the health screen — see lastLogin(). */
    private final JdbcTemplate jdbc;

    public AdminService(UserRepository users, UserSessionRepository sessions,
                        LoginAttemptRepository loginAttempts,
                        SecurityIncidentRepository incidents,
                        SystemControlRepository controls,
                        PageVisitRepository pageVisits,
                        AccessEnforcementService accessEnforcement,
                        AccountDelegationService delegation,
                        AuditService audit,
                        MailService mail,
                        JdbcTemplate jdbc,
                        ImsProperties properties) {
        this.users = users;
        this.sessions = sessions;
        this.loginAttempts = loginAttempts;
        this.incidents = incidents;
        this.controls = controls;
        this.pageVisits = pageVisits;
        this.accessEnforcement = accessEnforcement;
        this.delegation = delegation;
        this.audit = audit;
        this.mail = mail;
        this.jdbc = jdbc;
        // 12 rounds — the cost factor every existing hash was generated at. A different
        // factor would still verify old hashes but would make new ones inconsistent.
        this.encoder = new BCryptPasswordEncoder(properties.getSecurity().getBcryptRounds());
    }

    // ------------------------------------------------------------------
    // Accounts
    // ------------------------------------------------------------------

    public record UserList(List<Map<String, Object>> users) {
    }

    /**
     * The accounts this administrator may see.
     *
     * <p>A system administrator sees the estate; a delegated institution leader sees
     * their own service. Clearance narrows what may be <em>done</em>, not what is
     * listed: each row carries a {@code manageable} flag, and an account cleared above
     * the viewer comes back visible but closed to every mutating operation. Hiding it
     * instead would leave an administrator unable to notice an account that should not
     * exist, which is a worse failure than showing them a name they cannot edit.
     */
    @Transactional(readOnly = true)
    public UserList listUsers(AuthPayload actor) {
        AccountDelegationService.AdminScope scope = delegation.scopeFor(actor);

        List<Map<String, Object>> rows = users.findAll().stream()
                .filter(u -> scope.estateWide() || scope.institution().equals(u.getInstitution()))
                .sorted((a, b) -> b.getCreatedAt().compareTo(a.getCreatedAt()))
                .map(u -> userSummary(u, scope))
                .toList();
        return new UserList(rows);
    }

    /**
     * Open a new operator account.
     *
     * <p>The administrator supplies who the person is, which service they belong to,
     * what they may do (role) and what they may see (clearance). Four rules are enforced
     * here rather than left to the caller:
     *
     * <ol>
     *   <li><strong>The role must belong to the institution.</strong> An
     *       {@code RNP_COMMANDER} filed under NISS is not a typo the system should
     *       accept — the role prefix decides the institution, and a mismatch is
     *       rejected rather than silently corrected, because silently moving someone
     *       between services is worse than refusing to.</li>
     *   <li><strong>Badge and email are unique.</strong> Checked before the insert so
     *       the administrator gets "badge already issued" rather than a constraint
     *       violation from Postgres.</li>
     *   <li><strong>The clearance must be a real level.</strong> Unknown text would
     *       otherwise reach a Postgres enum column and fail far from its cause.</li>
     *   <li><strong>No account is created already trusted.</strong> Policies are
     *       unaccepted, so the new operator is sent through the policy gate on first
     *       sign-in, exactly as an existing user would be after a policy change.</li>
     *   <li><strong>Nobody creates an account above their own clearance.</strong>
     *       Enforced for every caller including the system administrator. Opening an
     *       account is choosing its password, so an administrator who could mint one
     *       above their own level could read what they are not cleared for by signing
     *       in as it. A delegated institution leader is capped twice — by their own
     *       clearance and by the ceiling set for their service — and the lower wins.</li>
     * </ol>
     *
     * <h2>The password, and how the operator learns it</h2>
     * <p>{@code password} is optional. Omitted, the account is opened with
     * {@link #DEFAULT_INITIAL_PASSWORD} and the new operator is sent a letter carrying
     * their badge number and that password, with instructions to replace it. The
     * administrator no longer has to invent a password and then find a safe way to
     * convey it, which in practice meant a chat message or a sticky note.
     *
     * <p>The reply reports {@code email_sent}. A false there is not a failed enrolment —
     * the account exists — it means the administrator has to pass the credentials on
     * themselves, and they need to know that before they close the screen.
     *
     * <p><strong>Not {@code @Transactional}, deliberately.</strong> It used to be, but
     * the only write left inside the boundary was the single {@code users} insert: the
     * audit row is written by {@code AuditWriter} with {@code REQUIRES_NEW} and commits
     * independently either way. Dropping it means the mail goes out against a row that
     * is already durable, so {@code email_sent} describes something that really happened
     * — sending inside the transaction risks handing someone credentials for an account
     * that then rolls back, and deferring to after-commit would mean returning before
     * the outcome is known.
     */
    public Map<String, Object> createUser(AuthPayload actor, Map<String, Object> body,
                                          RequestContext ctx) {
        String fullName = trimmed(body.get("full_name"));
        String badge = trimmed(body.get("badge_number"));
        String email = trimmed(body.get("email"));
        String phone = trimmed(body.get("phone"));
        String role = trimmed(body.get("role"));
        String clearance = trimmed(body.get("clearance_level"));
        String institution = trimmed(body.get("institution"));
        String password = asString(body.get("password"));

        require(fullName, "full_name");
        require(badge, "badge_number");
        require(email, "email");
        require(role, "role");
        require(clearance, "clearance_level");

        if (!Rbac.PERMISSIONS.containsKey(role)) {
            throw ApiException.badRequest("Unknown role \"" + role + "\". Valid roles: "
                    + String.join(", ", Rbac.PERMISSIONS.keySet()));
        }
        if (!Rbac.CLEARANCE_RANK.containsKey(clearance)) {
            throw ApiException.badRequest("Unknown clearance level \"" + clearance
                    + "\". Valid levels: " + String.join(", ", Rbac.CLEARANCE_ORDER));
        }
        // Blank means "use the standard temporary password", not "no password". A form
        // that leaves the field alone posts "", and rejecting that would force every
        // administrator to invent one — which is the habit this replaces.
        boolean temporary = password == null || password.isBlank();
        if (temporary) {
            password = DEFAULT_INITIAL_PASSWORD;
        } else if (password.length() < MIN_PASSWORD_LENGTH) {
            throw ApiException.badRequest(
                    "password must be at least " + MIN_PASSWORD_LENGTH + " characters");
        }

        // Who this caller may enrol, and up to what clearance. Resolved before any of
        // the uniqueness probing below so a caller with no business creating accounts
        // cannot use this endpoint to discover which badges are already issued.
        AccountDelegationService.AdminScope scope = delegation.scopeFor(actor);
        delegation.assertMayAssignRole(scope, role);
        delegation.assertMayGrantClearance(scope, clearance);

        // The role decides the institution. If the caller named one too, it has to
        // agree — see rule 1 above.
        String expected = Rbac.institutionForRole(role);
        if (institution == null) {
            institution = expected;
        } else if (!institution.equals(expected)) {
            throw ApiException.badRequest("Role " + role + " belongs to " + expected
                    + ", not " + institution + ". Change the role or the institution.");
        }

        if (users.findByBadgeNumber(badge).isPresent()) {
            throw ApiException.conflict("Badge " + badge + " is already issued");
        }
        if (users.findByEmailIgnoreCase(email).isPresent()) {
            throw ApiException.conflict("Email " + email + " is already registered");
        }

        User user = new User();
        user.setFullName(fullName);
        user.setBadgeNumber(badge);
        user.setEmail(email);
        user.setPhone(phone);
        user.setRole(role);
        user.setClearanceLevel(clearance);
        user.setInstitution(institution);
        user.setPasswordHash(encoder.encode(password));
        user.setActive(true);
        user.setLocked(false);
        user.setMfaFailures(0);
        user.setHasAcceptedPolicies(false);
        user.setPasswordChangedAt(OffsetDateTime.now());
        // This password came from here, not from its holder — so it authenticates once
        // and is then spent. Whether it is the standard temporary one or a string this
        // administrator chose makes no difference: both are known to someone other than
        // the account's owner, which is the whole reason the rule exists.
        user.setPasswordIssued(true);
        user.setIssuedPasswordUsedAt(null);
        // Who enrolled this officer, on the account itself. The audit log records it too,
        // but "which commander opened this account" is a question asked of the account.
        user.setCreatedBy(actor.userId());
        user.setCreatedByName(actor.fullName());
        user.setCreatedByBadge(actor.badgeNumber());
        users.save(user);

        // The welcome letter. The row is already committed (this method holds no
        // transaction — see the doc comment), so the letter cannot announce an account
        // that then rolls back.
        //
        // Bounded, not blocking: this used to call send() straight through, and a Gmail
        // account with a rejected app password takes 13.5s to say no, which put the whole
        // request at 15.2s against the client's 15s ceiling. The administrator was shown
        // "timeout of 15000ms exceeded" for an account that had been created — the worst
        // possible feedback, because the natural response is to create it again and meet
        // "badge already issued". Now the send runs on the mail pool and this waits only
        // ims.mail.send-timeout for a verdict.
        boolean emailSent = mail.sendWithin(email, EmailTemplates.welcome(
                fullName, badge, password, role, clearance, institution,
                mail.appUrl() + "/login",
                actor.fullName() + " (" + actor.badgeNumber() + ")"),
                mail.sendTimeout());

        // No password, hashed or otherwise, goes into the audit record.
        Map<String, Object> after = new LinkedHashMap<>();
        after.put("badge_number", badge);
        after.put("full_name", fullName);
        after.put("role", role);
        after.put("clearance_level", clearance);
        after.put("institution", institution);
        // Whether this came from the estate administrator or a delegated commander is the
        // first thing asked when a questionable account is found.
        after.put("created_via", scope.estateWide() ? "SYSTEM_ADMIN" : "DELEGATED_" + scope.institution());
        // Which of the two ways this account's holder could have learned their password.
        // "The credentials were e-mailed to this address" is a fact an investigation
        // needs, and it is not recoverable from anywhere else afterwards.
        after.put("initial_password", temporary ? "SYSTEM_DEFAULT" : "SET_BY_ADMINISTRATOR");
        after.put("credentials_emailed_to", emailSent ? email : null);
        audit.event("ADMIN_ACTION", "admin_create_user")
                .actor(actor).target("user", user.getId())
                .after(after)
                .context(ctx).save();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("created", true);
        out.put("user", userSummary(user));
        out.put("email", email);
        out.put("email_sent", emailSent);
        // Whether the account carries the standard temporary password or one the
        // administrator chose — not the password, and not even the *word*: this endpoint
        // is asserted by `verify-admin-console.js` to return a body containing no
        // occurrence of "password" at all, which is why the key is named this way rather
        // than `issued_password`. A blunt check like that is worth keeping blunt: it
        // cannot be satisfied by accident, and a password absent from every response body
        // is a password absent from proxy logs, browser caches and the HAR file somebody
        // attaches to a bug report.
        out.put("credential_source", temporary ? "SYSTEM_DEFAULT" : "SET_BY_ADMINISTRATOR");
        return out;
    }

    /**
     * One account with the trail an administrator needs to judge it.
     *
     * <p>Institution-scoped for a delegate: the sessions, sign-in attempts and page
     * visits of another service's officer are not theirs to read. Clearance does not
     * bar the read — the summary carries {@code manageable} instead — because judging
     * an account is exactly what an administrator does before deciding it is a problem.
     */
    @Transactional(readOnly = true)
    public Map<String, Object> getUser(AuthPayload actor, UUID id) {
        AccountDelegationService.AdminScope scope = delegation.scopeFor(actor);

        User user = users.findById(id)
                .orElseThrow(() -> ApiException.notFound("User not found"));

        if (!scope.estateWide() && !scope.institution().equals(user.getInstitution())) {
            throw ApiException.forbidden("This account belongs to " + user.getInstitution()
                    + ". Your account administration is limited to " + scope.institution() + ".");
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("user", userSummary(user, scope));
        out.put("sessions", sessions.recentForUser(id, 20).stream()
                .map(AdminService::sessionSummary).toList());
        out.put("login_attempts", loginAttempts.recentForUser(id, 30).stream()
                .map(AdminService::attemptSummary).toList());
        out.put("page_visits", pageVisits.recentForUser(id, 50).stream()
                .map(AdminService::visitSummary).toList());
        return out;
    }

    /**
     * Enable, disable, lock or unlock an account.
     *
     * <p>Disabling or locking revokes every live session at once. Without that the
     * account stays usable until its token expires, which is up to eight hours after an
     * administrator believed they had shut it down.
     */
    @Transactional
    public Map<String, Object> updateUser(AuthPayload actor, UUID id, Map<String, Object> body,
                                          RequestContext ctx) {
        User user = users.findById(id)
                .orElseThrow(() -> ApiException.notFound("User not found"));

        delegation.assertMayActOn(delegation.scopeFor(actor), user);

        Boolean active = asBooleanOrNull(body.get("active"));
        Boolean locked = asBooleanOrNull(body.get("locked"));
        if (active == null && locked == null) {
            throw ApiException.badRequest("No valid fields to update");
        }

        if (active != null) {
            user.setActive(active);
        }
        if (locked != null) {
            user.setLocked(locked);
        }
        users.save(user);

        int revoked = 0;
        if (Boolean.FALSE.equals(active) || Boolean.TRUE.equals(locked)) {
            revoked = revokeSessionsFor(id);
        }

        String action = Boolean.FALSE.equals(active) ? "admin_disable_user"
                : Boolean.TRUE.equals(active) ? "admin_enable_user"
                : Boolean.TRUE.equals(locked) ? "admin_lock_user"
                : "admin_unlock_user";

        Map<String, Object> after = new LinkedHashMap<>();
        after.put("active", active);
        after.put("locked", locked);
        after.put("sessions_revoked", revoked);

        audit.event("ADMIN_ACTION", action)
                .actor(actor).target("user", id).after(after).context(ctx).save();

        return Map.of("updated", true, "sessions_revoked", revoked);
    }

    /**
     * Reset credentials: new hash, unlocked, MFA counter cleared, sessions revoked.
     *
     * <p>Like account creation, {@code new_password} may be omitted to fall back to
     * {@link #DEFAULT_INITIAL_PASSWORD}, and the holder is e-mailed what it now is.
     *
     * <p>Unlike account creation this stays transactional, because two writes have to
     * stand or fall together: the new hash and the revocation of every live session. A
     * reset that changed the password but left the old sessions running would leave
     * whoever prompted the reset still signed in. The mail therefore goes out
     * <em>after</em> commit — a letter naming a password that was then rolled back is
     * worse than no letter — and its result is not knowable in time to be returned,
     * so the reply reports whether this instance can send mail at all.
     */
    @Transactional
    public Map<String, Object> resetCredentials(AuthPayload actor, UUID id,
                                                Map<String, Object> body, RequestContext ctx) {
        String newPassword = asString(body.get("new_password"));
        boolean temporary = newPassword == null || newPassword.isBlank();
        if (temporary) {
            newPassword = DEFAULT_INITIAL_PASSWORD;
        } else if (newPassword.length() < MIN_PASSWORD_LENGTH) {
            throw ApiException.badRequest("new_password must be at least 8 characters");
        }

        User user = users.findById(id)
                .orElseThrow(() -> ApiException.notFound("User not found"));

        // A password reset IS account takeover: whoever sets the password can sign in as
        // the account. This is the single most important place the clearance ceiling
        // applies, and the reason it guards reads-of-convenience too.
        delegation.assertMayActOn(delegation.scopeFor(actor), user);

        user.setPasswordHash(encoder.encode(newPassword));
        user.setLocked(false);
        user.setMfaFailures(0);
        // Single-use again, and unspent — the same rule as a new account. This is also
        // how an account whose issued password was already burnt gets back in, and how
        // accounts predating the rule are brought under it.
        user.setPasswordIssued(true);
        user.setIssuedPasswordUsedAt(null);
        user.setPasswordChangedAt(OffsetDateTime.now());
        users.save(user);

        int revoked = revokeSessionsFor(id);

        // Captured before the lambda: `user` is managed, and after this transaction ends
        // reading it back would be a detached-entity access on a closed session.
        String to = user.getEmail();
        String name = user.getFullName();
        String badge = user.getBadgeNumber();
        String issued = newPassword;
        // After commit AND off the request thread. AfterCommit alone is not enough: its
        // work runs synchronously once the transaction closes, so an unreachable mail
        // server would still add its full timeout to this response. Nothing here reports
        // delivery back to the caller, so there is nothing to wait for.
        AfterCommit.run("credentials-reset mail", () -> mail.sendAsync(to,
                EmailTemplates.credentialsReset(name, badge, issued, mail.appUrl() + "/login",
                        actor.fullName() + " · " + actor.badgeNumber())));

        Map<String, Object> after = new LinkedHashMap<>();
        after.put("sessions_revoked", revoked);
        after.put("new_password", temporary ? "SYSTEM_DEFAULT" : "SET_BY_ADMINISTRATOR");
        after.put("notified", mail.isEnabled() ? to : null);
        audit.event("ADMIN_ACTION", "admin_reset_credentials")
                .actor(actor).target("user", id)
                .after(after)
                .context(ctx).save();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("reset", true);
        out.put("sessions_revoked", revoked);
        // Which password was issued, never what it is — same rule as account creation.
        out.put("credential_source", temporary ? "SYSTEM_DEFAULT" : "SET_BY_ADMINISTRATOR");
        // Whether a letter was dispatched, not whether it was delivered — the send runs
        // after this transaction commits, which is after this reply is built.
        out.put("email_sent", mail.isEnabled());
        out.put("email", to);
        return out;
    }

    /**
     * Change an account's role.
     *
     * <p>Sessions are revoked because the role is baked into the token: without a
     * revocation the operator keeps their old permissions until it expires — including,
     * when the change is a demotion, permissions the administrator has just removed.
     */
    @Transactional
    public Map<String, Object> changeRole(AuthPayload actor, UUID id, Map<String, Object> body,
                                          RequestContext ctx) {
        String role = trimmed(body.get("role"));
        String clearance = trimmed(body.get("clearance_level"));

        // Either may be sent, or both. They are handled together because they are one
        // decision — what this account may do and what it may see — and because both
        // ride inside the token, so both need the same session revocation.
        if (role == null && clearance == null) {
            throw ApiException.badRequest("role or clearance_level is required");
        }
        if (role != null && !Rbac.PERMISSIONS.containsKey(role)) {
            throw ApiException.badRequest("Unknown role \"" + role + "\". Valid roles: "
                    + String.join(", ", Rbac.PERMISSIONS.keySet()));
        }
        if (clearance != null && !Rbac.CLEARANCE_RANK.containsKey(clearance)) {
            throw ApiException.badRequest("Unknown clearance level \"" + clearance
                    + "\". Valid levels: " + String.join(", ", Rbac.CLEARANCE_ORDER));
        }

        User user = users.findById(id)
                .orElseThrow(() -> ApiException.notFound("User not found"));

        // Three separate questions, and all three have to pass:
        //   may this administrator touch this account at all (institution, clearance),
        //   may they hand out this role,
        //   may they hand out this clearance.
        // Checked against the account's CURRENT state first, so an account cleared above
        // the administrator cannot be demoted into their reach and then edited freely.
        AccountDelegationService.AdminScope scope = delegation.scopeFor(actor);
        delegation.assertMayActOn(scope, user);
        if (role != null) {
            delegation.assertMayAssignRole(scope, role);
        }
        if (clearance != null) {
            delegation.assertMayGrantClearance(scope, clearance);
        }

        String previousRole = user.getRole();
        String previousClearance = user.getClearanceLevel();
        boolean roleChanged = role != null && !role.equals(previousRole);
        boolean clearanceChanged = clearance != null && !clearance.equals(previousClearance);

        if (!roleChanged && !clearanceChanged) {
            Map<String, Object> unchanged = new LinkedHashMap<>();
            unchanged.put("updated", false);
            unchanged.put("role", previousRole);
            unchanged.put("clearance_level", previousClearance);
            unchanged.put("sessions_revoked", 0);
            unchanged.put("unchanged", true);
            return unchanged;
        }

        // Moving someone to a role of another service without moving the service would
        // leave the account filed under an institution its role cannot belong to, and
        // every institution-scoped query would then disagree with the sidebar. The
        // institution follows the role.
        String institution = user.getInstitution();
        if (roleChanged) {
            user.setRole(role);
            institution = Rbac.institutionForRole(role);
            user.setInstitution(institution);
        }
        if (clearanceChanged) {
            user.setClearanceLevel(clearance);
        }
        users.save(user);

        int revoked = revokeSessionsFor(id);

        Map<String, Object> before = new LinkedHashMap<>();
        before.put("role", previousRole);
        before.put("clearance_level", previousClearance);
        Map<String, Object> after = new LinkedHashMap<>();
        after.put("new_role", user.getRole());
        after.put("new_clearance_level", user.getClearanceLevel());
        after.put("institution", institution);
        after.put("sessions_revoked", revoked);

        audit.event("ADMIN_ACTION", "admin_change_role")
                .actor(actor).target("user", id)
                .before(before).after(after)
                .context(ctx).save();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("updated", true);
        out.put("role", user.getRole());
        out.put("clearance_level", user.getClearanceLevel());
        out.put("institution", institution);
        out.put("previous_role", previousRole);
        out.put("previous_clearance_level", previousClearance);
        out.put("sessions_revoked", revoked);
        return out;
    }

    /**
     * Revoke an operator's access outright.
     *
     * <p>Holders of {@code revocation:own} are confined to their own institution;
     * {@code revocation:any} is estate-wide. Revoking yourself is refused — it would
     * lock the person holding the権 out of undoing it.
     */
    @Transactional
    public Map<String, Object> revokeAccess(AuthPayload actor, Map<String, Object> body,
                                            RequestContext ctx) {
        boolean any = actor.can("revocation:any");
        boolean own = actor.can("revocation:own");
        if (!any && !own) {
            throw ApiException.forbidden(
                    "Insufficient permissions — requires revocation:any or revocation:own");
        }

        UUID targetId = asUuid(body.get("target_user_id"));
        String reason = asString(body.get("reason"));
        if (targetId == null || reason == null || reason.isBlank()) {
            throw ApiException.badRequest("target_user_id and reason are required");
        }
        if (targetId.equals(actor.userId())) {
            throw ApiException.badRequest("You cannot revoke your own access");
        }

        User target = users.findById(targetId)
                .orElseThrow(() -> ApiException.notFound("Target user not found"));

        if (!any && !actor.institution().equals(target.getInstitution())) {
            throw ApiException.forbidden(
                    "You can only revoke access for users in your own institution");
        }

        // Both flags, and the write is checked. An earlier implementation set a
        // `locked_at` column that does not exist, so the whole update was rejected and
        // the account stayed usable while the API reported "Access revoked".
        target.setLocked(true);
        target.setActive(false);
        users.save(target);

        int revoked = revokeSessionsFor(targetId);

        audit.event("ACCESS_REVOKED", "REVOKE")
                .actor(actor).target("user", targetId)
                .justification(reason)
                .after(Map.of("target_name", String.valueOf(target.getFullName()),
                        "locked", true, "sessions_revoked", revoked))
                .context(ctx).save();

        return Map.of("message", "Access revoked", "sessions_revoked", revoked);
    }

    // ------------------------------------------------------------------
    // Sessions
    // ------------------------------------------------------------------

    public record SessionList(List<Map<String, Object>> sessions,
                              long count,
                              long returned,
                              boolean truncated) {
    }

    @Transactional(readOnly = true)
    public SessionList listSessions(String institution, Integer limit) {
        int capped = Math.min(200, Math.max(1, limit == null ? 100 : limit));
        String scope = blankToNull(institution);

        List<Map<String, Object>> rows = sessions.liveSessions(scope, capped).stream()
                .map(AdminService::sessionSummary).toList();
        long total = sessions.countLiveSessions(scope);

        return new SessionList(rows, total, rows.size(), total > rows.size());
    }

    /** Revoke one session. Takes effect on the next request that token makes. */
    @Transactional
    public Map<String, Object> revokeSession(AuthPayload actor, UUID sessionId, RequestContext ctx) {
        int updated = sessions.revokeById(sessionId, OffsetDateTime.now());
        if (updated == 0) {
            throw ApiException.notFound("Session not found");
        }
        accessEnforcement.invalidateSession(sessionId);

        audit.event("ADMIN_ACTION", "admin_revoke_session")
                .actor(actor).target("user_session", sessionId).context(ctx).save();

        return Map.of("revoked", true, "session_id", sessionId);
    }

    // ------------------------------------------------------------------
    // System controls
    // ------------------------------------------------------------------

    public record ControlsState(List<Map<String, Object>> controls, Map<String, Object> state) {
    }

    @Transactional(readOnly = true)
    public ControlsState listControls() {
        List<SystemControl> rows = controls.findAll();
        List<Map<String, Object>> raw = new ArrayList<>();
        Map<String, Object> state = new LinkedHashMap<>();

        for (SystemControl c : rows) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("key", c.getKey());
            m.put("value", c.getValue());
            m.put("description", c.getDescription());
            m.put("set_at", c.getSetAt());
            raw.add(m);
            state.put(c.getKey(), parseControlValue(c.getValue()));
        }
        return new ControlsState(raw, state);
    }

    /**
     * Apply a control action.
     *
     * <p>Locking the system or an institution revokes live sessions for everyone except
     * the protected roles. Those exemptions are what stop a lockdown from also locking
     * out the only people who can lift it.
     */
    @Transactional
    public Map<String, Object> applyControl(AuthPayload actor, Map<String, Object> body,
                                            RequestContext ctx) {
        String action = asString(body.get("action"));
        if (action == null || action.isBlank()) {
            throw ApiException.badRequest("action is required");
        }
        if (!CONTROL_ACTIONS.contains(action)) {
            throw ApiException.badRequest("Invalid action. Must be one of: "
                    + String.join(", ", new java.util.TreeSet<>(CONTROL_ACTIONS)));
        }

        String target = asString(body.get("target"));
        OffsetDateTime now = OffsetDateTime.now();

        switch (action) {
            case "lock_system" -> setControl("system_locked", "true", actor, now);
            case "unlock_system" -> setControl("system_locked", "false", actor, now);
            case "lock_institution", "unlock_institution" -> {
                if (target == null || target.isBlank()) {
                    throw ApiException.badRequest("target (institution) required");
                }
                Map<String, Object> lockdowns = readJsonObject("institution_lockdowns");
                if ("lock_institution".equals(action)) {
                    lockdowns.put(target, now.toString());
                } else {
                    lockdowns.remove(target);
                }
                setControl("institution_lockdowns", writeJson(lockdowns), actor, now);
            }
            default -> {
                if (target == null || target.isBlank()) {
                    throw ApiException.badRequest("target (service key) required");
                }
                List<String> services = readJsonArray("disabled_services");
                if ("disable_service".equals(action)) {
                    if (!services.contains(target)) {
                        services.add(target);
                    }
                } else {
                    services.remove(target);
                }
                setControl("disabled_services", writeJson(services), actor, now);
            }
        }

        accessEnforcement.invalidateControls();

        int revoked = 0;
        if ("lock_system".equals(action) || "lock_institution".equals(action)) {
            revoked = revokeEveryoneExceptProtected(
                    "lock_institution".equals(action) ? target : null, now);
        }

        Map<String, Object> after = new LinkedHashMap<>();
        after.put("action", action);
        after.put("target", target);
        after.put("sessions_revoked", revoked);

        audit.event("ADMIN_ACTION", "admin_" + action)
                .actor(actor).targetRef("system_control", target == null ? "system" : target)
                .after(after).context(ctx).save();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("applied", true);
        out.put("action", action);
        out.put("target", target);
        out.put("sessions_revoked", revoked);
        return out;
    }

    // ------------------------------------------------------------------
    // Emergency lockdown
    // ------------------------------------------------------------------

    public record DirectorList(List<Map<String, Object>> directors, long total) {
    }

    /** The directors who could co-sign a lockdown — everyone but the caller. */
    @Transactional(readOnly = true)
    public DirectorList eligibleDirectors(AuthPayload actor) {
        List<Map<String, Object>> rows = users.findByRole("NISS_DIRECTOR").stream()
                .filter(User::isActive)
                .filter(u -> !u.getId().equals(actor.userId()))
                .sorted(java.util.Comparator.comparing(User::getFullName,
                        java.util.Comparator.nullsLast(java.util.Comparator.naturalOrder())))
                .map(u -> {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("id", u.getId());
                    m.put("full_name", u.getFullName());
                    m.put("badge_number", u.getBadgeNumber());
                    m.put("last_login_at", u.getLastLoginAt());
                    return m;
                }).toList();
        return new DirectorList(rows, rows.size());
    }

    /**
     * Estate-wide emergency lockdown.
     *
     * <p>Requires a second serving NISS director to co-sign. Two-person control is the
     * whole safeguard: this revokes every session in the estate, and one compromised
     * director account should not be able to do that alone.
     */
    @Transactional
    public Map<String, Object> emergencyLockdown(AuthPayload actor, Map<String, Object> body,
                                                 RequestContext ctx) {
        UUID secondId = asUuid(body.get("second_director_id"));
        String reason = asString(body.get("reason"));
        if (secondId == null || reason == null || reason.isBlank()) {
            throw ApiException.badRequest("second_director_id and reason are required");
        }
        if (secondId.equals(actor.userId())) {
            throw ApiException.badRequest("second_director_id must be a different NISS_DIRECTOR");
        }

        User second = users.findById(secondId)
                .filter(u -> "NISS_DIRECTOR".equals(u.getRole()))
                .orElseThrow(() -> ApiException.forbidden(
                        "Second director not found or does not have NISS_DIRECTOR role"));

        OffsetDateTime now = OffsetDateTime.now();
        setControl("system_locked", "true", actor, now);
        accessEnforcement.invalidateControls();

        int revoked = revokeEveryoneExceptProtected(null, now);

        String description = "EMERGENCY LOCKDOWN activated by " + actor.fullName()
                + " (" + actor.badgeNumber() + ") co-signed by " + second.getFullName()
                + ". Reason: " + reason;

        audit.event("EMERGENCY_LOCKDOWN", "CREATE")
                .actor(actor).targetRef("system_control", "system")
                .justification(reason)
                .after(Map.of("co_signed_by", String.valueOf(second.getFullName()),
                        "co_signer_id", String.valueOf(secondId),
                        "sessions_revoked", revoked,
                        "description", description))
                .context(ctx).save();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("locked", true);
        out.put("sessions_revoked", revoked);
        out.put("co_signed_by", second.getFullName());
        out.put("description", description);
        return out;
    }

    // ------------------------------------------------------------------
    // Security incidents
    // ------------------------------------------------------------------

    public record IncidentList(List<Map<String, Object>> incidents,
                               long count,
                               long returned,
                               boolean truncated) {
    }

    @Transactional(readOnly = true)
    public IncidentList listIncidents(boolean resolved, Integer limit) {
        int capped = Math.min(200, Math.max(1, limit == null ? 50 : limit));
        List<SecurityIncident> rows = incidents.findByResolved(resolved, capped);
        long total = incidents.countByResolved(resolved);

        List<Map<String, Object>> mapped = rows.stream().map(i -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", i.getId());
            m.put("incident_type", i.getIncidentType());
            m.put("severity", i.getSeverity());
            m.put("badge_number", i.getBadgeNumber());
            m.put("full_name", i.getFullName());
            m.put("institution", i.getInstitution());
            m.put("ip_address", i.getIpAddress());
            m.put("country_code", i.getCountryCode());
            m.put("country_name", i.getCountryName());
            m.put("city", i.getCity());
            m.put("description", i.getDescription());
            m.put("auto_blocked", i.isAutoBlocked());
            m.put("resolved", i.isResolved());
            m.put("resolved_at", i.getResolvedAt());
            m.put("resolution_notes", i.getResolutionNotes());
            m.put("created_at", i.getCreatedAt());
            m.put("alert_id", i.getAlertId());
            return m;
        }).toList();

        return new IncidentList(mapped, total, mapped.size(), total > mapped.size());
    }

    @Transactional
    public Map<String, Object> resolveIncident(AuthPayload actor, UUID id,
                                               Map<String, Object> body, RequestContext ctx) {
        SecurityIncident incident = incidents.findById(id)
                .orElseThrow(() -> ApiException.notFound("Incident not found"));

        incident.setResolved(true);
        incident.setResolvedBy(actor.userId());
        incident.setResolvedAt(OffsetDateTime.now());
        incident.setResolutionNotes(asString(body.get("resolution_notes")));
        incidents.save(incident);

        audit.event("ADMIN_ACTION", "admin_resolve_security_incident")
                .actor(actor).target("security_incident", id).context(ctx).save();

        return Map.of("resolved", true);
    }

    // ------------------------------------------------------------------
    // Page visits
    // ------------------------------------------------------------------

    /** Record a page being opened or left, and keep the session's last-seen fresh. */
    @Transactional
    public Map<String, Object> recordPageVisit(AuthPayload user, Map<String, Object> body) {
        String event = asString(body.get("event"));
        String path = asString(body.get("page_path"));
        // page_path is required only when opening a visit. A `leave` identifies the
        // visit by its id and carries no path, so demanding one here would make every
        // close fail and leave duration_seconds permanently null.
        if (event == null || event.isBlank()) {
            throw ApiException.badRequest("event and page_path required");
        }
        if ("enter".equals(event) && (path == null || path.isBlank())) {
            throw ApiException.badRequest("event and page_path required");
        }

        OffsetDateTime now = OffsetDateTime.now();

        if ("enter".equals(event)) {
            PageVisit visit = new PageVisit();
            visit.setSessionId(user.sessionId());
            visit.setUserId(user.userId());
            visit.setBadgeNumber(user.badgeNumber());
            visit.setInstitution(user.institution());
            visit.setRole(user.role());
            visit.setPagePath(path);
            visit.setPageTitle(asString(body.get("page_title")));
            visit.setEnteredAt(now);
            PageVisit saved = pageVisits.save(visit);

            if (user.sessionId() != null) {
                sessions.touch(user.sessionId(), now, path);
            }
            return Map.of("recorded", true, "visit_id", saved.getId());
        }

        UUID visitId = asUuid(body.get("visit_id"));
        if (!"leave".equals(event) || visitId == null) {
            throw ApiException.badRequest("event must be enter, or leave with a visit_id");
        }

        PageVisit visit = pageVisits.findById(visitId)
                .filter(v -> user.userId().equals(v.getUserId()))
                .orElseThrow(() -> ApiException.notFound("Visit not found"));

        visit.setLeftAt(now);
        visit.setDurationSeconds((int) ChronoUnit.SECONDS.between(visit.getEnteredAt(), now));
        pageVisits.save(visit);

        return Map.of("recorded", true, "duration_seconds", visit.getDurationSeconds());
    }

    // ------------------------------------------------------------------
    // Health and analytics
    // ------------------------------------------------------------------

    @Transactional(readOnly = true)
    public Map<String, Object> health() {
        long start = System.currentTimeMillis();
        boolean dbHealthy = true;
        long latency;
        try {
            users.count();
            latency = System.currentTimeMillis() - start;
        } catch (RuntimeException e) {
            dbHealthy = false;
            latency = System.currentTimeMillis() - start;
        }

        ControlsState state = listControls();
        Object locked = state.state().get("system_locked");
        boolean systemLocked = Boolean.TRUE.equals(locked) || "true".equals(String.valueOf(locked));

        OffsetDateTime since24h = OffsetDateTime.now().minusHours(24);
        long logins24h = loginAttempts.countBySuccessTrueAndAttemptedAtGreaterThanEqual(since24h);
        long failed24h = loginAttempts.countBySuccessFalseAndAttemptedAtGreaterThanEqual(since24h);

        Map<String, Object> openIncidents = new LinkedHashMap<>();
        openIncidents.put("CRITICAL", incidents.countBySeverityAndResolvedFalse("CRITICAL"));
        openIncidents.put("HIGH", incidents.countBySeverityAndResolvedFalse("HIGH"));
        openIncidents.put("MEDIUM", incidents.countBySeverityAndResolvedFalse("MEDIUM"));
        openIncidents.put("total", incidents.countByResolvedFalse());

        // ── The shape the health screen was written against ───────────────────
        //
        // This endpoint used to return `disabled_services` (a bare list of keys)
        // and `institution_lockdowns` (a map). The page expects `service_statuses`
        // and `locked_institutions` as arrays, and calls `.map` on both — so it
        // crashed on load with "Cannot read properties of undefined (reading
        // 'map')" and rendered nothing at all.
        //
        // The cause is the Next.js → Spring migration: the screens were built
        // against the old route handlers, and the Java endpoint that replaced them
        // answers a different shape. The frontend's contract is the better of the
        // two — a decided status rather than four booleans to combine, labelled
        // services rather than bare keys, arrays rather than maps whose key order
        // JSON does not preserve — so the server is moved to it rather than the
        // screen being bent to what the server happened to send.

        @SuppressWarnings("unchecked")
        List<String> disabled = state.state().get("disabled_services") instanceof List<?> l
                ? (List<String>) l : readJsonArray("disabled_services");
        List<Map<String, Object>> serviceStatuses = new ArrayList<>();
        for (String[] svc : GOVERNED_SERVICES) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("key", svc[0]);
            m.put("label", svc[1]);
            m.put("enabled", !disabled.contains(svc[0]));
            serviceStatuses.add(m);
        }

        List<Map<String, Object>> lockedInstitutions = new ArrayList<>();
        Object lockdowns = state.state().get("institution_lockdowns");
        if (lockdowns instanceof Map<?, ?> map) {
            map.forEach((inst, at) -> {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("inst", String.valueOf(inst));
                m.put("locked_at", at == null ? null : String.valueOf(at));
                lockedInstitutions.add(m);
            });
        }

        long criticalOpen = incidents.countBySeverityAndResolvedFalse("CRITICAL");
        long highOpen = incidents.countBySeverityAndResolvedFalse("HIGH");

        // One decided verdict, in severity order, so the screen does not have to
        // re-derive it and two screens cannot disagree about what "healthy" means.
        String status;
        if (!dbHealthy) {
            status = "ALERT";
        } else if (criticalOpen > 0) {
            status = "ALERT";
        } else if (systemLocked || !lockedInstitutions.isEmpty()) {
            status = "LOCKED";
        } else if (highOpen > 0 || !disabled.isEmpty() || latency > SLOW_DB_MS) {
            status = "DEGRADED";
        } else {
            status = "OPERATIONAL";
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("status", status);
        out.put("db_healthy", dbHealthy);
        out.put("db_latency_ms", latency);
        out.put("system_locked", systemLocked);
        out.put("disabled_services", disabled);
        out.put("institution_lockdowns", state.state().getOrDefault("institution_lockdowns", Map.of()));
        out.put("service_statuses", serviceStatuses);
        out.put("locked_institutions", lockedInstitutions);
        out.put("active_sessions", sessions.countLiveSessions(null));
        out.put("open_incidents", openIncidents);
        out.put("total_active_users", users.countByActiveTrue());
        out.put("total_locked_users", users.countByLockedTrue());
        out.put("logins_24h", logins24h);
        out.put("failed_24h", failed24h);
        out.put("last_login", lastLogin());
        out.put("last_audit", lastAudit());
        out.put("checked_at", OffsetDateTime.now().toString());
        out.put("response_time_ms", System.currentTimeMillis() - start);
        return out;
    }

    /** The services an administrator can switch off. Mirrors the controls screen. */
    private static final String[][] GOVERNED_SERVICES = {
            {"intelligence", "Intelligence Events"},
            {"interpol", "INTERPOL Queries"},
    };

    /** Above this, the database is answering but not comfortably. */
    private static final long SLOW_DB_MS = 1500;

    /** The most recent successful sign-in, for "is anyone actually getting in?". */
    private Map<String, Object> lastLogin() {
        try {
            return jdbc.query("""
                    SELECT to_char(a.attempted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS attempted_at,
                           u.badge_number, u.full_name, u.institution::text AS institution
                      FROM login_attempts a JOIN users u ON u.id = a.user_id
                     WHERE a.success = true
                     ORDER BY a.attempted_at DESC
                     LIMIT 1
                    """, rs -> rs.next() ? row(rs, "attempted_at", "badge_number", "full_name", "institution") : null);
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** The most recent audited action, for "is the system doing anything?". */
    private Map<String, Object> lastAudit() {
        try {
            return jdbc.query("""
                    SELECT to_char(event_timestamp AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS event_timestamp,
                           event_type, actor_name, actor_institution::text AS actor_institution
                      FROM audit_log
                     ORDER BY event_timestamp DESC
                     LIMIT 1
                    """, rs -> rs.next()
                    ? row(rs, "event_timestamp", "event_type", "actor_name", "actor_institution") : null);
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static Map<String, Object> row(java.sql.ResultSet rs, String... columns)
            throws java.sql.SQLException {
        Map<String, Object> m = new LinkedHashMap<>();
        for (String c : columns) {
            m.put(c, rs.getString(c));
        }
        return m;
    }

    /**
     * The administration dashboard's charts.
     *
     * <p>Every series is capped: these are estate-wide aggregates over tables that grow
     * without bound, and an uncapped scan would get slower every day it ran.
     */
    @Transactional(readOnly = true)
    /**
     * Everything the analytics screen charts.
     *
     * <p>All aggregation happens in SQL. This method used to pull whole tables back —
     * every active user, up to {@code CHART_ROW_LIMIT} login attempts, a week of page
     * visits, every open incident — and count them in Java loops. Against a pooler in
     * another region that measured <strong>5 to 10 seconds</strong> and intermittently
     * exceeded the client's 15-second timeout, so the screen showed "Failed to load
     * analytics data" for an endpoint that was merely slow. Counting in the database
     * turns four large row-fetches into a handful of GROUP BY queries.
     *
     * <p>The row cap survives as {@code charts_truncated}: with aggregation there is no
     * longer a fetch to truncate, so it is reported false and kept only so the screen's
     * "history may be incomplete" banner still has a field to read.
     */
    public Map<String, Object> analytics() {
        Map<String, Object> out = new LinkedHashMap<>();

        // ── Headline counters, one statement ──────────────────────────────────
        Map<String, Object> summary = new LinkedHashMap<>();
        jdbc.query("""
                SELECT (SELECT count(*) FROM users WHERE active = true) AS active_users,
                       (SELECT count(*) FROM user_sessions
                         WHERE revoked = false AND expires_at > now())  AS active_sessions,
                       (SELECT count(*) FROM login_attempts
                         WHERE success = true
                           AND attempted_at >= now() - interval '24 hours') AS logins_24h,
                       (SELECT count(*) FROM login_attempts
                         WHERE success = false
                           AND attempted_at >= now() - interval '24 hours') AS failed_24h,
                       (SELECT count(*) FROM security_incidents WHERE resolved = false)
                                                                        AS open_incidents
                """, rs -> {
            summary.put("total_active_users", rs.getLong("active_users"));
            summary.put("active_sessions", rs.getLong("active_sessions"));
            summary.put("total_logins_24h", rs.getLong("logins_24h"));
            summary.put("failed_logins_24h", rs.getLong("failed_24h"));
            summary.put("unresolved_incidents", rs.getLong("open_incidents"));
        });
        out.put("summary", summary);
        out.put("chart_row_limit", CHART_ROW_LIMIT);
        out.put("charts_truncated", false);

        // The flat keys the earlier payload used, kept so nothing written against
        // them breaks.
        out.put("active_users", summary.get("total_active_users"));
        out.put("active_sessions", summary.get("active_sessions"));
        out.put("logins_24h", summary.get("total_logins_24h"));
        out.put("failed_24h", summary.get("failed_logins_24h"));
        out.put("open_incidents", summary.get("unresolved_incidents"));

        // ── Every {name, value} breakdown, one statement ──────────────────────
        Map<String, List<Map<String, Object>>> buckets = new LinkedHashMap<>();
        for (String key : List.of("by_institution", "by_role", "by_incident_type",
                "by_incident_severity", "sessions_by_institution")) {
            buckets.put(key, new ArrayList<>());
        }
        jdbc.query("""
                SELECT 'by_institution' AS bucket, institution::text AS name, count(*) AS value
                  FROM users WHERE active = true GROUP BY institution
                UNION ALL
                SELECT 'by_role', role::text, count(*)
                  FROM users WHERE active = true GROUP BY role
                UNION ALL
                SELECT 'by_incident_type', incident_type::text, count(*)
                  FROM security_incidents WHERE resolved = false GROUP BY incident_type
                UNION ALL
                SELECT 'by_incident_severity', severity::text, count(*)
                  FROM security_incidents WHERE resolved = false GROUP BY severity
                UNION ALL
                SELECT 'sessions_by_institution', institution::text, count(*)
                  FROM user_sessions
                 WHERE revoked = false AND expires_at > now() GROUP BY institution
                 ORDER BY 1, 3 DESC
                """, rs -> {
            List<Map<String, Object>> list = buckets.get(rs.getString("bucket"));
            if (list != null) {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("name", nullTo(rs.getString("name"), "UNKNOWN"));
                m.put("value", rs.getLong("value"));
                list.add(m);
            }
        });
        buckets.forEach(out::put);
        out.put("incidents_by_type", buckets.get("by_incident_type"));
        out.put("incidents_by_severity", buckets.get("by_incident_severity"));
        out.put("users_by_institution", buckets.get("by_institution"));
        out.put("users_by_role", buckets.get("by_role"));

        // ── Sign-ins per day, 30 days, split by outcome ───────────────────────
        // Generated date series, so a day with no attempts is a zero rather than a
        // gap — a chart that omits quiet days compresses time and makes a lull look
        // like steady activity.
        List<Map<String, Object>> dailyLogins = jdbc.query("""
                SELECT to_char(d.day, 'YYYY-MM-DD') AS date,
                       count(*) FILTER (WHERE a.success)     AS success,
                       count(*) FILTER (WHERE NOT a.success) AS failed
                  FROM generate_series(date_trunc('day', now()) - interval '29 days',
                                       date_trunc('day', now()), interval '1 day') AS d(day)
                  LEFT JOIN login_attempts a
                         ON a.attempted_at >= d.day AND a.attempted_at < d.day + interval '1 day'
                 GROUP BY d.day ORDER BY d.day
                """, (rs, i) -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("date", rs.getString("date"));
            m.put("day", rs.getString("date"));
            m.put("success", rs.getLong("success"));
            m.put("failed", rs.getLong("failed"));
            return m;
        });
        out.put("daily_logins", dailyLogins);
        out.put("logins_by_day", dailyLogins);

        // ── Open incidents raised per day ─────────────────────────────────────
        out.put("daily_incidents", jdbc.query("""
                SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS date,
                       count(*) AS count
                  FROM security_incidents
                 WHERE resolved = false AND created_at >= now() - interval '30 days'
                 GROUP BY 1 ORDER BY 1
                """, (rs, i) -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("date", rs.getString("date"));
            m.put("count", rs.getLong("count"));
            return m;
        }));

        // ── Most-visited pages of the week ────────────────────────────────────
        out.put("top_pages", jdbc.query("""
                SELECT page_path, count(*) AS visits
                  FROM page_visits
                 WHERE entered_at >= now() - interval '7 days'
                 GROUP BY page_path ORDER BY visits DESC LIMIT 20
                """, (rs, i) -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("path", nullTo(rs.getString("page_path"), "unknown"));
            m.put("page_path", nullTo(rs.getString("page_path"), "unknown"));
            m.put("visits", rs.getLong("visits"));
            return m;
        }));

        // ── Sign-in attempts by weekday and hour ──────────────────────────────
        // Every cell is emitted, including the empty ones: a heatmap with holes in
        // it reads as missing data rather than as a quiet hour.
        String[] dayNames = {"Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"};
        Map<String, long[]> heat = new LinkedHashMap<>();
        for (String d : dayNames) {
            heat.put(d, new long[24]);
        }
        jdbc.query("""
                SELECT EXTRACT(ISODOW FROM attempted_at)::int AS dow,
                       EXTRACT(HOUR FROM attempted_at)::int   AS hour,
                       count(*) AS value
                  FROM login_attempts
                 WHERE attempted_at >= now() - interval '30 days'
                 GROUP BY 1, 2
                """, rs -> {
            int dow = rs.getInt("dow");
            int hour = rs.getInt("hour");
            if (dow >= 1 && dow <= 7 && hour >= 0 && hour < 24) {
                heat.get(dayNames[dow - 1])[hour] = rs.getLong("value");
            }
        });
        List<Map<String, Object>> heatmap = new ArrayList<>();
        for (String day : dayNames) {
            long[] hours = heat.get(day);
            for (int h = 0; h < 24; h++) {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("day", day);
                m.put("hour", h);
                m.put("value", hours[h]);
                heatmap.add(m);
            }
        }
        out.put("hourly_heatmap", heatmap);

        return out;
    }

    /** A name-keyed count map as the {name, value} rows the charts expect, largest first. */
    private static List<Map<String, Object>> slices(Map<String, Long> counts) {
        return counts.entrySet().stream()
                .sorted(Map.Entry.<String, Long>comparingByValue().reversed())
                .map(e -> {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("name", e.getKey());
                    m.put("value", e.getValue());
                    return m;
                }).toList();
    }

    // ------------------------------------------------------------------
    // Internals
    // ------------------------------------------------------------------

    /**
     * Revoke one user's live sessions and drop them from the access cache.
     *
     * <p>The cache eviction is the half that makes it immediate: without it a revoked
     * session keeps passing the enforcement check until its cached entry expires.
     */
    private int revokeSessionsFor(UUID userId) {
        List<UserSession> live = sessions.findByUserIdAndRevokedFalse(userId);
        int revoked = sessions.revokeAllForUser(userId, OffsetDateTime.now());
        live.forEach(s -> accessEnforcement.invalidateSession(s.getId()));
        return revoked;
    }

    private int revokeEveryoneExceptProtected(String institution, OffsetDateTime now) {
        List<UUID> exemptIds = new ArrayList<>();
        for (String role : PROTECTED_ROLES) {
            users.findByRole(role).forEach(u -> exemptIds.add(u.getId()));
        }

        // Collected before the update so the cache can be evicted for exactly the
        // sessions that were closed.
        List<UUID> affected = sessions.liveSessions(blankToNull(institution), CHART_ROW_LIMIT).stream()
                .filter(s -> !exemptIds.contains(s.getUserId()))
                .map(UserSession::getId)
                .toList();

        int revoked = sessions.revokeLive(now, blankToNull(institution),
                !exemptIds.isEmpty(), pgUuidArray(exemptIds));

        affected.forEach(accessEnforcement::invalidateSession);
        return revoked;
    }

    private void setControl(String key, String value, AuthPayload actor, OffsetDateTime at) {
        SystemControl control = controls.findById(key).orElseGet(() -> {
            SystemControl fresh = new SystemControl();
            fresh.setKey(key);
            return fresh;
        });
        control.setValue(value);
        control.setSetBy(actor.userId());
        control.setSetAt(at);
        controls.save(control);
    }

    private Object parseControlValue(String raw) {
        if (raw == null) {
            return null;
        }
        try {
            return new com.fasterxml.jackson.databind.ObjectMapper().readValue(raw, Object.class);
        } catch (Exception e) {
            // Values were not always JSON — a bare "true" or an institution name is
            // returned as-is rather than being lost to a parse failure.
            return raw;
        }
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> readJsonObject(String key) {
        Object value = controls.findById(key).map(c -> parseControlValue(c.getValue())).orElse(null);
        return value instanceof Map<?, ?> m
                ? new LinkedHashMap<>((Map<String, Object>) m)
                : new LinkedHashMap<>();
    }

    @SuppressWarnings("unchecked")
    private List<String> readJsonArray(String key) {
        Object value = controls.findById(key).map(c -> parseControlValue(c.getValue())).orElse(null);
        return value instanceof List<?> l
                ? new ArrayList<>((List<String>) l)
                : new ArrayList<>();
    }

    private String writeJson(Object value) {
        try {
            return new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(value);
        } catch (Exception e) {
            throw new IllegalStateException("Could not serialise control value", e);
        }
    }

    /** Postgres array literal of uuids, e.g. {@code {uuid,uuid}}. */
    private static String pgUuidArray(List<UUID> ids) {
        if (ids.isEmpty()) {
            // Never dereferenced — the hasExemptions flag short-circuits first — but a
            // syntactically valid empty array keeps the cast from failing.
            return "{}";
        }
        StringBuilder out = new StringBuilder("{");
        for (int i = 0; i < ids.size(); i++) {
            if (i > 0) {
                out.append(',');
            }
            out.append(ids.get(i));
        }
        return out.append('}').toString();
    }

    private static Map<String, Object> userSummary(User u) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", u.getId());
        m.put("badge_number", u.getBadgeNumber());
        m.put("full_name", u.getFullName());
        // Included since credentials are delivered by mail: an administrator resetting a
        // password needs to see where the new one is about to be sent, and "which address
        // did this account get issued to" is otherwise unanswerable from this screen.
        m.put("email", u.getEmail());
        m.put("role", u.getRole());
        m.put("clearance_level", u.getClearanceLevel());
        m.put("institution", u.getInstitution());
        m.put("active", u.isActive());
        m.put("locked", u.isLocked());
        m.put("mfa_failures", u.getMfaFailures());
        m.put("last_login_at", u.getLastLoginAt());
        m.put("created_at", u.getCreatedAt());
        m.put("created_by_name", u.getCreatedByName());
        m.put("created_by_badge", u.getCreatedByBadge());
        return m;
    }

    /**
     * The same summary plus whether this administrator may act on the account.
     *
     * <p>Accounts cleared above the viewer are listed but not manageable. Listing them
     * keeps the estate view complete — an administrator who cannot see that an account
     * exists cannot notice that it should not — while every mutating path re-checks the
     * same rule server-side. The flag is for the UI's benefit; it is not the guard.
     */
    private static Map<String, Object> userSummary(User u,
                                                   AccountDelegationService.AdminScope scope) {
        Map<String, Object> m = userSummary(u);
        boolean withinClearance = Rbac.clearanceRank(u.getClearanceLevel()) <= scope.actorClearance();
        boolean withinInstitution = scope.estateWide()
                || scope.institution().equals(u.getInstitution());
        m.put("manageable", withinClearance && withinInstitution);
        if (!withinClearance) {
            m.put("unmanageable_reason", "Cleared above your own level");
        } else if (!withinInstitution) {
            m.put("unmanageable_reason", "Outside your institution");
        }
        return m;
    }

    private static Map<String, Object> sessionSummary(UserSession s) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", s.getId());
        m.put("user_id", s.getUserId());
        m.put("full_name", s.getFullName());
        m.put("badge_number", s.getBadgeNumber());
        m.put("institution", s.getInstitution());
        m.put("role", s.getRole());
        m.put("ip_address", s.getIpAddress());
        m.put("device_type", s.getDeviceType());
        m.put("browser", s.getBrowser());
        m.put("os", s.getOs());
        m.put("country_name", s.getCountryName());
        m.put("country_code", s.getCountryCode());
        m.put("city", s.getCity());
        m.put("is_vpn", s.isVpn());
        m.put("is_proxy", s.isProxy());
        m.put("current_page", s.getCurrentPage());
        m.put("created_at", s.getCreatedAt());
        m.put("last_active_at", s.getLastActiveAt());
        m.put("expires_at", s.getExpiresAt());
        m.put("revoked", s.isRevoked());
        return m;
    }

    private static Map<String, Object> attemptSummary(LoginAttempt a) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", a.getId());
        m.put("success", a.isSuccess());
        m.put("ip_address", a.getIpAddress());
        m.put("device_type", a.getDeviceType());
        m.put("browser", a.getBrowser());
        m.put("os", a.getOs());
        m.put("country_name", a.getCountryName());
        m.put("city", a.getCity());
        m.put("failure_reason", a.getFailureReason());
        m.put("attempted_at", a.getAttemptedAt());
        return m;
    }

    private static Map<String, Object> visitSummary(PageVisit v) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", v.getId());
        m.put("page_path", v.getPagePath());
        m.put("page_title", v.getPageTitle());
        m.put("entered_at", v.getEnteredAt());
        m.put("left_at", v.getLeftAt());
        m.put("duration_seconds", v.getDurationSeconds());
        return m;
    }

    private static String nullTo(String value, String fallback) {
        return (value == null || value.isBlank()) ? fallback : value;
    }

    private static Boolean asBooleanOrNull(Object v) {
        if (v instanceof Boolean b) {
            return b;
        }
        return null;
    }

    private static UUID asUuid(Object v) {
        String s = asString(v);
        if (s == null || s.isBlank() || "null".equals(s)) {
            return null;
        }
        try {
            return UUID.fromString(s.trim());
        } catch (IllegalArgumentException e) {
            throw ApiException.badRequest("Malformed identifier: " + s);
        }
    }

    private static String asString(Object v) {
        return v == null ? null : String.valueOf(v);
    }

    /**
     * A submitted field, trimmed, with blank treated as absent.
     *
     * <p>A form posts "" for a field the administrator left alone, and "" is not the
     * same request as omitting it — without this, clearing a box would try to write an
     * empty string into a Postgres enum column.
     */
    private static String trimmed(Object v) {
        String s = asString(v);
        if (s == null) {
            return null;
        }
        s = s.trim();
        return s.isEmpty() || "null".equals(s) ? null : s;
    }

    private static void require(String value, String field) {
        if (value == null) {
            throw ApiException.badRequest(field + " is required");
        }
    }

    private static String blankToNull(String v) {
        return (v == null || v.isBlank()) ? null : v;
    }
}
