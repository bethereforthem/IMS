package rw.gov.ims.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import rw.gov.ims.common.Pagination;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.SiemService;

import java.util.UUID;

/**
 * The SIEM register — rule firings and their NISS triage.
 *
 * <p>Reading needs {@code siem:read}; filing and triaging need {@code siem:manage}. In
 * the shipped RBAC matrix only NISS roles and {@code SIEM_ANALYST} hold either.
 */
@RestController
@RequestMapping("/api/v1/siem")
@Tag(name = "SIEM", description = "Detection-rule events and their review.")
public class SiemController {

    private final SiemService siem;

    public SiemController(SiemService siem) {
        this.siem = siem;
    }

    @GetMapping("/events")
    @PreAuthorize("hasAuthority('siem:read')")
    @Operation(summary = "List SIEM events",
            description = """
                    Newest first. Both filters are optional: omit `reviewed` to see every
                    state, or pass `false` for the triage queue.

                    `total` counts everything matching the filters, not the returned page,
                    so the console can show "N of M".""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Matching events"),
            @ApiResponse(responseCode = "403", description = "Role lacks siem:read")
    })
    public SiemService.EventList list(
            @Parameter(description = "Restrict to reviewed or unreviewed events.")
            @RequestParam(required = false) Boolean reviewed,
            @Parameter(description = "LOW, MEDIUM, HIGH or CRITICAL.")
            @RequestParam(required = false) String severity,
            HttpServletRequest http) {
        return siem.list(reviewed, severity, Pagination.from(http));
    }

    @PostMapping("/events")
    @PreAuthorize("hasAuthority('siem:manage')")
    @Operation(summary = "File a SIEM event",
            description = """
                    Records a rule firing. `actor_id` and `actor_institution` default to
                    the caller — supply them explicitly when filing on behalf of the
                    subject the rule actually fired on.

                    A `CRITICAL` severity additionally broadcasts an estate-wide alert
                    requiring action. That raise is best-effort: if it fails the SIEM
                    record is still kept.""")
    @ApiResponses({
            @ApiResponse(responseCode = "201", description = "Recorded"),
            @ApiResponse(responseCode = "400", description = "rule_name, severity or description missing"),
            @ApiResponse(responseCode = "403", description = "Role lacks siem:manage")
    })
    public ResponseEntity<SiemService.EventView> create(
            @AuthenticationPrincipal AuthPayload user,
            @RequestBody(required = false) SiemService.CreateRequest body) {
        return ResponseEntity.status(HttpStatus.CREATED).body(siem.create(user, body));
    }

    public record ReviewRequest(String notes) {
    }

    @PatchMapping("/events/{id}/review")
    @PreAuthorize("hasAuthority('siem:manage')")
    @Operation(summary = "Mark a SIEM event reviewed",
            description = """
                    Stamps the event with the reviewer, the time and any notes.

                    An unknown id is a 404. The Next.js handler this replaces updated by
                    filter, matched zero rows and still reported success — so a mistyped
                    id was indistinguishable from a completed triage.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Marked reviewed"),
            @ApiResponse(responseCode = "403", description = "Role lacks siem:manage"),
            @ApiResponse(responseCode = "404", description = "No such event")
    })
    public SiemService.Reviewed review(@AuthenticationPrincipal AuthPayload user,
                                       @PathVariable UUID id,
                                       @RequestBody(required = false) ReviewRequest body) {
        return siem.review(user, id, body == null ? null : body.notes());
    }
}
