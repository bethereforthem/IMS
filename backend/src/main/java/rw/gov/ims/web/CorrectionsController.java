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
import rw.gov.ims.dto.corrections.CorrectionsResponse;
import rw.gov.ims.dto.corrections.CreateCorrectionsRequest;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.CorrectionsService;

import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/corrections")
@Tag(name = "Corrections", description = "The custody register, its activity feed and aggregates.")
public class CorrectionsController {

    private final CorrectionsService service;

    public CorrectionsController(CorrectionsService service) {
        this.service = service;
    }

    @GetMapping
    @PreAuthorize("hasAuthority('corrections:read')")
    @Operation(summary = "List custody records",
            description = """
                    `custody_status` accepts a comma-separated set, so "everyone
                    actually inside" (PRE_TRIAL,SENTENCED) is one request. `q` matches
                    the subject's name or IMS reference. `limit` aliases `page_size`.""")
    @ApiResponses({@ApiResponse(responseCode = "200", description = "Matching records")})
    public CorrectionsService.CorrectionsPage list(
            @Parameter(description = "One status, or a comma-separated set.")
            @RequestParam(name = "custody_status", required = false) String custodyStatus,
            @RequestParam(name = "facility_name", required = false) String facilityName,
            @RequestParam(name = "threat_level", required = false) Integer threatLevel,
            @RequestParam(required = false) String q,
            @RequestParam(required = false, defaultValue = "created_at") String sort,
            @RequestParam(required = false, defaultValue = "desc") String order,
            HttpServletRequest http) {
        return service.list(custodyStatus, facilityName, threatLevel, q, sort, order,
                Pagination.from(http));
    }

    // Declared before /{id} so the literal path is not captured as an identifier.
    @GetMapping("/events")
    @PreAuthorize("hasAuthority('corrections:read')")
    @Operation(summary = "Custody activity feed",
            description = """
                    Assembled from the records themselves and from the audit trail —
                    there is no custody_events table. The audit half is what supplies
                    the officer who performed each action, since the record carries no
                    actor of its own.

                    Escape and recapture do not appear as their own events: the live
                    table has no escape timestamp columns. An escape is still
                    represented, through its audit entry.""")
    @ApiResponses({@ApiResponse(responseCode = "200", description = "The feed, with counts and the facility list")})
    public CorrectionsService.EventFeed events(
            @RequestParam(name = "event_type", required = false) String eventType,
            @RequestParam(required = false) String facility,
            @RequestParam(required = false) String q,
            @RequestParam(required = false, defaultValue = "desc") String order,
            HttpServletRequest http) {
        return service.events(eventType, facility, q, order, Pagination.from(http));
    }

    @GetMapping("/stats")
    @PreAuthorize("hasAuthority('corrections:read')")
    @Operation(summary = "Custody aggregates",
            description = """
                    Computed over the whole table, not over a page of it. A release
                    counts only once `actual_release_at` is set — `release_date` alone
                    is the scheduled date. A review that has passed while the subject is
                    still inside counts as overdue.""")
    @ApiResponses({@ApiResponse(responseCode = "200", description = "The aggregates")})
    public Map<String, Object> stats() {
        return service.stats();
    }

    @GetMapping("/{id}")
    @PreAuthorize("hasAuthority('corrections:read')")
    @Operation(summary = "Read one custody record")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The record, with its subject"),
            @ApiResponse(responseCode = "404", description = "No such record")
    })
    public CorrectionsResponse get(@PathVariable UUID id) {
        return service.get(id);
    }

    @PostMapping
    @PreAuthorize("hasAuthority('corrections:write')")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Record an intake",
            description = """
                    Address chains are validated against the official Rwandan dataset
                    before anything is written.

                    The personal-information fields the intake form collects cannot be
                    stored until `corrections_personal_info_migration.sql` is applied.
                    When any are supplied they are listed back in `unsupported_fields`
                    with a `warning`, rather than the save being reported as clean.""")
    @ApiResponses({
            @ApiResponse(responseCode = "201", description = "Created"),
            @ApiResponse(responseCode = "400", description = "Missing required field, bad status/threat level, or an unrecognised location chain"),
            @ApiResponse(responseCode = "404", description = "No such subject")
    })
    public Map<String, Object> create(@AuthenticationPrincipal AuthPayload user,
                                      @RequestBody CreateCorrectionsRequest request,
                                      HttpServletRequest http) {
        return service.create(user, request, RequestContext.from(http));
    }

    @PatchMapping("/{id}")
    @PreAuthorize("hasAuthority('corrections:write')")
    @Operation(summary = "Amend a custody record",
            description = """
                    Moving to RELEASED or TRANSFERRED stamps `actual_release_at`, which
                    is the column the events feed and the release statistics both read.

                    Moving to ESCAPED raises a CRITICAL alert to RCS, RNP, NISS and RDF
                    and returns its id as `escape_alert_id`. A failure to raise it does
                    not fail the status change — the record saying the inmate is gone
                    matters more than the notification about it.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Updated"),
            @ApiResponse(responseCode = "400", description = "No updatable field, or an invalid status or threat level"),
            @ApiResponse(responseCode = "404", description = "No such record")
    })
    public Map<String, Object> update(@AuthenticationPrincipal AuthPayload user,
                                      @PathVariable UUID id,
                                      @RequestBody Map<String, Object> body,
                                      HttpServletRequest http) {
        return service.update(user, id, body, RequestContext.from(http));
    }

    @DeleteMapping("/{id}")
    @PreAuthorize("hasAuthority('corrections:write')")
    @Operation(summary = "Record a release",
            description = "Sets RELEASED and stamps the actual release time. The record is retained.")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Released"),
            @ApiResponse(responseCode = "404", description = "No such record")
    })
    public Map<String, Object> release(@AuthenticationPrincipal AuthPayload user,
                                       @PathVariable UUID id,
                                       HttpServletRequest http) {
        return service.release(user, id, RequestContext.from(http));
    }
}
