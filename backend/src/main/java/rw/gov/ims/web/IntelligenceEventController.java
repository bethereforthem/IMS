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
import rw.gov.ims.service.IntelligenceEventService;
import rw.gov.ims.service.LocationService;

import java.time.OffsetDateTime;
import java.util.Map;
import java.util.UUID;

/**
 * The intelligence feed and the location trails derived from it.
 */
@RestController
@RequestMapping("/api/v1")
@Tag(name = "Intelligence", description = "Sightings, scans and officer reports, and the location trails they produce.")
public class IntelligenceEventController {

    private final IntelligenceEventService events;
    private final LocationService locations;

    public IntelligenceEventController(IntelligenceEventService events, LocationService locations) {
        this.events = events;
        this.locations = locations;
    }

    @GetMapping("/intelligence/events")
    @PreAuthorize("hasAuthority('source_attribution:read')")
    @Operation(summary = "The intelligence feed",
            description = """
                    Capped at the caller's clearance in SQL — an event classified above
                    it is neither returned nor counted. A page is capped at 100.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Matching events"),
            @ApiResponse(responseCode = "403", description = "Role lacks source_attribution:read")
    })
    public IntelligenceEventService.EventPage list(
            @AuthenticationPrincipal AuthPayload user,
            @RequestParam(name = "source_tag", required = false) String sourceTag,
            @RequestParam(name = "criminal_record_found", required = false) Boolean criminalRecordFound,
            @RequestParam(name = "alert_generated", required = false) Boolean alertGenerated,
            @RequestParam(name = "has_location", required = false) Boolean hasLocation,
            @RequestParam(required = false) OffsetDateTime since,
            @RequestParam(name = "officer_id", required = false) UUID officerId,
            @RequestParam(name = "suspect_id", required = false) UUID suspectId,
            @RequestParam(required = false) String institution,
            @RequestParam(required = false) String q,
            @RequestParam(required = false, defaultValue = "event_timestamp") String sort,
            @RequestParam(required = false, defaultValue = "desc") String order,
            HttpServletRequest http) {
        return events.list(user, sourceTag, criminalRecordFound, alertGenerated, hasLocation,
                since, officerId, suspectId, institution, q, sort, order, Pagination.from(http));
    }

    @GetMapping("/intelligence/events/{id}")
    @PreAuthorize("hasAuthority('source_attribution:read')")
    @Operation(summary = "Read one event", description = "Includes the subject and the reporting officer.")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The event"),
            @ApiResponse(responseCode = "404", description = "No such event")
    })
    public Map<String, Object> get(@AuthenticationPrincipal AuthPayload user,
                                   @PathVariable UUID id,
                                   HttpServletRequest http) {
        return events.get(user, id, RequestContext.from(http));
    }

    @PostMapping("/intelligence/events")
    @PreAuthorize("hasAuthority('intel:events:write')")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Record an event",
            description = """
                    Gated on `intel:events:write`, deliberately not on the read
                    permission that guards the feed: a criminal-record match arriving
                    from a NID or face scan raises a CRITICAL broadcast alert, so write
                    access here is the ability to raise a system-wide alarm.

                    The reporting officer and institution are taken from the token and
                    cannot be supplied.""")
    @ApiResponses({
            @ApiResponse(responseCode = "201", description = "Recorded"),
            @ApiResponse(responseCode = "400", description = "source_tag missing"),
            @ApiResponse(responseCode = "403", description = "Role lacks intel:events:write")
    })
    public Map<String, Object> create(@AuthenticationPrincipal AuthPayload user,
                                      @RequestBody Map<String, Object> body,
                                      HttpServletRequest http) {
        return events.create(user, body, RequestContext.from(http));
    }

    @PatchMapping("/intelligence/events/{id}")
    @PreAuthorize("hasAuthority('source_attribution:read')")
    @Operation(summary = "Amend an event",
            description = "Accepts `notes`, `confidence`, `alert_generated`, `source_tag`, `location_description`, `location_lat` and `location_lng`.")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Updated"),
            @ApiResponse(responseCode = "400", description = "No updatable field supplied"),
            @ApiResponse(responseCode = "404", description = "No such event")
    })
    public Map<String, Object> update(@AuthenticationPrincipal AuthPayload user,
                                      @PathVariable UUID id,
                                      @RequestBody Map<String, Object> body,
                                      HttpServletRequest http) {
        return events.update(user, id, body, RequestContext.from(http));
    }

    @DeleteMapping("/intelligence/events/{id}")
    @PreAuthorize("hasAuthority('admin:write')")
    @Operation(summary = "Delete an event",
            description = "A hard delete, and the only one in the intelligence surface — hence the admin gate.")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Deleted"),
            @ApiResponse(responseCode = "403", description = "Role lacks admin:write"),
            @ApiResponse(responseCode = "404", description = "No such event")
    })
    public Map<String, Object> delete(@AuthenticationPrincipal AuthPayload user,
                                      @PathVariable UUID id,
                                      HttpServletRequest http) {
        return events.delete(user, id, RequestContext.from(http));
    }

    // ------------------------------------------------------------------
    // Location trails
    // ------------------------------------------------------------------

    @GetMapping("/location/recent")
    @Operation(summary = "Recent sightings",
            description = """
                    Requires one of `location:read:all`, `location:read:top_secret`,
                    `location:read:limited` or `location:read:border`; the permission
                    held decides the scope. Limited access sees only what this officer
                    detected plus their own institution's events — the institution lives
                    on the parent event, not on the location row.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Matching records"),
            @ApiResponse(responseCode = "403", description = "Role holds no location:read permission")
    })
    public LocationService.LocationList recent(
            @AuthenticationPrincipal AuthPayload user,
            @RequestParam(name = "suspect_id", required = false) UUID suspectId,
            @RequestParam(required = false) Integer limit) {
        return locations.recent(user, suspectId, limit);
    }

    @GetMapping("/location/suspect/{id}")
    @Operation(summary = "One subject's location trail",
            description = """
                    Requires `location:read:all` or `location:read:limited` — border-only
                    access is not sufficient, since following one person is a different
                    act from watching a crossing point.

                    A written justification of at least 5 characters is required and is
                    recorded against the reader.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The trail"),
            @ApiResponse(responseCode = "400", description = "Justification missing or too short"),
            @ApiResponse(responseCode = "403", description = "Insufficient location permission")
    })
    public LocationService.LocationList forSuspect(
            @AuthenticationPrincipal AuthPayload user,
            @PathVariable UUID id,
            @RequestParam(required = false) String justification,
            HttpServletRequest http) {
        return locations.forSuspect(user, id, justification, RequestContext.from(http));
    }
}
