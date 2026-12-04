package rw.gov.ims.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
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
import rw.gov.ims.dto.warrant.CreateWarrantRequest;
import rw.gov.ims.dto.warrant.WarrantResponse;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.WarrantService;

import java.util.Map;
import java.util.UUID;

/**
 * The warrant register.
 *
 * <p>Mapped at {@code /api/v1} rather than {@code /api/v1/warrants} because the
 * register is also reachable through a subject: {@code /suspects/{id}/warrants}.
 */
@RestController
@RequestMapping("/api/v1")
@Tag(name = "Warrants", description = "Arrest, search and extradition warrants.")
public class WarrantController {

    private final WarrantService service;

    public WarrantController(WarrantService service) {
        this.service = service;
    }

    @GetMapping("/warrants")
    @PreAuthorize("hasAuthority('suspects:read')")
    @Operation(summary = "List warrants",
            description = """
                    Newest first. Omitting `active` returns both live and revoked
                    warrants; passing it narrows to one or the other.

                    `limit` is an alias for `page_size`.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Matching warrants"),
            @ApiResponse(responseCode = "403", description = "Role lacks suspects:read")
    })
    public WarrantService.WarrantPage list(
            @AuthenticationPrincipal AuthPayload user,
            @Parameter(description = "Omit for both; true for live warrants, false for revoked.")
            @RequestParam(required = false) Boolean active,
            @RequestParam(required = false) String priority,
            @RequestParam(name = "suspect_id", required = false) UUID suspectId,
            HttpServletRequest http) {
        return service.list(user, active, priority, suspectId, Pagination.from(http));
    }

    @GetMapping("/warrants/{id}")
    @PreAuthorize("hasAuthority('suspects:read')")
    @Operation(summary = "Read one warrant",
            description = "Carries the subject's identity, including nationality and date of birth.")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The warrant"),
            @ApiResponse(responseCode = "404", description = "No such warrant")
    })
    public WarrantResponse get(@AuthenticationPrincipal AuthPayload user,
                               @PathVariable UUID id,
                               HttpServletRequest http) {
        return service.get(user, id, RequestContext.from(http));
    }

    @PostMapping("/warrants")
    @PreAuthorize("hasAuthority('suspects:write')")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Issue a warrant",
            description = """
                    Requires `suspect_id` and `charges`; type defaults to ARREST and
                    priority to HIGH. The issuing institution is taken from the caller's
                    token and cannot be supplied.""")
    @ApiResponses({
            @ApiResponse(responseCode = "201", description = "Issued"),
            @ApiResponse(responseCode = "400", description = "suspect_id or charges missing"),
            @ApiResponse(responseCode = "404", description = "No such subject")
    })
    public WarrantResponse create(@AuthenticationPrincipal AuthPayload user,
                                  @RequestBody CreateWarrantRequest request,
                                  HttpServletRequest http) {
        return service.create(user, request, RequestContext.from(http));
    }

    @PatchMapping("/warrants/{id}")
    @PreAuthorize("hasAuthority('suspects:write')")
    @Operation(summary = "Amend a warrant",
            description = """
                    Accepts `charges`, `warrant_type`, `issued_by_court`,
                    `case_reference`, `expires_at`, `active`, `executed_at` and `notes`.
                    A body touching none of them is rejected rather than treated as a
                    no-op write.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Updated"),
            @ApiResponse(responseCode = "400", description = "No updatable field supplied"),
            @ApiResponse(responseCode = "404", description = "No such warrant")
    })
    public WarrantResponse update(@AuthenticationPrincipal AuthPayload user,
                                  @PathVariable UUID id,
                                  @RequestBody Map<String, Object> body,
                                  HttpServletRequest http) {
        return service.update(user, id, body, RequestContext.from(http));
    }

    @DeleteMapping("/warrants/{id}")
    @PreAuthorize("hasAuthority('suspects:write')")
    @Operation(summary = "Revoke a warrant",
            description = """
                    Clears `active` and stamps `executed_at`. The record is retained —
                    the register keeps revoked warrants.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Revoked"),
            @ApiResponse(responseCode = "404", description = "No such warrant")
    })
    public Map<String, Object> revoke(@AuthenticationPrincipal AuthPayload user,
                                      @PathVariable UUID id,
                                      HttpServletRequest http) {
        return service.revoke(user, id, RequestContext.from(http));
    }

    // ------------------------------------------------------------------
    // Reached through the subject
    // ------------------------------------------------------------------

    @GetMapping("/suspects/{id}/warrants")
    @PreAuthorize("hasAuthority('suspects:read')")
    @Operation(summary = "Warrants issued against one subject",
            description = "Unpaged and newest first — a subject's warrant history is short by nature.")
    @ApiResponses({@ApiResponse(responseCode = "200", description = "The subject's warrants")})
    public WarrantService.WarrantList forSuspect(@AuthenticationPrincipal AuthPayload user,
                                                 @PathVariable UUID id) {
        return service.forSuspect(user, id);
    }

    @PostMapping("/suspects/{id}/warrants")
    @PreAuthorize("hasAuthority('suspects:write')")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Issue a warrant against a subject",
            description = """
                    The subject comes from the path. `warrant_type` is required here —
                    unlike the collection route, which defaults it to ARREST — and an
                    unspecified priority is MEDIUM rather than HIGH.""")
    @ApiResponses({
            @ApiResponse(responseCode = "201", description = "Issued"),
            @ApiResponse(responseCode = "400", description = "warrant_type or charges missing"),
            @ApiResponse(responseCode = "404", description = "No such subject")
    })
    public WarrantResponse createForSuspect(@AuthenticationPrincipal AuthPayload user,
                                            @PathVariable UUID id,
                                            @RequestBody CreateWarrantRequest request,
                                            HttpServletRequest http) {
        return service.createForSuspect(user, id, request, RequestContext.from(http));
    }
}
