package rw.gov.ims.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.Pagination;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.AuditQueryService;
import rw.gov.ims.service.AccountDashboardService;
import rw.gov.ims.service.SearchService;
import rw.gov.ims.service.TeamService;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * The cross-cutting console endpoints: dashboard counters, global search, the team
 * roster and the audit trail.
 *
 * <p>Grouped in one controller because none of them owns a domain of its own — each is
 * a view assembled from several.
 */
@RestController
@RequestMapping("/api/v1")
@Tag(name = "Console", description = "Dashboard, search, team roster and the audit trail.")
public class ConsoleController {

    private final SearchService search;
    private final TeamService team;
    private final AuditQueryService audit;
    private final AccountDashboardService accountDashboard;

    public ConsoleController(SearchService search,
                             TeamService team, AuditQueryService audit,
                             AccountDashboardService accountDashboard) {
        this.search = search;
        this.team = team;
        this.audit = audit;
        this.accountDashboard = accountDashboard;
    }

    @GetMapping("/dashboard/account")
    @Operation(summary = "The signed-in officer's own dashboard",
            description = """
                    Two sets of figures, deliberately kept apart. `mine` counts what this
                    account has personally contributed — records they registered, cases
                    they lead, reports they filed, amendments they raised or must review —
                    so two officers of the same institution see different numbers.
                    `system` is the whole picture, with every person counter scoped to the
                    caller's clearance for the same reason the headline counters are.

                    Also returns a fourteen-day activity trend (this officer against their
                    institution), case/suspect/alert/institution breakdowns for the charts,
                    and the caller's own last twelve audited actions.""")
    @ApiResponses({@ApiResponse(responseCode = "200", description = "The dashboard")})
    public AccountDashboardService.AccountDashboard accountDashboard(
            @AuthenticationPrincipal AuthPayload user) {
        return accountDashboard.load(user);
    }

    @GetMapping("/search")
    @Operation(summary = "Global search",
            description = """
                    People and cases in one lookup. Each half is gated on its own
                    permission, so a role holding only one of `suspects:read` /
                    `cases:read` receives that half and an empty other rather than a
                    refusal.

                    A query of eight digits or more is also hashed and matched against
                    the National ID index; shorter numbers are treated as a reference
                    fragment. Fewer than two characters returns empty.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Matches, capped at 8 per section"),
            @ApiResponse(responseCode = "403", description = "Role holds neither suspects:read nor cases:read")
    })
    public SearchService.Results search(@AuthenticationPrincipal AuthPayload user,
                                        @RequestParam(required = false) String q) {
        return search.search(user, q);
    }

    @GetMapping("/team")
    @PreAuthorize("hasAuthority('cases:read')")
    @Operation(summary = "Institution roster",
            description = """
                    Active officers with their live caseload. NISS may name another
                    institution; for every other caller the parameter is ignored and
                    their own institution is used.

                    `total_open_cases` counts every open case the institution owns,
                    including unassigned ones, so it can exceed the sum of the members'
                    `active_cases`.""")
    @ApiResponses({@ApiResponse(responseCode = "200", description = "The roster")})
    public TeamService.Roster team(@AuthenticationPrincipal AuthPayload user,
                                   @Parameter(description = "NISS only; ignored for other callers.")
                                   @RequestParam(required = false) String institution) {
        return team.roster(user, institution);
    }

    @GetMapping("/audit")
    @Operation(summary = "Search the audit trail",
            description = """
                    Requires `audit:read`, `admin:read`, or `audit:read:own_institution`
                    — the last of which pins the caller to their own institution
                    regardless of any `institution` filter they send.

                    `action_counts` describes the returned page, not the whole result
                    set. Pass `export=csv` for the same query as a CSV attachment,
                    capped at 5000 rows.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Matching entries, or a CSV attachment"),
            @ApiResponse(responseCode = "403", description = "Role holds no audit-reading permission")
    })
    public ResponseEntity<?> audit(
            @AuthenticationPrincipal AuthPayload user,
            @RequestParam(name = "actor_id", required = false) UUID actorId,
            @RequestParam(name = "actor_name", required = false) String actorName,
            @RequestParam(name = "actor_badge", required = false) String actorBadge,
            @RequestParam(required = false) String action,
            @RequestParam(name = "event_type", required = false) String eventType,
            @RequestParam(name = "target_type", required = false) String targetType,
            @RequestParam(name = "target_id", required = false) UUID targetId,
            @RequestParam(required = false) String institution,
            @Parameter(description = "ISO date or date-time, inclusive.")
            @RequestParam(required = false) String from,
            @RequestParam(required = false) String to,
            @RequestParam(name = "export", required = false) String export,
            HttpServletRequest http) {

        AuditQueryService.Filters filters = new AuditQueryService.Filters(
                actorId, actorName, actorBadge, action, eventType, targetType, targetId,
                institution, parseInstant(from, "from"), parseInstant(to, "to"));

        if ("csv".equalsIgnoreCase(export)) {
            String csv = audit.exportCsv(user, filters);
            String filename = "audit_log_" + LocalDate.now() + ".csv";
            return ResponseEntity.ok()
                    .contentType(MediaType.parseMediaType("text/csv"))
                    .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + filename + "\"")
                    .body(csv);
        }

        return ResponseEntity.ok(audit.search(user, filters, Pagination.from(http)));
    }

    /**
     * Accept either a full timestamp or a bare date — the console's date pickers send
     * {@code 2026-08-01}, which is not a valid {@code OffsetDateTime} on its own.
     */
    private static OffsetDateTime parseInstant(String raw, String field) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return OffsetDateTime.parse(raw.trim());
        } catch (RuntimeException e) {
            try {
                return LocalDate.parse(raw.trim()).atStartOfDay().atOffset(java.time.ZoneOffset.UTC);
            } catch (RuntimeException nested) {
                throw ApiException.badRequest("Malformed " + field + " date: " + raw);
            }
        }
    }
}
