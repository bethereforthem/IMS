package rw.gov.ims.operations;

import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.operations.CollabModels.Candidate;
import rw.gov.ims.operations.CollabModels.CreateLinkRequest;
import rw.gov.ims.operations.CollabModels.CreatedLink;
import rw.gov.ims.operations.CollabModels.Invitation;
import rw.gov.ims.operations.CollabModels.InviteRequest;
import rw.gov.ims.operations.CollabModels.JoinResult;
import rw.gov.ims.operations.CollabModels.MyInvitation;
import rw.gov.ims.operations.CollabModels.Presence;
import rw.gov.ims.operations.CollabModels.PresenceRequest;
import rw.gov.ims.operations.CollabModels.Sharing;
import rw.gov.ims.operations.CollaborationRepository.Person;
import rw.gov.ims.operations.CollaborationRepository.StoredLink;
import rw.gov.ims.operations.OperationAccess.OpView;
import rw.gov.ims.operations.OpsLifecycle.Status;
import rw.gov.ims.operations.OpsModels.Operation;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.Rbac;
import rw.gov.ims.service.AuditService;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Sharing an operation plan with named people, and working on it together.
 *
 * <h2>Two ways in</h2>
 * <ul>
 *   <li><b>Invitation</b>: a planner picks a person; they accept or decline from
 *       their own operations list.</li>
 *   <li><b>Share link + access key</b>: a planner issues a link and, separately, a
 *       key. A signed-in user who presents both becomes a collaborator. Links
 *       expire, have a use limit, can be revoked, and lock after repeated wrong
 *       keys. Only digests of the token and key are stored.</li>
 * </ul>
 * Neither route bypasses anything: the person still needs the role permission
 * and the clearance for the plan (see {@link OperationAccess}). Every step is
 * audited under {@code OPS_INVITE*}, {@code OPS_LINK*} and {@code OPS_COLLAB*}.
 */
@Service
public class CollaborationService {

    static final int INVITE_DAYS = 7;
    static final int LOCK_AFTER_FAILURES = 5;
    static final int LOCK_MINUTES = 15;
    static final int REVOKE_AFTER_FAILURES = 10;

    /** No 0/O, 1/I/L: the key is read aloud or typed from another screen. */
    private static final char[] KEY_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789".toCharArray();
    private static final int KEY_LENGTH = 12;
    private static final Pattern TOKEN = Pattern.compile("^[A-Za-z0-9_-]{43}$");

    private final OperationRepository repo;
    private final CollaborationRepository collab;
    private final OperationService ops;
    private final PresenceRegistry presence;
    private final AuditService audit;
    private final PasswordEncoder encoder;
    private final SecureRandom random = new SecureRandom();

    public CollaborationService(OperationRepository repo, CollaborationRepository collab, OperationService ops,
                                PresenceRegistry presence, AuditService audit, PasswordEncoder encoder) {
        this.repo = repo;
        this.collab = collab;
        this.ops = ops;
        this.presence = presence;
        this.audit = audit;
        this.encoder = encoder;
    }

    private record Ctx(Operation op, OpView view) {
    }

    // ------------------------------------------------------------------
    // The share panel
    // ------------------------------------------------------------------

    public Sharing sharing(AuthPayload user, UUID id) {
        Ctx c = visible(user, id);
        boolean manage = OperationAccess.canManageSharing(user, c.view());
        return new Sharing(collab.collaborators(id),
                manage ? collab.pendingForOperation(id) : List.of(),
                manage ? collab.activeLinks(id) : List.of(),
                manage);
    }

    /** People matching a name or badge, each marked with whether they can be invited and why not. */
    public List<Candidate> candidates(AuthPayload user, UUID id, String query) {
        Ctx c = managed(user, id);
        String q = query == null ? "" : query.trim();
        if (q.length() < 2) {
            return List.of();
        }
        return collab.searchPeople(q, 20).stream()
                .filter(p -> !p.id().equals(user.userId()))
                .map(p -> {
                    String why = ineligibility(c, p);
                    return new Candidate(p.id(), p.fullName(), p.badge(), p.institution(), why == null,
                            Rbac.hasPermission(p.role(), OperationAccess.PLAN), why);
                })
                .toList();
    }

    /** Null when the person can be invited, else a reason code the client translates. */
    private static String ineligibility(Ctx c, Person p) {
        if (p.institution() != null && (p.institution().equals(c.view().leadInstitution())
                || c.view().participatingInstitutions().contains(p.institution()))) {
            return "MEMBER";
        }
        if (c.view().collaborators().containsKey(p.id())) {
            return "COLLABORATOR";
        }
        if (!Rbac.hasPermission(p.role(), OperationAccess.READ)) {
            return "ROLE";
        }
        if (Rbac.clearanceRank(p.clearance()) < Rbac.clearanceRank(c.op().classification())) {
            return "CLEARANCE";
        }
        return null;
    }

    // ------------------------------------------------------------------
    // Invitations
    // ------------------------------------------------------------------

    @Transactional
    public Sharing invite(AuthPayload user, UUID id, InviteRequest req) {
        Ctx c = managed(user, id);
        String role = role(req.role());
        if (req.userId() == null) {
            throw ApiException.badRequest("Choose who to invite.");
        }
        Person p = collab.person(req.userId())
                .orElseThrow(() -> ApiException.notFound("No such active user."));
        if (p.id().equals(user.userId())) {
            throw ApiException.badRequest("You already have access to this plan.");
        }
        String why = ineligibility(c, p);
        if (why != null) {
            throw ApiException.badRequest(switch (why) {
                case "MEMBER" -> p.fullName() + " already has access through " + p.institution() + ".";
                case "COLLABORATOR" -> p.fullName() + " is already a collaborator. Change their role instead.";
                case "ROLE" -> p.fullName() + "'s role cannot open operation plans.";
                default -> p.fullName() + "'s clearance is below this plan's classification.";
            });
        }
        if (OperationAccess.EDITOR.equals(role) && !Rbac.hasPermission(p.role(), OperationAccess.PLAN)) {
            throw ApiException.badRequest(p.fullName() + "'s role can only view plans. Invite them as a viewer.");
        }
        String message = trimTo(req.message(), 500);
        UUID inviteId = collab.upsertInvitation(id, p.id(), role, message, user.userId(),
                OffsetDateTime.now(ZoneOffset.UTC).plusDays(INVITE_DAYS));
        audit.event("OPS_INVITE", "CREATE").actor(user).target("operation", id)
                .after(Map.of("invitation_id", inviteId, "invitee_id", p.id(), "invitee", p.fullName(), "role", role))
                .classification(c.op().classification()).currentContext().save();
        return sharing(user, id);
    }

    @Transactional
    public Sharing revokeInvitation(AuthPayload user, UUID id, UUID inviteId) {
        Ctx c = managed(user, id);
        Invitation inv = collab.invitationForUpdate(inviteId)
                .filter(i -> i.operationId().equals(id) && "PENDING".equals(i.status()))
                .orElseThrow(() -> ApiException.notFound("No such open invitation."));
        collab.setInvitationStatus(inviteId, "REVOKED");
        audit.event("OPS_INVITE_REVOKE", "UPDATE").actor(user).target("operation", id)
                .after(Map.of("invitation_id", inviteId, "invitee_id", inv.inviteeId()))
                .classification(c.op().classification()).currentContext().save();
        return sharing(user, id);
    }

    /** Open invitations addressed to the caller, never one for a plan above their clearance. */
    public List<MyInvitation> myInvitations(AuthPayload user) {
        return collab.pendingForUser(user.userId()).stream()
                .filter(i -> OperationAccess.cleared(user, i.classification()))
                .toList();
    }

    @Transactional
    public JoinResult respond(AuthPayload user, UUID inviteId, boolean accept) {
        Invitation inv = collab.invitationForUpdate(inviteId)
                .filter(i -> i.inviteeId().equals(user.userId()))
                .orElseThrow(() -> ApiException.notFound("No such invitation."));
        if (!"PENDING".equals(inv.status()) || inv.expiresAt().isBefore(OffsetDateTime.now())) {
            throw new ApiException("This invitation is no longer open.", 410);
        }
        Operation op = repo.find(inv.operationId()).orElseThrow(() -> new ApiException("The plan no longer exists.", 410));
        if (!accept) {
            collab.setInvitationStatus(inviteId, "DECLINED");
            audit.event("OPS_INVITE_DECLINE", "UPDATE").actor(user).target("operation", op.id())
                    .after(Map.of("invitation_id", inviteId)).classification(op.classification())
                    .currentContext().save();
            return new JoinResult(op.id(), null);
        }
        if (Status.ARCHIVED.name().equals(op.status())) {
            throw new ApiException("The plan has been archived.", 410);
        }
        requireEligible(user, op);
        String role = effectiveRole(user, inv.role());
        collab.addCollaborator(op.id(), user.userId(), role, "INVITE", null, inv.invitedBy());
        collab.setInvitationStatus(inviteId, "ACCEPTED");
        audit.event("OPS_INVITE_ACCEPT", "UPDATE").actor(user).target("operation", op.id())
                .after(Map.of("invitation_id", inviteId, "role", role)).classification(op.classification())
                .currentContext().save();
        return new JoinResult(op.id(), role);
    }

    // ------------------------------------------------------------------
    // Share links
    // ------------------------------------------------------------------

    @Transactional
    public CreatedLink createLink(AuthPayload user, UUID id, CreateLinkRequest req) {
        Ctx c = managed(user, id);
        String role = role(req.role());
        int hours = req.expiresInHours() == null ? 24 : req.expiresInHours();
        if (hours < 1 || hours > 720) {
            throw ApiException.badRequest("A link lasts between 1 hour and 30 days.");
        }
        int maxUses = req.maxUses() == null ? 5 : req.maxUses();
        if (maxUses < 1 || maxUses > 100) {
            throw ApiException.badRequest("A link can be used between 1 and 100 times.");
        }
        byte[] raw = new byte[32];
        random.nextBytes(raw);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
        String key = newKey();

        UUID linkId = UUID.randomUUID();
        OffsetDateTime expires = OffsetDateTime.now(ZoneOffset.UTC).plusHours(hours);
        collab.insertLink(linkId, id, sha256(token), encoder.encode(normalizeKey(key)), role,
                trimTo(req.label(), 80), maxUses, expires, user.userId());
        // The secrets are not audited: the audit log is readable by more people than the plan.
        audit.event("OPS_LINK_CREATE", "CREATE").actor(user).target("operation", id)
                .after(Map.of("link_id", linkId, "role", role, "expires_at", expires.toString(), "max_uses", maxUses))
                .classification(c.op().classification()).currentContext().save();
        return new CreatedLink(collab.link(linkId).orElseThrow(), token, key);
    }

    @Transactional
    public Sharing revokeLink(AuthPayload user, UUID id, UUID linkId) {
        Ctx c = managed(user, id);
        if (collab.revokeLink(id, linkId, user.userId()) == 0) {
            throw ApiException.notFound("No such active link.");
        }
        audit.event("OPS_LINK_REVOKE", "UPDATE").actor(user).target("operation", id)
                .after(Map.of("link_id", linkId)).classification(c.op().classification()).currentContext().save();
        return sharing(user, id);
    }

    /**
     * Redeem a link and its key. A wrong key is counted even though the call fails,
     * so the transaction must not roll that back.
     */
    @Transactional(noRollbackFor = ApiException.class)
    public JoinResult join(AuthPayload user, String token, String key) {
        if (token == null || !TOKEN.matcher(token).matches()) {
            throw ApiException.notFound("This link is not valid.");
        }
        StoredLink link = collab.linkByTokenForUpdate(sha256(token)).orElse(null);
        if (link == null) {
            audit.event("OPS_LINK_DENIED", "READ").actor(user).after(Map.of("reason", "unknown_link"))
                    .currentContext().save();
            throw ApiException.notFound("This link is not valid.");
        }
        OffsetDateTime now = OffsetDateTime.now();
        if (link.revokedAt() != null || link.expiresAt().isBefore(now) || link.useCount() >= link.maxUses()) {
            throw new ApiException("This link has expired or been revoked. Ask for a new one.", 410);
        }
        if (link.lockedUntil() != null && link.lockedUntil().isAfter(now)) {
            throw new ApiException("Too many wrong keys were entered for this link. Try again later.", 429);
        }

        String given = normalizeKey(key);
        if (given.isEmpty() || !encoder.matches(given, link.keyHash())) {
            int failures = link.failedAttempts() + 1;
            boolean revoke = failures >= REVOKE_AFTER_FAILURES;
            OffsetDateTime lock = failures % LOCK_AFTER_FAILURES == 0 ? now.plusMinutes(LOCK_MINUTES) : null;
            collab.recordFailure(link.id(), failures, lock, revoke);
            audit.event("OPS_LINK_BAD_KEY", "READ").actor(user).target("operation", link.operationId())
                    .after(Map.of("link_id", link.id(), "failed_attempts", failures, "revoked", revoke))
                    .currentContext().save();
            if (revoke) {
                throw new ApiException("Too many wrong keys. This link has been disabled.", 410);
            }
            throw ApiException.forbidden("The access key is not correct.");
        }

        Operation op = repo.find(link.operationId())
                .orElseThrow(() -> new ApiException("The plan no longer exists.", 410));
        if (Status.ARCHIVED.name().equals(op.status())) {
            throw new ApiException("The plan has been archived.", 410);
        }
        OpView view = ops.view(op);
        requireEligible(user, op);

        if (OperationAccess.isMember(user, view)) {
            return new JoinResult(op.id(), "MEMBER");
        }
        String existing = OperationAccess.collaboratorRole(user, view);
        String role = effectiveRole(user, link.role());
        if (existing != null && (OperationAccess.EDITOR.equals(existing) || OperationAccess.VIEWER.equals(role))) {
            return new JoinResult(op.id(), existing);
        }
        collab.addCollaborator(op.id(), user.userId(), role, "LINK", link.id(), null);
        collab.recordUse(link.id());
        audit.event("OPS_LINK_JOIN", "UPDATE").actor(user).target("operation", op.id())
                .after(Map.of("link_id", link.id(), "role", role)).classification(op.classification())
                .currentContext().save();
        return new JoinResult(op.id(), role);
    }

    // ------------------------------------------------------------------
    // Collaborators
    // ------------------------------------------------------------------

    @Transactional
    public Sharing setRole(AuthPayload user, UUID id, UUID target, String roleIn) {
        Ctx c = managed(user, id);
        String role = role(roleIn);
        if (OperationAccess.EDITOR.equals(role)) {
            Person p = collab.person(target).orElseThrow(() -> ApiException.notFound("No such active user."));
            if (!Rbac.hasPermission(p.role(), OperationAccess.PLAN)) {
                throw ApiException.badRequest(p.fullName() + "'s role can only view plans.");
            }
        }
        String before = c.view().collaborators().get(target);
        if (before == null || collab.setRole(id, target, role) == 0) {
            throw ApiException.notFound("No such collaborator.");
        }
        audit.event("OPS_COLLAB_ROLE", "UPDATE").actor(user).target("operation", id)
                .before(Map.of("user_id", target, "role", before)).after(Map.of("user_id", target, "role", role))
                .classification(c.op().classification()).currentContext().save();
        return sharing(user, id);
    }

    /** A manager removes someone, or a collaborator leaves. Returns null when the caller left. */
    @Transactional
    public Sharing remove(AuthPayload user, UUID id, UUID target) {
        boolean leaving = target.equals(user.userId());
        Ctx c = leaving ? visible(user, id) : managed(user, id);
        if (collab.removeCollaborator(id, target) == 0) {
            throw ApiException.notFound("No such collaborator.");
        }
        presence.drop(id, target);
        audit.event(leaving ? "OPS_COLLAB_LEAVE" : "OPS_COLLAB_REMOVE", "DELETE").actor(user).target("operation", id)
                .before(Map.of("user_id", target, "role", c.view().collaborators().getOrDefault(target, "")))
                .classification(c.op().classification()).currentContext().save();
        return leaving ? null : sharing(user, id);
    }

    // ------------------------------------------------------------------
    // Working together
    // ------------------------------------------------------------------

    /**
     * Heartbeat from an open plan. Returns who else is in it and the current plan
     * version, so a browser knows when to fetch someone else's change. Not audited:
     * it fires every few seconds, and the open itself was.
     */
    public Presence beat(AuthPayload user, UUID id, PresenceRequest req) {
        Operation op = repo.find(id).orElse(null);
        if (op == null || !OperationAccess.canSee(user, ops.view(op))) {
            presence.drop(id, user.userId());
            throw ApiException.notFound("No such operation");
        }
        Double lat = req == null ? null : req.lat();
        Double lng = req == null ? null : req.lng();
        if (lat == null || lng == null || Math.abs(lat) > 90 || Math.abs(lng) > 180
                || !Double.isFinite(lat) || !Double.isFinite(lng)) {
            lat = null;
            lng = null;
        }
        presence.beat(id, user, lat, lng, req == null ? null : req.selectedId());
        return new Presence(op.planVersion(), presence.peers(id, user.userId()));
    }

    // ------------------------------------------------------------------
    // Internals
    // ------------------------------------------------------------------

    private Ctx visible(AuthPayload user, UUID id) {
        Operation op = repo.find(id).orElseThrow(() -> ApiException.notFound("No such operation"));
        OpView view = ops.view(op);
        if (!OperationAccess.canSee(user, view)) {
            audit.event("OPS_ACCESS_DENIED", "READ").actor(user).target("operation", id)
                    .classification(op.classification()).currentContext().save();
            throw ApiException.notFound("No such operation");
        }
        return new Ctx(op, view);
    }

    private Ctx managed(AuthPayload user, UUID id) {
        Ctx c = visible(user, id);
        if (!OperationAccess.canManageSharing(user, c.view())) {
            throw ApiException.forbidden("Only the lead institution's planners or the commander can share this plan.");
        }
        return c;
    }

    /** The joiner must be able to read the plan in their own right: role, institution on file, clearance. */
    private void requireEligible(AuthPayload user, Operation op) {
        if (!user.can(OperationAccess.READ)) {
            throw ApiException.forbidden("Your role cannot open operation plans.");
        }
        if (user.institution() == null) {
            throw ApiException.forbidden("Your account has no institution on file.");
        }
        if (!OperationAccess.cleared(user, op.classification())) {
            audit.event("OPS_ACCESS_DENIED", "READ").actor(user).target("operation", op.id())
                    .after(Map.of("reason", "clearance")).classification(op.classification())
                    .currentContext().save();
            throw ApiException.forbidden("Your clearance is below this plan's classification.");
        }
    }

    /** An editor grant to someone whose role cannot draw becomes a viewer grant. */
    private static String effectiveRole(AuthPayload user, String role) {
        return OperationAccess.EDITOR.equals(role) && !user.can(OperationAccess.PLAN) ? OperationAccess.VIEWER : role;
    }

    private static String role(String role) {
        String r = role == null ? OperationAccess.VIEWER : role.trim().toUpperCase();
        if (!OperationAccess.VIEWER.equals(r) && !OperationAccess.EDITOR.equals(r)) {
            throw ApiException.badRequest("Role must be VIEWER or EDITOR.");
        }
        return r;
    }

    private String newKey() {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < KEY_LENGTH; i++) {
            if (i > 0 && i % 4 == 0) {
                sb.append('-');
            }
            sb.append(KEY_ALPHABET[random.nextInt(KEY_ALPHABET.length)]);
        }
        return sb.toString();
    }

    /** Case, spaces and dashes do not matter when a key is typed back in. */
    static String normalizeKey(String key) {
        return key == null ? "" : key.toUpperCase().replaceAll("[^A-Z0-9]", "");
    }

    static String sha256(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String trimTo(String value, int max) {
        if (value == null || value.isBlank()) {
            return null;
        }
        String v = value.trim();
        return v.length() > max ? v.substring(0, max) : v;
    }
}
