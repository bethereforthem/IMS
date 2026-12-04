package rw.gov.ims.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.AccountDelegationService;
import rw.gov.ims.service.AdminService;
import rw.gov.ims.service.BackupService;
import rw.gov.ims.service.EstateStatisticsService;
import rw.gov.ims.service.auth.PasswordResetRequestService;

import java.util.Map;
import java.util.UUID;

/**
 * The administration portal.
 *
 * <p>One rule runs through the whole surface: any change that reduces what an account
 * may do revokes its live sessions immediately, rather than waiting for the token to
 * expire. Disable, lock, reset, demote and lockdown all behave that way.
 */
@RestController
@RequestMapping("/api/v1/admin")
@Tag(name = "Administration", description = "Accounts, sessions, system controls, incidents and estate health.")
public class AdminController {

    private final AdminService service;
    private final AccountDelegationService delegation;
    private final BackupService backup;
    private final EstateStatisticsService statisticsService;
    private final PasswordResetRequestService resetRequests;

    public AdminController(AdminService service, AccountDelegationService delegation,
                           BackupService backup,
                           EstateStatisticsService statisticsService,
                           PasswordResetRequestService resetRequests) {
        this.service = service;
        this.delegation = delegation;
        this.backup = backup;
        this.statisticsService = statisticsService;
        this.resetRequests = resetRequests;
    }

    // ------------------------------------------------------------------
    // Password reset requests
    // ------------------------------------------------------------------

    @GetMapping("/password-reset-requests")
    @PreAuthorize("hasAuthority('admin:users')")
    @Operation(summary = "The forgotten-password queue",
            description = """
                    Requests filed from the sign-in screen by people who say they are locked
                    out. **Every field except the server's own findings is self-reported by
                    someone the system could not identify** — the queue exists so a human can
                    check a claim, not because any of it is known to be true.

                    `badge_on_record` and `email_matches_file` are what the server
                    established, and are the two things the requester could neither fake nor
                    see. A request whose badge is real but whose e-mail differs from the
                    address on file is what an account takeover attempt looks like.

                    Reading this queue changes nothing. Resetting a credential is
                    `POST /admin/users/{id}/reset`, deliberately a separate act.""")
    @ApiResponses(@ApiResponse(responseCode = "200", description = "The queue, oldest first"))
    public PasswordResetRequestService.RequestList passwordResetRequests(
            @RequestParam(name = "include_reviewed", defaultValue = "false") boolean includeReviewed) {
        return resetRequests.list(includeReviewed);
    }

    @PatchMapping("/password-reset-requests/{id}")
    @PreAuthorize("hasAuthority('admin:users')")
    @Operation(summary = "Close a forgotten-password request",
            description = """
                    Takes `status` of `HANDLED` or `DISMISSED`, and an optional `note`.

                    **Neither value changes a password.** `HANDLED` records that an
                    administrator dealt with the person; the credential itself is reset
                    through `POST /admin/users/{id}/reset`, which is separately audited.
                    Keeping the two apart is what stops this queue from implying a
                    credential change that never happened — and lets "I rang them and it was
                    not them" be recorded as what it is rather than as a success.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Closed"),
            @ApiResponse(responseCode = "400", description = "Unknown status, or the request was already reviewed"),
            @ApiResponse(responseCode = "404", description = "No such request")
    })
    public Map<String, Object> reviewPasswordResetRequest(@AuthenticationPrincipal AuthPayload actor,
                                                          @PathVariable UUID id,
                                                          @RequestBody Map<String, String> body,
                                                          HttpServletRequest http) {
        return resetRequests.review(actor, id, body.get("status"), body.get("note"),
                RequestContext.from(http));
    }

    // ------------------------------------------------------------------
    // Accounts
    // ------------------------------------------------------------------

    @GetMapping("/users")
    @PreAuthorize("hasAuthority('admin:users') or hasAuthority('admin:users:own_institution')")
    @Operation(summary = "List accounts", description = "Newest first. Password hashes are never returned.")
    @ApiResponses({@ApiResponse(responseCode = "200", description = "All accounts")})
    public AdminService.UserList users(@AuthenticationPrincipal AuthPayload actor) {
        return service.listUsers(actor);
    }

    @PostMapping("/users")
    @PreAuthorize("hasAuthority('admin:users') or hasAuthority('admin:users:own_institution')")
    @Operation(summary = "Open a new account",
            description = """
                    Takes `full_name`, `badge_number`, `email`, `role` and
                    `clearance_level`, plus optional `phone`, `institution` and
                    `password`.

                    The role decides the institution — pass `institution` only to have it
                    checked, not to override it. A role belonging to another service is
                    rejected rather than quietly refiled.

                    Omit `password` and the account is opened with the standard temporary
                    password, which the new operator is e-mailed along with their badge
                    number and instructions to replace it. `email` is therefore how the
                    operator receives their credentials, not merely a contact detail.

                    The reply carries `email_sent`. False means the account exists but the
                    letter did not go out — the administrator has to pass the credentials
                    on themselves. The password is hashed on arrival and never returned.

                    The account starts active, unlocked, and with policies unaccepted, so
                    the new operator meets the policy gate on first sign-in.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Created, with the new account and whether the welcome e-mail was sent"),
            @ApiResponse(responseCode = "400", description = "Missing field, unknown role or clearance, short password, or role/institution mismatch"),
            @ApiResponse(responseCode = "409", description = "Badge or email already in use")
    })
    public Map<String, Object> createUser(@AuthenticationPrincipal AuthPayload actor,
                                          @RequestBody Map<String, Object> body,
                                          HttpServletRequest http) {
        return service.createUser(actor, body, RequestContext.from(http));
    }

    @GetMapping("/users/{id}")
    @PreAuthorize("hasAuthority('admin:users') or hasAuthority('admin:users:own_institution')")
    @Operation(summary = "Read one account",
            description = "With its recent sessions, sign-in attempts and page visits — the trail needed to judge it.")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The account and its trail"),
            @ApiResponse(responseCode = "404", description = "No such account")
    })
    public Map<String, Object> user(@AuthenticationPrincipal AuthPayload actor,
                                    @PathVariable UUID id) {
        return service.getUser(actor, id);
    }

    @PatchMapping("/users/{id}")
    @PreAuthorize("hasAuthority('admin:users') or hasAuthority('admin:users:own_institution')")
    @Operation(summary = "Enable, disable, lock or unlock an account",
            description = """
                    Accepts `active` and `locked` as booleans. Disabling or locking
                    revokes every live session at once — without that the account stays
                    usable for up to eight hours after an administrator believed they had
                    shut it down.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Updated, with the number of sessions revoked"),
            @ApiResponse(responseCode = "400", description = "Neither active nor locked supplied"),
            @ApiResponse(responseCode = "404", description = "No such account")
    })
    public Map<String, Object> updateUser(@AuthenticationPrincipal AuthPayload actor,
                                          @PathVariable UUID id,
                                          @RequestBody Map<String, Object> body,
                                          HttpServletRequest http) {
        return service.updateUser(actor, id, body, RequestContext.from(http));
    }

    @PostMapping("/users/{id}/reset")
    @PreAuthorize("hasAuthority('admin:users') or hasAuthority('admin:users:own_institution')")
    @Operation(summary = "Reset credentials",
            description = """
                    Sets a new password, unlocks the account, clears the MFA counter and
                    revokes every session.

                    `new_password` is optional; omitted, the account falls back to the
                    standard temporary password. Either way the holder is e-mailed what
                    their password now is, together with a warning to report the reset if
                    they did not ask for it.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Reset"),
            @ApiResponse(responseCode = "400", description = "new_password shorter than 8 characters"),
            @ApiResponse(responseCode = "404", description = "No such account")
    })
    public Map<String, Object> resetCredentials(@AuthenticationPrincipal AuthPayload actor,
                                                @PathVariable UUID id,
                                                @RequestBody Map<String, Object> body,
                                                HttpServletRequest http) {
        return service.resetCredentials(actor, id, body, RequestContext.from(http));
    }

    @PatchMapping("/users/{id}/permissions")
    @PreAuthorize("hasAuthority('admin:users') or hasAuthority('admin:users:own_institution')")
    @Operation(summary = "Change an account's role and/or clearance level",
            description = """
                    Accepts `role`, `clearance_level`, or both — they are one decision
                    (what the account may do, and what it may see) and both ride inside
                    the token.

                    Sessions are revoked for that reason: an operator would otherwise keep
                    their old permissions and their old clearance until the token expired,
                    including ones a demotion has just removed.

                    A role change moves the institution with it, since the role prefix is
                    what decides which service an account belongs to. Setting values the
                    account already has is reported as `unchanged` and revokes nothing.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Changed, or unchanged"),
            @ApiResponse(responseCode = "400", description = "Neither field supplied, or an unknown role or clearance level"),
            @ApiResponse(responseCode = "404", description = "No such account")
    })
    public Map<String, Object> changeRole(@AuthenticationPrincipal AuthPayload actor,
                                          @PathVariable UUID id,
                                          @RequestBody Map<String, Object> body,
                                          HttpServletRequest http) {
        return service.changeRole(actor, id, body, RequestContext.from(http));
    }

    // ------------------------------------------------------------------
    // Account delegation
    // ------------------------------------------------------------------

    @GetMapping("/delegations")
    @PreAuthorize("hasAuthority('admin:users')")
    @Operation(summary = "Institution account delegations",
            description = """
                    Which institutions may open their own accounts, and up to what
                    clearance. Returns a row for each of the five delegatable services
                    whether or not it is switched on, plus the clearance levels and the
                    leader roles a grant would reach.

                    **System administrator only.** A delegated leader can use the account
                    endpoints but cannot see or change who else holds a delegation.""")
    @ApiResponses({@ApiResponse(responseCode = "200", description = "Every delegation and its state")})
    public Map<String, Object> delegations() {
        return delegation.list();
    }

    @PatchMapping("/delegations/{institution}")
    @PreAuthorize("hasAuthority('admin:users')")
    @Operation(summary = "Grant or revoke an institution's account delegation",
            description = """
                    Accepts `enabled`, `max_clearance` and `note`; send any subset.

                    `max_clearance` is the ceiling this institution's leaders may assign.
                    It is never the only limit — each leader is capped by their own
                    clearance too, and the lower of the two wins, so raising a ceiling
                    does not promote anybody.

                    The administrator's own clearance caps what may be set here, for the
                    same reason: an administrator cleared to SECRET who could set a
                    ceiling of TOP_SECRET would have manufactured a TOP_SECRET account
                    through the commander instead of directly.

                    Switching delegation off takes effect on the next request, not at
                    token expiry — a leader mid-session stops immediately.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Updated, with the new state"),
            @ApiResponse(responseCode = "400", description = "Nothing to change, an unknown clearance, or an institution that cannot be delegated to"),
            @ApiResponse(responseCode = "403", description = "A ceiling above your own clearance"),
            @ApiResponse(responseCode = "404", description = "No delegation row — migration not applied")
    })
    public Map<String, Object> updateDelegation(@AuthenticationPrincipal AuthPayload actor,
                                                @PathVariable String institution,
                                                @RequestBody Map<String, Object> body,
                                                HttpServletRequest http) {
        return delegation.update(actor, institution, body, RequestContext.from(http));
    }

    @GetMapping("/delegations/me")
    @PreAuthorize("hasAuthority('admin:users') or hasAuthority('admin:users:own_institution')")
    @Operation(summary = "What this administrator may hand out",
            description = """
                    The caller's own administrative reach: whether it is estate-wide or
                    confined to one institution, the roles they may assign and the
                    clearances they may grant.

                    The Team Accounts screen asks this before drawing its form, so the
                    menus cannot offer a role or a level the server would refuse. It is a
                    convenience, not the guard — every account endpoint re-derives the
                    same scope server-side.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The caller's reach"),
            @ApiResponse(responseCode = "403", description = "No account administration, or delegation switched off for your institution")
    })
    public Map<String, Object> myDelegation(@AuthenticationPrincipal AuthPayload actor) {
        return delegation.describeScope(actor);
    }

    @PostMapping("/revoke-access")
    @Operation(summary = "Revoke an operator's access",
            description = """
                    Requires `revocation:any` (estate-wide) or `revocation:own` (confined
                    to the caller's institution). Locks and deactivates the account and
                    revokes its sessions. Revoking yourself is refused.

                    A reason is mandatory and recorded as the justification.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Revoked"),
            @ApiResponse(responseCode = "400", description = "Missing field, or an attempt to revoke yourself"),
            @ApiResponse(responseCode = "403", description = "No revocation permission, or out of institution"),
            @ApiResponse(responseCode = "404", description = "No such account")
    })
    public Map<String, Object> revokeAccess(@AuthenticationPrincipal AuthPayload actor,
                                            @RequestBody Map<String, Object> body,
                                            HttpServletRequest http) {
        return service.revokeAccess(actor, body, RequestContext.from(http));
    }

    // ------------------------------------------------------------------
    // Sessions
    // ------------------------------------------------------------------

    @GetMapping("/sessions")
    @PreAuthorize("hasAuthority('admin:read')")
    @Operation(summary = "Live sessions",
            description = "Unrevoked and unexpired, most recently active first. `truncated` says whether the cap was hit.")
    @ApiResponses({@ApiResponse(responseCode = "200", description = "Live sessions")})
    public AdminService.SessionList sessions(@RequestParam(required = false) String institution,
                                             @RequestParam(required = false) Integer limit) {
        return service.listSessions(institution, limit);
    }

    @DeleteMapping("/sessions/{id}")
    @PreAuthorize("hasAuthority('admin:read')")
    @Operation(summary = "Revoke one session",
            description = "Takes effect on that token's next request, not at its expiry.")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Revoked"),
            @ApiResponse(responseCode = "404", description = "No such session, or already revoked")
    })
    public Map<String, Object> revokeSession(@AuthenticationPrincipal AuthPayload actor,
                                             @PathVariable UUID id,
                                             HttpServletRequest http) {
        return service.revokeSession(actor, id, RequestContext.from(http));
    }

    // ------------------------------------------------------------------
    // System controls
    // ------------------------------------------------------------------

    @GetMapping("/controls")
    @PreAuthorize("hasAuthority('admin:controls')")
    @Operation(summary = "Read the system controls",
            description = "`state` is the parsed form; `controls` is the raw rows with their descriptions.")
    @ApiResponses({@ApiResponse(responseCode = "200", description = "Current controls")})
    public AdminService.ControlsState controls() {
        return service.listControls();
    }

    @PostMapping("/controls")
    @PreAuthorize("hasAuthority('admin:controls')")
    @Operation(summary = "Apply a control action",
            description = """
                    One of `lock_system`, `unlock_system`, `lock_institution`,
                    `unlock_institution`, `disable_service`, `enable_service`.

                    Locking revokes live sessions for everyone except NISS_DIRECTOR,
                    NISS_OFFICER and SIEM_ANALYST — those exemptions are what stop a
                    lockdown from also locking out the only people who can lift it.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Applied, with the number of sessions revoked"),
            @ApiResponse(responseCode = "400", description = "Unknown action, or a missing target")
    })
    public Map<String, Object> applyControl(@AuthenticationPrincipal AuthPayload actor,
                                            @RequestBody Map<String, Object> body,
                                            HttpServletRequest http) {
        return service.applyControl(actor, body, RequestContext.from(http));
    }


    // ------------------------------------------------------------------
    // Security incidents
    // ------------------------------------------------------------------

    @GetMapping("/security")
    @PreAuthorize("hasAuthority('admin:security')")
    @Operation(summary = "Security incidents", description = "Open by default; pass `resolved=true` for the closed ones.")
    @ApiResponses({@ApiResponse(responseCode = "200", description = "Matching incidents")})
    public AdminService.IncidentList incidents(
            @RequestParam(required = false, defaultValue = "false") boolean resolved,
            @RequestParam(required = false) Integer limit) {
        return service.listIncidents(resolved, limit);
    }

    @PostMapping("/security/{id}/resolve")
    @PreAuthorize("hasAuthority('admin:security')")
    @Operation(summary = "Resolve a security incident")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Resolved"),
            @ApiResponse(responseCode = "404", description = "No such incident")
    })
    public Map<String, Object> resolveIncident(@AuthenticationPrincipal AuthPayload actor,
                                               @PathVariable UUID id,
                                               @RequestBody(required = false) Map<String, Object> body,
                                               HttpServletRequest http) {
        return service.resolveIncident(actor, id, body == null ? Map.of() : body,
                RequestContext.from(http));
    }

    // ------------------------------------------------------------------
    // Telemetry
    // ------------------------------------------------------------------

    @PostMapping("/page-visits")
    @Operation(summary = "Record a page visit",
            description = """
                    `event: "enter"` opens a visit and returns its id; `event: "leave"`
                    with that id closes it and computes the duration. Entering also
                    refreshes the session's current page and last-seen time, which is what
                    the live activity console reads.

                    Open to any authenticated caller — it only ever records the caller's
                    own movement.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Recorded"),
            @ApiResponse(responseCode = "400", description = "event or page_path missing"),
            @ApiResponse(responseCode = "404", description = "No such visit for this caller")
    })
    public Map<String, Object> pageVisit(@AuthenticationPrincipal AuthPayload user,
                                         @RequestBody Map<String, Object> body) {
        return service.recordPageVisit(user, body);
    }

    @GetMapping("/health")
    @PreAuthorize("hasAuthority('admin:read')")
    @Operation(summary = "Estate health",
            description = "Database reachability and latency, lockdown state, live sessions, open incidents and 24-hour sign-in counts.")
    @ApiResponses({@ApiResponse(responseCode = "200", description = "Health snapshot")})
    public Map<String, Object> health() {
        return service.health();
    }

    @GetMapping("/analytics")
    @PreAuthorize("hasAuthority('admin:analytics')")
    @Operation(summary = "Administration analytics",
            description = """
                    Headline counters plus the dashboard's series: sign-ins per day,
                    sessions and accounts by institution and role, open incidents by type
                    and severity, and the week's most-visited pages.

                    Every series is capped — these are estate-wide aggregates over tables
                    that grow without bound.""")
    @ApiResponses({@ApiResponse(responseCode = "200", description = "The analytics payload")})
    public Map<String, Object> analytics() {
        return service.analytics();
    }

    @GetMapping("/statistics")
    @PreAuthorize("hasAuthority('admin:analytics')")
    @Operation(summary = "Estate statistics",
            description = """
                    Everything the administrator's dashboard counts: accounts by
                    institution, role and clearance; cases by status, category and owner;
                    suspects by status and owner; every operational register's size; and
                    records held per institution.

                    Also returns 30 days of audited activity with a least-squares trend
                    line fitted through it — slope, intercept and r² — so "is the system
                    being used" has an answer with its fit quality attached rather than a
                    line drawn through noise.

                    Every figure is a live `count(*)` taken at request time. Nothing is
                    cached, seeded or estimated.""")
    @ApiResponses({@ApiResponse(responseCode = "200", description = "The statistics payload")})
    public Map<String, Object> statistics() {
        return statisticsService.statistics();
    }

    // ------------------------------------------------------------------
    // Backup and recovery
    // ------------------------------------------------------------------

    @GetMapping("/backups")
    @PreAuthorize("hasAuthority('admin:backup')")
    @Operation(summary = "List backups", description = "Newest first, with row and table counts.")
    @ApiResponses({@ApiResponse(responseCode = "200", description = "The catalogue")})
    public Map<String, Object> backups() {
        return Map.of("backups", backup.list(), "confirmation_phrase", BackupService.CONFIRMATION);
    }

    @PostMapping("/backups")
    @PreAuthorize("hasAuthority('admin:backup')")
    @Operation(summary = "Take a backup",
            description = """
                    A full logical export of every data table, written to the server's
                    backup directory and catalogued. Read-only against the database and
                    safe to run at any time.

                    Live-session tables (`user_sessions`, `page_visits`, `login_attempts`)
                    are deliberately excluded: they describe who is connected now, and
                    reinstating them would resurrect sessions the system has since
                    revoked.""")
    @ApiResponses({@ApiResponse(responseCode = "200", description = "The backup that was written")})
    public BackupService.BackupFile createBackup(@AuthenticationPrincipal AuthPayload actor,
                                                 @RequestBody(required = false) Map<String, Object> body,
                                                 HttpServletRequest http) {
        Object note = body == null ? null : body.get("note");
        return backup.create(actor, note == null ? null : String.valueOf(note),
                RequestContext.from(http));
    }

    @GetMapping("/backups/{id}/download")
    @PreAuthorize("hasAuthority('admin:backup')")
    @Operation(summary = "Download a backup", description = "The raw JSON file.")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The file"),
            @ApiResponse(responseCode = "404", description = "No such backup")
    })
    public ResponseEntity<byte[]> downloadBackup(@PathVariable String id) {
        byte[] body = backup.read(id);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        "attachment; filename=\"" + backup.filenameOf(id) + "\"")
                .contentType(MediaType.APPLICATION_JSON)
                .body(body);
    }

    @DeleteMapping("/backups/{id}")
    @PreAuthorize("hasAuthority('admin:backup')")
    @Operation(summary = "Delete a backup")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Deleted"),
            @ApiResponse(responseCode = "404", description = "No such backup")
    })
    public Map<String, Object> deleteBackup(@AuthenticationPrincipal AuthPayload actor,
                                            @PathVariable String id,
                                            HttpServletRequest http) {
        backup.delete(actor, id, RequestContext.from(http));
        return Map.of("deleted", true, "id", id);
    }

    @PostMapping("/backups/{id}/restore")
    @PreAuthorize("hasAuthority('admin:backup')")
    @Operation(summary = "Restore from a backup",
            description = """
                    **Destructive.** Empties every data table and refills it from the
                    snapshot.

                    Send `dry_run: true` first: the checksum, the schema comparison and
                    the lockout guard all run, and the plan comes back — tables, write
                    order, rows in the backup against rows now — without anything being
                    written. That is the mode to use before the real thing.

                    For a real restore, `confirm` must be the literal string `RESTORE`.
                    The current state is backed up automatically first, so restoring the
                    wrong file is itself recoverable.

                    The restore is refused outright if the calling administrator would not
                    still hold an active account afterwards — otherwise a snapshot taken
                    before their account existed would bring the system back up with
                    nobody able to sign in.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The plan (dry run), or the result"),
            @ApiResponse(responseCode = "400", description = "Missing confirmation, bad checksum, or the caller would be locked out"),
            @ApiResponse(responseCode = "404", description = "No such backup")
    })
    public BackupService.RestorePlan restoreBackup(@AuthenticationPrincipal AuthPayload actor,
                                                   @PathVariable String id,
                                                   @RequestBody(required = false) Map<String, Object> body,
                                                   HttpServletRequest http) {
        Map<String, Object> b = body == null ? Map.of() : body;
        boolean dryRun = Boolean.TRUE.equals(b.get("dry_run"));
        Object confirm = b.get("confirm");
        return backup.restore(actor, id, confirm == null ? null : String.valueOf(confirm),
                dryRun, RequestContext.from(http));
    }
}
