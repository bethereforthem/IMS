package rw.gov.ims.operations;

import com.fasterxml.jackson.annotation.JsonProperty;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/** Request and response shapes for sharing and collaborating on an operation plan. */
public final class CollabModels {

    private CollabModels() {
    }

    // ------------------------------------------------------------------
    // Responses
    // ------------------------------------------------------------------

    public record Collaborator(
            @JsonProperty("user_id") UUID userId,
            @JsonProperty("full_name") String fullName,
            @JsonProperty("badge_number") String badgeNumber,
            String institution,
            String role,
            /* INVITE or LINK. */
            String via,
            @JsonProperty("added_at") OffsetDateTime addedAt,
            @JsonProperty("added_by_name") String addedByName) {
    }

    public record Invitation(
            UUID id,
            @JsonProperty("operation_id") UUID operationId,
            @JsonProperty("invitee_id") UUID inviteeId,
            @JsonProperty("invitee_name") String inviteeName,
            @JsonProperty("invitee_badge") String inviteeBadge,
            @JsonProperty("invitee_institution") String inviteeInstitution,
            String role,
            String message,
            String status,
            @JsonProperty("invited_by") UUID invitedBy,
            @JsonProperty("invited_by_name") String invitedByName,
            @JsonProperty("created_at") OffsetDateTime createdAt,
            @JsonProperty("expires_at") OffsetDateTime expiresAt) {
    }

    /** An invitation as its recipient sees it, with enough of the plan to decide. */
    public record MyInvitation(
            UUID id,
            @JsonProperty("operation_id") UUID operationId,
            @JsonProperty("code_name") String codeName,
            @JsonProperty("op_type") String opType,
            @JsonProperty("op_status") String opStatus,
            @JsonProperty("lead_institution") String leadInstitution,
            String classification,
            String role,
            String message,
            @JsonProperty("invited_by_name") String invitedByName,
            @JsonProperty("invited_by_institution") String invitedByInstitution,
            @JsonProperty("created_at") OffsetDateTime createdAt,
            @JsonProperty("expires_at") OffsetDateTime expiresAt) {
    }

    /** A share link without its secrets. */
    public record ShareLink(
            UUID id,
            String role,
            String label,
            @JsonProperty("max_uses") int maxUses,
            @JsonProperty("use_count") int useCount,
            @JsonProperty("expires_at") OffsetDateTime expiresAt,
            @JsonProperty("created_at") OffsetDateTime createdAt,
            @JsonProperty("created_by_name") String createdByName,
            @JsonProperty("last_used_at") OffsetDateTime lastUsedAt,
            /* Set while the link is locked after too many wrong keys. */
            @JsonProperty("locked_until") OffsetDateTime lockedUntil) {
    }

    /**
     * Returned once, when a link is made. The token and key exist nowhere else: the
     * server keeps only their digests.
     */
    public record CreatedLink(ShareLink link, String token, String key) {
    }

    public record Sharing(
            List<Collaborator> collaborators,
            /* Pending invitations and active links: only for those who manage sharing. */
            List<Invitation> invitations,
            List<ShareLink> links,
            @JsonProperty("can_manage") boolean canManage) {
    }

    /** Someone who could be invited, and whether they can be. */
    public record Candidate(
            @JsonProperty("user_id") UUID userId,
            @JsonProperty("full_name") String fullName,
            @JsonProperty("badge_number") String badgeNumber,
            String institution,
            boolean eligible,
            /* Their role allows drawing on a plan, so they can be an EDITOR. */
            @JsonProperty("can_edit") boolean canEdit,
            /* Why not, when not eligible. */
            String reason) {
    }

    public record JoinResult(@JsonProperty("operation_id") UUID operationId, String role) {
    }

    /** One person currently in the plan. */
    public record Peer(
            @JsonProperty("user_id") UUID userId,
            @JsonProperty("full_name") String fullName,
            String institution,
            Double lat,
            Double lng,
            @JsonProperty("selected_id") UUID selectedId,
            @JsonProperty("last_seen") OffsetDateTime lastSeen) {
    }

    public record Presence(@JsonProperty("plan_version") int planVersion, List<Peer> peers) {
    }

    // ------------------------------------------------------------------
    // Requests
    // ------------------------------------------------------------------

    public record InviteRequest(@JsonProperty("user_id") UUID userId, String role, String message) {
    }

    public record CreateLinkRequest(
            String role,
            String label,
            @JsonProperty("expires_in_hours") Integer expiresInHours,
            @JsonProperty("max_uses") Integer maxUses) {
    }

    public record JoinRequest(String token, String key) {
    }

    public record RoleRequest(String role) {
    }

    public record PresenceRequest(Double lat, Double lng, @JsonProperty("selected_id") UUID selectedId) {
    }
}
