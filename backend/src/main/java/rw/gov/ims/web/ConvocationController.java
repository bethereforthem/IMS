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
import rw.gov.ims.dto.convocation.ConvocationRequests;
import rw.gov.ims.dto.convocation.ConvocationResponse;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.ConvocationService;

import java.util.UUID;

/**
 * The convocation register (mandate 2c).
 *
 * <p>A summons, and what became of it. Non-compliance is derived at query time from
 * {@code report_by}, never written by a scheduler — see {@link ConvocationService}.
 */
@RestController
@RequestMapping("/api/v1/convocations")
@Tag(name = "Convocations", description = "RIB summonses and their outcomes.")
public class ConvocationController {

    private final ConvocationService service;

    public ConvocationController(ConvocationService service) {
        this.service = service;
    }

    @GetMapping
    @PreAuthorize("hasAuthority('convocation:read')")
    @Operation(summary = "List convocations",
            description = """
                    `overdue_only=true` is the Outstanding queue: status NON_COMPLIANT,
                    or ISSUED with a reporting date already past. That second condition
                    is derived in SQL against `current_date` — no stored flag, no cron.

                    Sorted by reporting date ascending by default, so the longest
                    outstanding summons is first.""")
    public ConvocationResponse.Page list(
            @AuthenticationPrincipal AuthPayload user,
            @Parameter(description = "One status or a comma-separated set")
            @RequestParam(required = false) String status,
            @RequestParam(value = "overdue_only", required = false) Boolean overdueOnly,
            @RequestParam(value = "issuing_office", required = false) String office,
            @Parameter(description = "Name, IMS reference or convocation reference")
            @RequestParam(required = false) String q,
            @RequestParam(required = false, defaultValue = "report_by") String sort,
            @RequestParam(required = false, defaultValue = "asc") String order,
            HttpServletRequest request) {
        return service.list(user, status, overdueOnly, office, q, sort, order,
                Pagination.from(request));
    }

    @GetMapping("/stats")
    @PreAuthorize("hasAuthority('convocation:read')")
    @Operation(summary = "Register totals for the dashboard tiles")
    public ConvocationResponse.Stats stats(@AuthenticationPrincipal AuthPayload user) {
        return service.stats(user);
    }

    @GetMapping("/{id}")
    @PreAuthorize("hasAuthority('convocation:read')")
    @Operation(summary = "One convocation")
    public ConvocationResponse get(@AuthenticationPrincipal AuthPayload user,
                                   @PathVariable UUID id,
                                   HttpServletRequest request) {
        return service.get(user, id, RequestContext.from(request));
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @PreAuthorize("hasAuthority('convocation:write')")
    @Operation(summary = "Issue a convocation",
            description = """
                    The person is resolved against the registry first, so somebody
                    already known attaches to their existing file rather than opening a
                    second one.

                    `convocation_reference` is unique across the register; a duplicate
                    returns 409.""")
    @ApiResponses({
            @ApiResponse(responseCode = "201", description = "Issued"),
            @ApiResponse(responseCode = "400", description = "Unidentifiable person, or an invalid classification"),
            @ApiResponse(responseCode = "409", description = "That convocation reference is already in use")
    })
    public ConvocationResponse issue(@AuthenticationPrincipal AuthPayload user,
                                     @Valid @RequestBody ConvocationRequests.Issue body,
                                     HttpServletRequest request) {
        return service.issue(user, body, RequestContext.from(request));
    }

    @PatchMapping("/{id}")
    @PreAuthorize("hasAuthority('convocation:write')")
    @Operation(summary = "Record that the person presented themselves",
            description = """
                    Moves the summons to COMPLIED. The person stops reading as adverse
                    at a checkpoint from that moment — appearing is what the summons
                    asked for, and the register must stop flagging them for it.

                    Whether they are then cleared or escalated is a separate decision:
                    `POST /{id}/clear` or `POST /{id}/escalate`.""")
    public ConvocationResponse recordAppearance(
            @AuthenticationPrincipal AuthPayload user,
            @PathVariable UUID id,
            @RequestBody ConvocationRequests.Appearance body,
            HttpServletRequest request) {
        return service.recordAppearance(user, id, body, RequestContext.from(request));
    }

    @PostMapping("/{id}/clear")
    @PreAuthorize("hasAuthority('convocation:write')")
    @Operation(summary = "Clear an innocent person — ERASES the record",
            description = """
                    **This deletes.** The convocation row is removed, and the registry
                    person with it when this summons is the only reason they were ever
                    recorded. A person already known for a case, a warrant, a custody
                    spell, a desertion, a journey or a community report keeps their
                    file — only this convocation's contribution is withdrawn.

                    What survives is one audit entry carrying the summons reference, who
                    cleared it, when and why — with **no name, no National ID, no NID
                    hash and no suspect id**. It proves the system acted lawfully
                    without re-creating the person the erasure removed.

                    The response deliberately does not name the person either.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Erased"),
            @ApiResponse(responseCode = "400", description = "Missing or too short a reason"),
            @ApiResponse(responseCode = "403", description = "Not RIB, or insufficient clearance"),
            @ApiResponse(responseCode = "404", description = "No such convocation")
    })
    public ConvocationResponse.Erasure clear(@AuthenticationPrincipal AuthPayload user,
                                             @PathVariable UUID id,
                                             @Valid @RequestBody ConvocationRequests.Clear body,
                                             HttpServletRequest request) {
        return service.clear(user, id, body, RequestContext.from(request));
    }

    @PostMapping("/{id}/escalate")
    @PreAuthorize("hasAuthority('convocation:write')")
    @Operation(summary = "Escalate an implicated person into a case",
            description = """
                    Links to an existing case by `case_id`, or opens a new one from
                    `case_title`. Either way the person is put on the case roster —
                    an escalation that did not link them would leave a case about
                    nobody.

                    The convocation row is KEPT, unlike a clearance: it is the
                    historical context explaining how the case began.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Escalated"),
            @ApiResponse(responseCode = "400", description = "Neither case_id nor case_title, or already cleared"),
            @ApiResponse(responseCode = "404", description = "No such convocation or case")
    })
    public ConvocationResponse escalate(@AuthenticationPrincipal AuthPayload user,
                                        @PathVariable UUID id,
                                        @Valid @RequestBody ConvocationRequests.Escalate body,
                                        HttpServletRequest request) {
        return service.escalate(user, id, body, RequestContext.from(request));
    }
}
