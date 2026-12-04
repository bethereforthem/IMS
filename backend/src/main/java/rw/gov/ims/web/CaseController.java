package rw.gov.ims.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import rw.gov.ims.common.Pagination;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.InvestigationReport;
import rw.gov.ims.dto.cases.CaseResponse;
import rw.gov.ims.dto.cases.CreateCaseRequest;
import rw.gov.ims.dto.cases.LinkSuspectRequest;
import rw.gov.ims.dto.cases.SaveReportRequest;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.CaseService;

import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/cases")
@Tag(name = "Cases", description = "Investigation cases, their rosters and reports.")
public class CaseController {

    private final CaseService service;

    public CaseController(CaseService service) {
        this.service = service;
    }

    @GetMapping
    @PreAuthorize("hasAuthority('cases:read')")
    @Operation(summary = "List cases",
            description = """
                    Capped at the caller's clearance and, for institutions other than
                    NISS and RNP, scoped to their own cases. Both limits are applied in
                    SQL, so the total reflects only what the caller may see.

                    `status` accepts a comma-separated set. `lead_officer_id=me`
                    resolves to the caller. `limit` is an alias for `page_size`.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Matching cases"),
            @ApiResponse(responseCode = "403", description = "Role lacks cases:read")
    })
    public CaseService.CasePage list(
            @AuthenticationPrincipal AuthPayload user,
            @Parameter(description = "One status, or a comma-separated set.")
            @RequestParam(required = false) String status,
            @RequestParam(name = "clearance_level", required = false) String clearanceLevel,
            @RequestParam(required = false) String institution,
            @RequestParam(required = false) String category,
            @Parameter(description = "An officer id, or `me` for the caller's own caseload.")
            @RequestParam(name = "lead_officer_id", required = false) String leadOfficerId,
            @Parameter(description = "Matches title, case reference or summary.")
            @RequestParam(required = false) String q,
            @RequestParam(required = false, defaultValue = "created_at") String sort,
            @RequestParam(required = false, defaultValue = "desc") String order,
            HttpServletRequest http) {
        return service.list(user, status, clearanceLevel, institution, category,
                leadOfficerId, q, sort, order, Pagination.from(http));
    }

    @GetMapping("/{id}")
    @PreAuthorize("hasAuthority('cases:read')")
    @Operation(summary = "Read one case",
            description = """
                    Includes the suspect roster, flattened. Refused when the case is
                    classified above the caller's clearance or belongs to another
                    institution; the refusal is audited.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The case and its roster"),
            @ApiResponse(responseCode = "403", description = "Clearance too low, or another institution's case"),
            @ApiResponse(responseCode = "404", description = "No such case")
    })
    public CaseResponse get(@AuthenticationPrincipal AuthPayload user,
                            @PathVariable UUID id,
                            HttpServletRequest http) {
        return service.get(user, id, RequestContext.from(http));
    }

    @PostMapping
    @PreAuthorize("hasAuthority('cases:write')")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Open a case",
            description = "The case reference is composed server-side and must not be supplied.")
    @ApiResponses({
            @ApiResponse(responseCode = "201", description = "Created"),
            @ApiResponse(responseCode = "400", description = "title or lead_institution missing"),
            @ApiResponse(responseCode = "409", description = "Could not allocate a reference")
    })
    public CaseResponse create(@AuthenticationPrincipal AuthPayload user,
                               @Valid @RequestBody CreateCaseRequest request,
                               HttpServletRequest http) {
        return service.create(user, request, RequestContext.from(http));
    }

    @PatchMapping("/{id}")
    @PreAuthorize("hasAuthority('cases:write')")
    @Operation(summary = "Amend a case",
            description = """
                    Only the fields present in the body are written. Accepts `title`,
                    `category`, `status`, `clearance_level`, `lead_institution`,
                    `lead_officer_id`, `summary`, `incident_date` and `location_name`;
                    anything else is ignored.

                    Reclassifying above your own clearance requires `suspects:classify`,
                    and reassigning to another institution requires cross-institution
                    visibility.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Updated"),
            @ApiResponse(responseCode = "400", description = "Unrecognised clearance level"),
            @ApiResponse(responseCode = "403", description = "Refused by clearance, institution or classification limit"),
            @ApiResponse(responseCode = "404", description = "No such case")
    })
    public CaseResponse update(@AuthenticationPrincipal AuthPayload user,
                               @PathVariable UUID id,
                               @RequestBody Map<String, Object> body,
                               HttpServletRequest http) {
        return service.update(user, id, body, RequestContext.from(http));
    }

    @DeleteMapping("/{id}")
    @PreAuthorize("hasAuthority('cases:write')")
    @Operation(summary = "Archive a case",
            description = """
                    A soft delete — the record is retained and moved to a terminal
                    status. Nothing is removed from the database.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Archived"),
            @ApiResponse(responseCode = "403", description = "Refused by clearance or institution"),
            @ApiResponse(responseCode = "404", description = "No such case")
    })
    public Map<String, Object> archive(@AuthenticationPrincipal AuthPayload user,
                                       @PathVariable UUID id,
                                       HttpServletRequest http) {
        return service.archive(user, id, RequestContext.from(http));
    }

    // ------------------------------------------------------------------
    // Roster
    // ------------------------------------------------------------------

    @PostMapping("/{id}/suspects")
    @PreAuthorize("hasAuthority('cases:write')")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Link a person to a case",
            description = "Idempotent — linking someone already on the roster succeeds without duplicating them.")
    @ApiResponses({
            @ApiResponse(responseCode = "201", description = "Linked, or already present"),
            @ApiResponse(responseCode = "403", description = "Refused by clearance or institution"),
            @ApiResponse(responseCode = "404", description = "No such case or person")
    })
    public Map<String, Object> linkSuspect(@AuthenticationPrincipal AuthPayload user,
                                           @PathVariable UUID id,
                                           @Valid @RequestBody LinkSuspectRequest request,
                                           HttpServletRequest http) {
        return service.linkSuspect(user, id, request, RequestContext.from(http));
    }

    @DeleteMapping("/{id}/suspects")
    @PreAuthorize("hasAuthority('cases:write')")
    @Operation(summary = "Remove a person from a case roster")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Removed"),
            @ApiResponse(responseCode = "403", description = "Refused by clearance or institution"),
            @ApiResponse(responseCode = "404", description = "No such case")
    })
    public Map<String, Object> unlinkSuspect(@AuthenticationPrincipal AuthPayload user,
                                             @PathVariable UUID id,
                                             @Valid @RequestBody LinkSuspectRequest request,
                                             HttpServletRequest http) {
        return service.unlinkSuspect(user, id, request, RequestContext.from(http));
    }

    // ------------------------------------------------------------------
    // Investigation report
    // ------------------------------------------------------------------

    @GetMapping("/{id}/report")
    @PreAuthorize("hasAuthority('cases:read')")
    @Operation(summary = "Read the investigation report",
            description = """
                    Returns null when the case has no report yet — the editor opens on
                    an empty form and creates one on first save. Guarded by the case's
                    own clearance and institution rules: the report carries every
                    victim's and witness's home address.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The report, or null"),
            @ApiResponse(responseCode = "403", description = "Refused by clearance or institution"),
            @ApiResponse(responseCode = "404", description = "No such case")
    })
    public InvestigationReport getReport(@AuthenticationPrincipal AuthPayload user,
                                         @PathVariable UUID id,
                                         HttpServletRequest http) {
        return service.getReport(user, id, RequestContext.from(http));
    }

    @PutMapping("/{id}/report")
    @PreAuthorize("hasAuthority('cases:write')")
    @Operation(summary = "Save a draft or file a submission",
            description = """
                    Creates the report if the case has none. Address chains are
                    re-validated against the official Rwandan dataset: in full when
                    `status` is SUBMITTED, otherwise only for the chains this save
                    actually changed, so a stored report with a legacy address can
                    still be edited.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Saved"),
            @ApiResponse(responseCode = "400", description = "report_data missing, or an unrecognised location chain"),
            @ApiResponse(responseCode = "403", description = "Refused by clearance or institution"),
            @ApiResponse(responseCode = "404", description = "No such case")
    })
    public InvestigationReport saveReport(@AuthenticationPrincipal AuthPayload user,
                                          @PathVariable UUID id,
                                          @Valid @RequestBody SaveReportRequest request,
                                          HttpServletRequest http) {
        return service.saveReport(user, id, request, RequestContext.from(http));
    }
}
