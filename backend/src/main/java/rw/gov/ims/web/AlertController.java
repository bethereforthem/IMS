package rw.gov.ims.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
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
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.dto.alert.ShareAlertRequest;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.AlertService;

import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/alerts")
@Tag(name = "Alerts", description = "The alert console and cross-institution sharing.")
public class AlertController {

    private final AlertService service;

    public AlertController(AlertService service) {
        this.service = service;
    }

    @GetMapping
    @PreAuthorize("hasAuthority('alerts:read')")
    @Operation(summary = "List alerts",
            description = """
                    Newest first. NISS sees every institution's alerts; every other
                    caller sees those targeted at their own institution plus untargeted
                    broadcasts.

                    A page is capped at 100 however large a `limit` is requested.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Matching alerts"),
            @ApiResponse(responseCode = "403", description = "Role lacks alerts:read")
    })
    public AlertService.AlertPage list(
            @AuthenticationPrincipal AuthPayload user,
            @RequestParam(required = false) String severity,
            @RequestParam(name = "is_read", required = false) Boolean isRead,
            @RequestParam(name = "requires_action", required = false) Boolean requiresAction,
            HttpServletRequest http) {
        return service.list(user, severity, isRead, requiresAction, Pagination.from(http));
    }

    @PatchMapping("/{id}/read")
    @PreAuthorize("hasAuthority('alerts:read')")
    @Operation(summary = "Acknowledge an alert",
            description = "Records who saw the alert and when. Audited — this is the evidence an officer was notified.")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Marked read"),
            @ApiResponse(responseCode = "404", description = "No such alert")
    })
    public Map<String, Object> markRead(@AuthenticationPrincipal AuthPayload user,
                                        @PathVariable UUID id,
                                        HttpServletRequest http) {
        return service.markRead(user, id, RequestContext.from(http));
    }

    @PostMapping("/{id}/share")
    @PreAuthorize("hasAuthority('alerts:acknowledge')")
    @Operation(summary = "Forward an alert to another institution",
            description = """
                    Creates a new unread, action-required alert for the target rather
                    than re-targeting the original. NISS may forward to RNP and RDF;
                    RDF may forward to RNP; no other pairing is permitted.

                    The instructions are recorded as the justification for releasing
                    intelligence across an institutional boundary.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Forwarded"),
            @ApiResponse(responseCode = "400", description = "target_institution or instructions missing"),
            @ApiResponse(responseCode = "403", description = "That pairing is not permitted"),
            @ApiResponse(responseCode = "404", description = "No such alert")
    })
    public Map<String, Object> share(@AuthenticationPrincipal AuthPayload user,
                                     @PathVariable UUID id,
                                     @RequestBody ShareAlertRequest request,
                                     HttpServletRequest http) {
        return service.share(user, id, request, RequestContext.from(http));
    }

    // ------------------------------------------------------------------
    // POST /sos and POST /sos/acknowledge were removed in P08.
    //
    // The officer-rescue subsystem protected officers rather than the public and sat
    // outside the prevention-and-tracking mandate. Nothing about the alert pipeline
    // changed with it: alerts are still raised, listed, read, acknowledged and shared
    // by every endpoint above. Only the duress channel and the live agent tracking it
    // drove are gone.
    // ------------------------------------------------------------------
}
