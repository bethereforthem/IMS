package rw.gov.ims.operations;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;
import rw.gov.ims.operations.CollabModels.Collaborator;
import rw.gov.ims.operations.CollabModels.Invitation;
import rw.gov.ims.operations.CollabModels.MyInvitation;
import rw.gov.ims.operations.CollabModels.ShareLink;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Plain JDBC over the collaboration tables (20261207_operation_collaboration.sql):
 * named collaborators, invitations and share links.
 */
@Repository
public class CollaborationRepository {

    private final JdbcTemplate jdbc;

    public CollaborationRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    // ------------------------------------------------------------------
    // Collaborators
    // ------------------------------------------------------------------

    /** User id to role, for the access rules. */
    public Map<UUID, String> roles(UUID operationId) {
        Map<UUID, String> out = new HashMap<>();
        jdbc.query("SELECT user_id, role FROM public.operation_collaborators WHERE operation_id = ?",
                rs -> {
                    out.put(uuid(rs, "user_id"), rs.getString("role"));
                }, operationId);
        return out;
    }

    /** Operation id to role, for the plans one user was given in their own name. */
    public Map<UUID, String> rolesForUser(UUID userId) {
        Map<UUID, String> out = new HashMap<>();
        if (userId == null) {
            return out;
        }
        jdbc.query("SELECT operation_id, role FROM public.operation_collaborators WHERE user_id = ?",
                rs -> {
                    out.put(uuid(rs, "operation_id"), rs.getString("role"));
                }, userId);
        return out;
    }

    public List<Collaborator> collaborators(UUID operationId) {
        return jdbc.query("""
                SELECT c.user_id, u.full_name, u.badge_number, u.institution::text AS institution, c.role, c.via,
                       c.added_at, ab.full_name AS added_by_name
                  FROM public.operation_collaborators c
                  JOIN public.users u ON u.id = c.user_id
                  LEFT JOIN public.users ab ON ab.id = c.added_by
                 WHERE c.operation_id = ?
                 ORDER BY c.added_at
                """, (rs, i) -> new Collaborator(uuid(rs, "user_id"), rs.getString("full_name"),
                rs.getString("badge_number"), rs.getString("institution"), rs.getString("role"), rs.getString("via"),
                ts(rs, "added_at"), rs.getString("added_by_name")), operationId);
    }

    /**
     * Add a collaborator. An existing one is never downgraded by a link or an
     * invitation: only an explicit role change does that.
     */
    public void addCollaborator(UUID operationId, UUID userId, String role, String via, UUID linkId, UUID addedBy) {
        jdbc.update("""
                INSERT INTO public.operation_collaborators (operation_id, user_id, role, via, link_id, added_by)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT (operation_id, user_id) DO UPDATE
                   SET role = CASE WHEN EXCLUDED.role = 'EDITOR' THEN 'EDITOR'
                                   ELSE public.operation_collaborators.role END
                """, operationId, userId, role, via, linkId, addedBy);
    }

    public int setRole(UUID operationId, UUID userId, String role) {
        return jdbc.update("UPDATE public.operation_collaborators SET role = ? WHERE operation_id = ? AND user_id = ?",
                role, operationId, userId);
    }

    public int removeCollaborator(UUID operationId, UUID userId) {
        return jdbc.update("DELETE FROM public.operation_collaborators WHERE operation_id = ? AND user_id = ?",
                operationId, userId);
    }

    // ------------------------------------------------------------------
    // People
    // ------------------------------------------------------------------

    /** The fields of a user the invitation rules need. Active, unlocked users only. */
    public record Person(UUID id, String fullName, String badge, String institution, String role, String clearance) {
    }

    private final RowMapper<Person> personMapper = (rs, i) -> new Person(uuid(rs, "id"), rs.getString("full_name"),
            rs.getString("badge_number"), rs.getString("institution"), rs.getString("role"),
            rs.getString("clearance_level"));

    private static final String PERSON_SELECT = """
            SELECT u.id, u.full_name, u.badge_number, u.institution::text AS institution, u.role::text AS role,
                   u.clearance_level::text AS clearance_level
              FROM public.users u
             WHERE u.active AND NOT COALESCE(u.locked, FALSE) AND u.institution IS NOT NULL
            """;

    public Optional<Person> person(UUID userId) {
        return jdbc.query(PERSON_SELECT + " AND u.id = ?", personMapper, userId).stream().findFirst();
    }

    /** Name or badge search for the invite box. Escapes LIKE wildcards in the query. */
    public List<Person> searchPeople(String query, int limit) {
        String q = "%" + query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
        return jdbc.query(PERSON_SELECT + """
                 AND (u.full_name ILIKE ? OR u.badge_number ILIKE ?)
                 ORDER BY u.full_name LIMIT ?
                """, personMapper, q, q, limit);
    }

    // ------------------------------------------------------------------
    // Invitations
    // ------------------------------------------------------------------

    private static final String INVITE_SELECT = """
            SELECT iv.id, iv.operation_id, iv.invitee_id, u.full_name AS invitee_name, u.badge_number AS invitee_badge,
                   u.institution::text AS invitee_institution, iv.role, iv.message, iv.status,
                   iv.invited_by, ib.full_name AS invited_by_name, iv.created_at, iv.expires_at
              FROM public.operation_invitations iv
              JOIN public.users u ON u.id = iv.invitee_id
              JOIN public.users ib ON ib.id = iv.invited_by
            """;

    private final RowMapper<Invitation> inviteMapper = (rs, i) -> new Invitation(uuid(rs, "id"),
            uuid(rs, "operation_id"), uuid(rs, "invitee_id"), rs.getString("invitee_name"),
            rs.getString("invitee_badge"), rs.getString("invitee_institution"), rs.getString("role"),
            rs.getString("message"), rs.getString("status"), uuid(rs, "invited_by"), rs.getString("invited_by_name"),
            ts(rs, "created_at"), ts(rs, "expires_at"));

    /** Replace any open invitation to the same person with this one. */
    public UUID upsertInvitation(UUID operationId, UUID inviteeId, String role, String message, UUID invitedBy,
                                 OffsetDateTime expiresAt) {
        jdbc.update("""
                UPDATE public.operation_invitations SET status = 'REVOKED', responded_at = NOW()
                 WHERE operation_id = ? AND invitee_id = ? AND status = 'PENDING'
                """, operationId, inviteeId);
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO public.operation_invitations (id, operation_id, invitee_id, role, message, invited_by, expires_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """, id, operationId, inviteeId, role, message, invitedBy, expiresAt);
        return id;
    }

    public List<Invitation> pendingForOperation(UUID operationId) {
        return jdbc.query(INVITE_SELECT + """
                 WHERE iv.operation_id = ? AND iv.status = 'PENDING' AND iv.expires_at > NOW()
                 ORDER BY iv.created_at DESC
                """, inviteMapper, operationId);
    }

    public Optional<Invitation> invitation(UUID id) {
        return jdbc.query(INVITE_SELECT + " WHERE iv.id = ?", inviteMapper, id).stream().findFirst();
    }

    /** Lock an invitation while it is answered, so it is accepted at most once. */
    public Optional<Invitation> invitationForUpdate(UUID id) {
        jdbc.query("SELECT id FROM public.operation_invitations WHERE id = ? FOR UPDATE", rs -> { }, id);
        return invitation(id);
    }

    public void setInvitationStatus(UUID id, String status) {
        jdbc.update("UPDATE public.operation_invitations SET status = ?, responded_at = NOW() WHERE id = ?",
                status, id);
    }

    /** Open invitations addressed to one user, with enough of the plan to decide. */
    public List<MyInvitation> pendingForUser(UUID userId) {
        return jdbc.query("""
                SELECT iv.id, iv.operation_id, o.code_name, o.op_type, o.status AS op_status,
                       o.lead_institution::text AS lead_institution, o.classification::text AS classification,
                       iv.role, iv.message, ib.full_name AS invited_by_name, ib.institution::text AS invited_by_institution,
                       iv.created_at, iv.expires_at
                  FROM public.operation_invitations iv
                  JOIN public.operations o ON o.id = iv.operation_id
                  JOIN public.users ib ON ib.id = iv.invited_by
                 WHERE iv.invitee_id = ? AND iv.status = 'PENDING' AND iv.expires_at > NOW()
                   AND o.status <> 'ARCHIVED'
                 ORDER BY iv.created_at DESC
                """, (rs, i) -> new MyInvitation(uuid(rs, "id"), uuid(rs, "operation_id"), rs.getString("code_name"),
                rs.getString("op_type"), rs.getString("op_status"), rs.getString("lead_institution"),
                rs.getString("classification"), rs.getString("role"), rs.getString("message"),
                rs.getString("invited_by_name"), rs.getString("invited_by_institution"), ts(rs, "created_at"),
                ts(rs, "expires_at")), userId);
    }

    // ------------------------------------------------------------------
    // Share links
    // ------------------------------------------------------------------

    /** A link row as the redemption check needs it, secrets included. Never returned to a client. */
    public record StoredLink(UUID id, UUID operationId, String keyHash, String role, int maxUses, int useCount,
                             int failedAttempts, OffsetDateTime lockedUntil, OffsetDateTime expiresAt,
                             OffsetDateTime revokedAt) {
    }

    private static final String LINK_COLS = """
            SELECT l.id, l.operation_id, l.role, l.label, l.max_uses, l.use_count, l.failed_attempts, l.locked_until,
                   l.expires_at, l.created_at, l.revoked_at, l.last_used_at, cb.full_name AS created_by_name
              FROM public.operation_share_links l JOIN public.users cb ON cb.id = l.created_by
            """;

    private final RowMapper<ShareLink> linkMapper = (rs, i) -> new ShareLink(uuid(rs, "id"), rs.getString("role"),
            rs.getString("label"), rs.getInt("max_uses"), rs.getInt("use_count"), ts(rs, "expires_at"),
            ts(rs, "created_at"), rs.getString("created_by_name"), ts(rs, "last_used_at"),
            ts(rs, "locked_until"));

    public void insertLink(UUID id, UUID operationId, String tokenHash, String keyHash, String role, String label,
                           int maxUses, OffsetDateTime expiresAt, UUID createdBy) {
        jdbc.update("""
                INSERT INTO public.operation_share_links (id, operation_id, token_hash, key_hash, role, label, max_uses,
                    expires_at, created_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, id, operationId, tokenHash, keyHash, role, label, maxUses, expiresAt, createdBy);
    }

    public Optional<ShareLink> link(UUID id) {
        return jdbc.query(LINK_COLS + " WHERE l.id = ?", linkMapper, id).stream().findFirst();
    }

    /** Links that can still be used, for the share panel. */
    public List<ShareLink> activeLinks(UUID operationId) {
        return jdbc.query(LINK_COLS + """
                 WHERE l.operation_id = ? AND l.revoked_at IS NULL AND l.expires_at > NOW() AND l.use_count < l.max_uses
                 ORDER BY l.created_at DESC
                """, linkMapper, operationId);
    }

    /** Find a link by its token digest and lock the row for the redemption. */
    public Optional<StoredLink> linkByTokenForUpdate(String tokenHash) {
        return jdbc.query("""
                SELECT id, operation_id, key_hash, role, max_uses, use_count, failed_attempts, locked_until, expires_at,
                       revoked_at
                  FROM public.operation_share_links WHERE token_hash = ? FOR UPDATE
                """, (rs, i) -> new StoredLink(uuid(rs, "id"), uuid(rs, "operation_id"), rs.getString("key_hash"),
                rs.getString("role"), rs.getInt("max_uses"), rs.getInt("use_count"), rs.getInt("failed_attempts"),
                ts(rs, "locked_until"), ts(rs, "expires_at"), ts(rs, "revoked_at")), tokenHash).stream().findFirst();
    }

    public void recordFailure(UUID linkId, int failedAttempts, OffsetDateTime lockedUntil, boolean revoke) {
        jdbc.update("""
                UPDATE public.operation_share_links
                   SET failed_attempts = ?, locked_until = ?, revoked_at = CASE WHEN ? THEN NOW() ELSE revoked_at END
                 WHERE id = ?
                """, failedAttempts, lockedUntil, revoke, linkId);
    }

    public void recordUse(UUID linkId) {
        jdbc.update("""
                UPDATE public.operation_share_links
                   SET use_count = use_count + 1, failed_attempts = 0, locked_until = NULL, last_used_at = NOW()
                 WHERE id = ?
                """, linkId);
    }

    public int revokeLink(UUID operationId, UUID linkId, UUID by) {
        return jdbc.update("""
                UPDATE public.operation_share_links SET revoked_at = NOW(), revoked_by = ?
                 WHERE id = ? AND operation_id = ? AND revoked_at IS NULL
                """, by, linkId, operationId);
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    private static UUID uuid(ResultSet rs, String col) throws SQLException {
        return rs.getObject(col, UUID.class);
    }

    private static OffsetDateTime ts(ResultSet rs, String col) throws SQLException {
        return rs.getObject(col, OffsetDateTime.class);
    }
}
