package rw.gov.ims.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.format.annotation.DateTimeFormat;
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
import rw.gov.ims.dto.transit.CreateTransitRequest;
import rw.gov.ims.dto.transit.TransitResponse;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.TransitService;

import java.time.OffsetDateTime;
import java.util.Map;
import java.util.UUID;

/**
 * The movement register (mandate 2a) — who is going where, and when.
 *
 * <p>Recording a journey runs the register check over the subject. A person with an
 * adverse record cannot be entered as an ordinary traveller: the create response
 * carries the finding and a CRITICAL alert reaches the destination district.
 */
@RestController
@RequestMapping("/api/v1/transit")
@Tag(name = "Transit", description = "Persons in transit across the country.")
public class TransitController {

    private final TransitService service;

    public TransitController(TransitService service) {
        this.service = service;
    }

    @GetMapping
    @PreAuthorize("hasAuthority('transit:read')")
    @Operation(summary = "List transit records",
            description = """
                    Clearance- and institution-scoped in SQL. NISS and RNP see every
                    institution's movements; all others see their own.

                    `adverse_only=true` narrows to journeys by people the register held
                    something against at the time of recording. `limit` is accepted as
                    an alias for `page_size`.""")
    public TransitResponse.Page list(
            @AuthenticationPrincipal AuthPayload user,
            @Parameter(description = "One status or a comma-separated set")
            @RequestParam(required = false) String status,
            @RequestParam(value = "adverse_only", required = false) Boolean adverseOnly,
            @RequestParam(value = "origin_district", required = false) String originDistrict,
            @RequestParam(value = "destination_district", required = false) String destinationDistrict,
            @Parameter(description = "Departures at or after this instant")
            @RequestParam(required = false)
            @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) OffsetDateTime since,
            @Parameter(description = "Name, IMS reference, vehicle plate or carrier")
            @RequestParam(required = false) String q,
            @RequestParam(required = false, defaultValue = "departure_at") String sort,
            @RequestParam(required = false, defaultValue = "desc") String order,
            HttpServletRequest request) {
        return service.list(user, status, adverseOnly, originDistrict, destinationDistrict,
                since, q, sort, order, Pagination.from(request));
    }

    @GetMapping("/stats")
    @PreAuthorize("hasAuthority('transit:read')")
    @Operation(summary = "Movement tiles for the RNP dashboard",
            description = """
                    Journeys today, high-risk journeys still active, subjects currently
                    in transit, and the districts receiving the most arrivals over the
                    last 30 days — the concentration signal a commander can act on
                    before anything has happened there.""")
    public TransitResponse.Stats stats(@AuthenticationPrincipal AuthPayload user) {
        return service.stats(user);
    }

    @GetMapping("/{id}")
    @PreAuthorize("hasAuthority('transit:read')")
    @Operation(summary = "One transit record")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The record"),
            @ApiResponse(responseCode = "403", description = "Out of clearance or out of scope"),
            @ApiResponse(responseCode = "404", description = "No such record")
    })
    public TransitResponse get(@AuthenticationPrincipal AuthPayload user,
                               @PathVariable UUID id,
                               HttpServletRequest request) {
        return service.get(user, id, RequestContext.from(request));
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @PreAuthorize("hasAuthority('transit:write')")
    @Operation(summary = "Record a person in transit",
            description = """
                    The person is resolved against the registry, then checked against
                    everything the register holds — wanted status, active warrants,
                    INTERPOL notices, watchlists, outstanding desertions and unanswered
                    convocations.

                    An adverse finding sets `adverse_record_found`, returns the reasons
                    in `adverse_check`, and raises a CRITICAL alert titled for the
                    DESTINATION district — the officers who need to know are the ones
                    this person is arriving among.""")
    @ApiResponses({
            @ApiResponse(responseCode = "201", description = "Recorded — inspect `adverse_check`"),
            @ApiResponse(responseCode = "400", description = "Unidentifiable person, or an invalid location chain"),
            @ApiResponse(responseCode = "403", description = "Classifying above your clearance")
    })
    public TransitResponse create(@AuthenticationPrincipal AuthPayload user,
                                  @Valid @RequestBody CreateTransitRequest body,
                                  HttpServletRequest request) {
        return service.create(user, body, RequestContext.from(request));
    }

    @PatchMapping("/{id}")
    @PreAuthorize("hasAuthority('transit:write')")
    @Operation(summary = "Amend a journey",
            description = """
                    Reading another institution's record is permitted for NISS and RNP;
                    amending one is not — the register's author owns their entry.

                    Setting status to ARRIVED stamps the arrival time if it is missing,
                    so a journey never reads as complete without a completion.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Amended"),
            @ApiResponse(responseCode = "400", description = "A field that is not updatable, or an invalid value"),
            @ApiResponse(responseCode = "403", description = "Another institution's record")
    })
    public TransitResponse patch(@AuthenticationPrincipal AuthPayload user,
                                 @PathVariable UUID id,
                                 @RequestBody Map<String, Object> updates,
                                 HttpServletRequest request) {
        return service.patch(user, id, updates, RequestContext.from(request));
    }
}
