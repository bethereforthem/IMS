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
import rw.gov.ims.dto.desertion.CreateDesertionRequest;
import rw.gov.ims.dto.desertion.DesertionResponse;
import rw.gov.ims.dto.desertion.ResolveDesertionRequest;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.DesertionService;

import java.util.Map;
import java.util.UUID;

/**
 * The national desertion register (mandate 2a-2e).
 *
 * <p>Reading follows the case rule — NISS and RNP see every institution's records,
 * everyone else sees their own. Writing is own-institution only, with no
 * cross-institution exception: an institution declares its own people deserters and
 * nobody else's.
 */
@RestController
@RequestMapping("/api/v1/desertions")
@Tag(name = "Desertions", description = "Officers who left service without authority.")
public class DesertionController {

    private final DesertionService service;

    public DesertionController(DesertionService service) {
        this.service = service;
    }

    @GetMapping
    @PreAuthorize("hasAuthority('desertion:read')")
    @Operation(summary = "List desertion records",
            description = """
                    Filtered by the caller's clearance AND institution in SQL, so the
                    total reflects only records the caller may see — a hidden record
                    cannot be inferred from a count that disagrees with the rows.

                    NISS and RNP see every institution's records; all others see their
                    own regardless of the `institution` filter they pass.

                    `weapon_only=true` narrows to absconders with a firearm still
                    outstanding. `limit` is accepted as an alias for `page_size`.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The register"),
            @ApiResponse(responseCode = "403", description = "Missing desertion:read")
    })
    public DesertionResponse.Page list(
            @AuthenticationPrincipal AuthPayload user,
            @Parameter(description = "RNP | RIB | RDF | NISS | RCS")
            @RequestParam(required = false) String institution,
            @Parameter(description = "One status or a comma-separated set")
            @RequestParam(required = false) String status,
            @Parameter(description = "Only absconders with a weapon outstanding")
            @RequestParam(value = "weapon_only", required = false) Boolean weaponOnly,
            @RequestParam(required = false) String district,
            @Parameter(description = "Name, IMS reference, service number or unit")
            @RequestParam(required = false) String q,
            @RequestParam(required = false, defaultValue = "declared_deserted_at") String sort,
            @RequestParam(required = false, defaultValue = "desc") String order,
            HttpServletRequest request) {
        return service.list(user, institution, status, weaponOnly, district, q, sort, order,
                Pagination.from(request));
    }

    @GetMapping("/stats")
    @PreAuthorize("hasAuthority('desertion:read')")
    @Operation(summary = "Register totals for the dashboard tiles",
            description = """
                    Open desertions, how many are armed, and the longest time anybody
                    has been outstanding — counted in SQL under the same scope as the
                    listing, so the tiles cannot disclose a record the list hides.""")
    public DesertionResponse.Stats stats(@AuthenticationPrincipal AuthPayload user) {
        return service.stats(user);
    }

    @GetMapping("/{id}")
    @PreAuthorize("hasAuthority('desertion:read')")
    @Operation(summary = "One desertion record",
            description = """
                    A record above the caller's clearance, or belonging to another
                    institution when the caller is not NISS or RNP, returns 403 and is
                    audited as DESERTION_READ_DENIED.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The record"),
            @ApiResponse(responseCode = "403", description = "Out of clearance or out of scope"),
            @ApiResponse(responseCode = "404", description = "No such record")
    })
    public DesertionResponse get(@AuthenticationPrincipal AuthPayload user,
                                 @PathVariable UUID id,
                                 HttpServletRequest request) {
        return service.get(user, id, RequestContext.from(request));
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @PreAuthorize("hasAuthority('desertion:write')")
    @Operation(summary = "Declare an officer deserted",
            description = """
                    `institution` MUST be the caller's own — an institution declares its
                    own people deserters and nobody else's.

                    The subject is resolved against the registry first, so a person
                    already known to the system attaches to their existing file instead
                    of opening a second one.

                    Raises a targeted alert to NISS, RNP and the losing institution:
                    CRITICAL when a firearm is outstanding, HIGH otherwise.""")
    @ApiResponses({
            @ApiResponse(responseCode = "201", description = "Recorded"),
            @ApiResponse(responseCode = "400", description = "Unidentifiable person, or an invalid classification"),
            @ApiResponse(responseCode = "403", description = "Recording for another institution, or classifying above your clearance")
    })
    public DesertionResponse create(@AuthenticationPrincipal AuthPayload user,
                                    @Valid @RequestBody CreateDesertionRequest body,
                                    HttpServletRequest request) {
        return service.create(user, body, RequestContext.from(request));
    }

    @PatchMapping("/{id}")
    @PreAuthorize("hasAuthority('desertion:write')")
    @Operation(summary = "Amend a record's descriptive fields",
            description = """
                    Status is NOT updatable here — closing a desertion goes through
                    `POST /{id}/resolve`, which requires a reason. Allowing a PATCH to
                    set status would be a way to close a record silently.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Amended"),
            @ApiResponse(responseCode = "400", description = "No updatable field, or an attempt to set status/institution"),
            @ApiResponse(responseCode = "403", description = "Another institution's record")
    })
    public DesertionResponse patch(@AuthenticationPrincipal AuthPayload user,
                                   @PathVariable UUID id,
                                   @RequestBody Map<String, Object> updates,
                                   HttpServletRequest request) {
        return service.patch(user, id, updates, RequestContext.from(request));
    }

    @PostMapping("/{id}/resolve")
    @PreAuthorize("hasAuthority('desertion:write')")
    @Operation(summary = "Close a desertion",
            description = """
                    RETURNED | APPREHENDED | DECEASED | CLEARED, with a mandatory
                    reason.

                    Lifts the WANTED flag by default: leaving a returned officer wanted
                    would have them detained at the next checkpoint they passed.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Resolved"),
            @ApiResponse(responseCode = "400", description = "Invalid status, missing reason, or already resolved"),
            @ApiResponse(responseCode = "403", description = "Another institution's record")
    })
    public DesertionResponse resolve(@AuthenticationPrincipal AuthPayload user,
                                     @PathVariable UUID id,
                                     @Valid @RequestBody ResolveDesertionRequest body,
                                     HttpServletRequest request) {
        return service.resolve(user, id, body, RequestContext.from(request));
    }
}
