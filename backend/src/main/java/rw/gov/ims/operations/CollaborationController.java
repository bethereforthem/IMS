package rw.gov.ims.operations;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import rw.gov.ims.common.ErrorResponse;
import rw.gov.ims.intel.MissingTable;
import rw.gov.ims.operations.CollabModels.Candidate;
import rw.gov.ims.operations.CollabModels.CreateLinkRequest;
import rw.gov.ims.operations.CollabModels.CreatedLink;
import rw.gov.ims.operations.CollabModels.InviteRequest;
import rw.gov.ims.operations.CollabModels.JoinRequest;
import rw.gov.ims.operations.CollabModels.JoinResult;
import rw.gov.ims.operations.CollabModels.MyInvitation;
import rw.gov.ims.operations.CollabModels.Presence;
import rw.gov.ims.operations.CollabModels.PresenceRequest;
import rw.gov.ims.operations.CollabModels.RoleRequest;
import rw.gov.ims.operations.CollabModels.Sharing;
import rw.gov.ims.operations.OpsModels.Plan;
import rw.gov.ims.security.AuthPayload;

import java.util.List;
import java.util.UUID;

/**
 * Sharing an operation plan and working on it together: collaborators,
 * invitations, share links with an access key, and live presence.
 *
 * <p>Every endpoint needs a signed-in user. A share link is useless without an
 * account that has the role and clearance for the plan. Who may manage sharing
 * is the service's rule (see {@link OperationAccess#canManageSharing}).
 */
@RestController
@RequestMapping("/api/v1/operations")
@Tag(name = "Operations collaboration", description = "Share links, invitations, collaborators and live presence.")
public class CollaborationController {

    private static final Logger log = LoggerFactory.getLogger(CollaborationController.class);

    private final CollaborationService service;
    private final OperationService operations;

    public CollaborationController(CollaborationService service, OperationService operations) {
        this.service = service;
        this.operations = operations;
    }

    // ------------------------------------------------------------------
    // The caller's own invitations, and joining by link
    // ------------------------------------------------------------------

    @GetMapping("/invitations")
    @PreAuthorize("hasAuthority('ops:read')")
    @Operation(summary = "My open invitations", description = "Invitations to plans addressed to the caller.")
    public List<MyInvitation> myInvitations(@AuthenticationPrincipal AuthPayload user) {
        return service.myInvitations(user);
    }

    @PostMapping("/invitations/{inviteId}/accept")
    @PreAuthorize("hasAuthority('ops:read')")
    @Operation(summary = "Accept an invitation", description = "Clearance is checked again at this point.")
    public JoinResult accept(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID inviteId) {
        return service.respond(user, inviteId, true);
    }

    @PostMapping("/invitations/{inviteId}/decline")
    @PreAuthorize("hasAuthority('ops:read')")
    @Operation(summary = "Decline an invitation")
    public JoinResult decline(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID inviteId) {
        return service.respond(user, inviteId, false);
    }

    @PostMapping("/join")
    @PreAuthorize("hasAuthority('ops:read')")
    @Operation(summary = "Join a plan with a share link and its access key",
            description = """
                    Nothing about the plan is revealed until the key is right. Wrong keys lock the link for
                    15 minutes after 5 attempts and disable it after 10.""")
    public JoinResult join(@AuthenticationPrincipal AuthPayload user, @RequestBody JoinRequest request) {
        return service.join(user, request.token(), request.key());
    }

    // ------------------------------------------------------------------
    // One plan
    // ------------------------------------------------------------------

    @GetMapping("/{id}/sharing")
    @PreAuthorize("hasAuthority('ops:read')")
    @Operation(summary = "Who the plan is shared with",
            description = "Collaborators for everyone who can see the plan; invitations and links for its managers.")
    public Sharing sharing(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id) {
        return service.sharing(user, id);
    }

    @GetMapping("/{id}/sharing/candidates")
    @PreAuthorize("hasAuthority('ops:read')")
    @Operation(summary = "People who could be invited", description = "Search by name or badge, at least 2 characters.")
    public List<Candidate> candidates(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id,
                                      @RequestParam(name = "q", required = false) String query) {
        return service.candidates(user, id, query);
    }

    @PostMapping("/{id}/invitations")
    @PreAuthorize("hasAuthority('ops:read')")
    @Operation(summary = "Invite someone", description = "`role` is VIEWER or EDITOR. Invitations expire after 7 days.")
    public Sharing invite(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id,
                          @RequestBody InviteRequest request) {
        return service.invite(user, id, request);
    }

    @DeleteMapping("/{id}/invitations/{inviteId}")
    @PreAuthorize("hasAuthority('ops:read')")
    @Operation(summary = "Withdraw an invitation")
    public Sharing revokeInvitation(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id,
                                    @PathVariable UUID inviteId) {
        return service.revokeInvitation(user, id, inviteId);
    }

    @PostMapping("/{id}/links")
    @PreAuthorize("hasAuthority('ops:read')")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Create a share link",
            description = "Returns the link token and access key ONCE. Only their digests are stored.")
    public CreatedLink createLink(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id,
                                  @RequestBody CreateLinkRequest request) {
        return service.createLink(user, id, request);
    }

    @DeleteMapping("/{id}/links/{linkId}")
    @PreAuthorize("hasAuthority('ops:read')")
    @Operation(summary = "Revoke a share link")
    public Sharing revokeLink(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id,
                              @PathVariable UUID linkId) {
        return service.revokeLink(user, id, linkId);
    }

    @PatchMapping("/{id}/collaborators/{userId}")
    @PreAuthorize("hasAuthority('ops:read')")
    @Operation(summary = "Change a collaborator's role")
    public Sharing setRole(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id,
                           @PathVariable UUID userId, @RequestBody RoleRequest request) {
        return service.setRole(user, id, userId, request.role());
    }

    @DeleteMapping("/{id}/collaborators/{userId}")
    @PreAuthorize("hasAuthority('ops:read')")
    @Operation(summary = "Remove a collaborator, or leave a plan",
            description = "Pass your own id to leave. Returns 204 when you left.")
    public ResponseEntity<Sharing> remove(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id,
                                          @PathVariable UUID userId) {
        Sharing after = service.remove(user, id, userId);
        return after == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(after);
    }

    @PostMapping("/{id}/presence")
    @PreAuthorize("hasAuthority('ops:read')")
    @Operation(summary = "Heartbeat from an open plan",
            description = "Send every few seconds with the cursor position. Returns who else is in the plan and "
                    + "the current plan version.")
    public Presence presence(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id,
                             @RequestBody(required = false) PresenceRequest request) {
        return service.beat(user, id, request);
    }

    @GetMapping("/{id}/live")
    @PreAuthorize("hasAuthority('ops:read')")
    @Operation(summary = "The plan again, after someone else changed it",
            description = "Same content as GET /{id}, without writing another view event to the audit log.")
    public Plan live(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id) {
        return operations.planLive(user, id);
    }

    @ExceptionHandler(DataAccessException.class)
    public ResponseEntity<ErrorResponse> dataAccess(DataAccessException e) {
        if (MissingTable.is(e)) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).body(ErrorResponse.of(
                    "Plan sharing is not installed on this database yet. "
                            + "Apply database/migrations/20261207_operation_collaboration.sql."));
        }
        log.error("[operations] collaboration database error", e);
        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                .body(ErrorResponse.of("Internal server error"));
    }
}
