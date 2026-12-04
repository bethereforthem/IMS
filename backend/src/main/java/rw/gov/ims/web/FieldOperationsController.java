package rw.gov.ims.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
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
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import rw.gov.ims.common.Pagination;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.BorderService;
import rw.gov.ims.service.PatrolService;

import java.time.OffsetDateTime;
import java.util.Map;
import java.util.UUID;

/**
 * Field-facing operations: patrol checks, community screening, border control, the
 * and border control.
 */
@RestController
@RequestMapping("/api/v1")
@Tag(name = "Field operations", description = "Patrol, screening and border control.")
public class FieldOperationsController {

    private final PatrolService patrol;
    private final BorderService border;

    public FieldOperationsController(PatrolService patrol, BorderService border) {
        this.patrol = patrol;
        this.border = border;
    }

    // ------------------------------------------------------------------
    // Patrol
    // ------------------------------------------------------------------

    @PostMapping("/patrol/check")
    @PreAuthorize("hasAuthority('nid:scan:result_only')")
    @Operation(summary = "Village-leader NID check",
            description = """
                    Returns only status, threat level and owning institution — never a
                    name. That is the whole point of the `:result_only` permission: a
                    village leader learns whether the person in front of them has a
                    record, not who else is on the registry.

                    DECEASED records are not treated as a match. A match records a
                    sighting and raises a CRITICAL broadcast for police response.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "found=false, or found=true with a classification"),
            @ApiResponse(responseCode = "400", description = "NID is not exactly 16 digits")
    })
    public Map<String, Object> check(@AuthenticationPrincipal AuthPayload user,
                                     @RequestBody Map<String, Object> body,
                                     HttpServletRequest http) {
        return patrol.check(user, body, RequestContext.from(http));
    }

    @PostMapping("/patrol/officer-check")
    @PreAuthorize("hasAuthority('nid:scan')")
    @Operation(summary = "Officer-grade NID scan",
            description = """
                    Returns the subject's full identity, which is why this needs
                    `nid:scan` rather than `nid:scan:result_only`.

                    DECEASED records are deliberately not filtered out here — an officer
                    holding the document needs to know that is who they are looking at.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "found=false, or found=true with the subject"),
            @ApiResponse(responseCode = "400", description = "NID is not exactly 16 digits")
    })
    public Map<String, Object> officerCheck(@AuthenticationPrincipal AuthPayload user,
                                            @RequestBody Map<String, Object> body,
                                            HttpServletRequest http) {
        return patrol.officerCheck(user, body, RequestContext.from(http));
    }

    @PostMapping("/patrol/screen")
    @PreAuthorize("hasAuthority('nid:scan:result_only')")
    @Operation(summary = "Community screening",
            description = """
                    Screen a newcomer by full name or identity number, returning
                    classification only.

                    Name matching is case-insensitive but **exact** — never a prefix or
                    substring. A partial search here would let the lowest permission in
                    the system enumerate the registry a letter at a time.

                    A WANTED or INTERPOL_FLAGGED match raises a CRITICAL alert.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "found=false, or found=true with classifications"),
            @ApiResponse(responseCode = "400", description = "Query shorter than 3 characters")
    })
    public Map<String, Object> screen(@AuthenticationPrincipal AuthPayload user,
                                      @RequestBody Map<String, Object> body,
                                      HttpServletRequest http) {
        return patrol.screen(user, body, RequestContext.from(http));
    }

    @GetMapping("/patrol/report")
    @PreAuthorize("hasAuthority('intel:report')")
    @Operation(summary = "The caller's own reports",
            description = """
                    A separate endpoint from the general intelligence feed, which
                    requires `source_attribution:read` — a permission VILLAGE_LEADER
                    deliberately lacks, because that feed has no institution scoping and
                    would expose every institution's events.""")
    @ApiResponses({@ApiResponse(responseCode = "200", description = "This officer's events")})
    public PatrolService.ReportFeed myReports(@AuthenticationPrincipal AuthPayload user,
                                              @RequestParam(required = false) Integer limit) {
        return patrol.myReports(user, limit);
    }

    @PostMapping("/patrol/report")
    @PreAuthorize("hasAuthority('intel:report')")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "File a community insecurity report",
            description = """
                    The reported person is resolved against the registry — National ID
                    hash first, then exact name — or registered if unknown, so the report
                    links to everything else held on them.

                    A name match is refused when the registry record carries a different
                    verified National ID: two people can share a name, and merging them
                    would attach one person's history to another.

                    The plaintext National ID is never stored; it is hashed for matching
                    and masked in the stored profile.""")
    @ApiResponses({
            @ApiResponse(responseCode = "201", description = "Filed"),
            @ApiResponse(responseCode = "400", description = "Missing field, or an unrecognised location chain")
    })
    public Map<String, Object> report(@AuthenticationPrincipal AuthPayload user,
                                      @RequestBody Map<String, Object> body,
                                      HttpServletRequest http) {
        return patrol.report(user, body, RequestContext.from(http));
    }

    // ------------------------------------------------------------------
    // Border
    // ------------------------------------------------------------------

    @GetMapping("/border/verifications")
    @PreAuthorize("hasAuthority('border:verify:logs')")
    @Operation(summary = "Verification log",
            description = "Always scoped to the caller's own institution. `mine=true` narrows to their own checks.")
    @ApiResponses({@ApiResponse(responseCode = "200", description = "Matching verifications")})
    public BorderService.VerificationPage verifications(
            @AuthenticationPrincipal AuthPayload user,
            @RequestParam(required = false) String status,
            @RequestParam(name = "doc_type", required = false) String docType,
            @RequestParam(required = false, defaultValue = "false") boolean mine,
            @RequestParam(required = false) OffsetDateTime from,
            @RequestParam(required = false) OffsetDateTime to,
            HttpServletRequest http) {
        return border.log(user, status, docType, mine, from, to, Pagination.from(http));
    }

    @PostMapping("/border/verify")
    @PreAuthorize("hasAuthority('border:verify')")
    @Operation(summary = "Check a document at the border",
            description = """
                    Four independent lookups decide the outcome: the registry, active
                    warrants, the watchlists and Interpol notices. Every check is logged
                    whatever the result — a clean crossing is as much part of the record
                    as a flagged one.

                    A FLAGGED result raises an alert whose severity follows the risk:
                    CRITICAL for a warrant or Interpol notice, HIGH otherwise.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The verification outcome"),
            @ApiResponse(responseCode = "400", description = "doc_type missing, or no identifier on a successful scan")
    })
    public Map<String, Object> verify(@AuthenticationPrincipal AuthPayload user,
                                      @RequestBody Map<String, Object> body,
                                      HttpServletRequest http) {
        return border.verify(user, body, RequestContext.from(http));
    }
}
