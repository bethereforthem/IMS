package rw.gov.ims.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import rw.gov.ims.common.Pagination;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.PersonProfile;
import rw.gov.ims.dto.community.CommunityThreatResponse;
import rw.gov.ims.dto.desertion.DesertionResponse;
import rw.gov.ims.dto.suspect.CreateSuspectRequest;
import rw.gov.ims.dto.suspect.SuspectResponse;
import rw.gov.ims.dto.transit.TransitResponse;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.CommunityThreatService;
import rw.gov.ims.service.DesertionService;
import rw.gov.ims.service.PersonMediaService;
import rw.gov.ims.service.SuspectAmendmentService;
import rw.gov.ims.service.SuspectService;
import rw.gov.ims.service.TransitService;

import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/suspects")
@Tag(name = "Suspects", description = "The person-of-interest registry.")
public class SuspectController {

    private final SuspectService service;
    private final PersonMediaService media;
    private final DesertionService desertions;
    private final TransitService transits;
    private final CommunityThreatService communityThreats;
    private final SuspectAmendmentService amendments;

    public SuspectController(SuspectService service, PersonMediaService media,
                             DesertionService desertions, TransitService transits,
                             CommunityThreatService communityThreats,
                             SuspectAmendmentService amendments) {
        this.service = service;
        this.media = media;
        this.desertions = desertions;
        this.transits = transits;
        this.communityThreats = communityThreats;
        this.amendments = amendments;
    }

    // ------------------------------------------------------------------
    // Photographs and identity documents
    // ------------------------------------------------------------------

    @PostMapping(value = "/{id}/media", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize("hasAuthority('person_media:write')")
    @Operation(summary = "Attach a photograph or identity document",
            description = """
                    Stores one still image or scanned document against a registry person,
                    in the PRIVATE `person-media` bucket. Unlike field media there is no
                    public URL: reads are short-lived signed links issued per request.

                    Re-uploading a byte-identical file returns the existing object rather
                    than storing a second copy. Setting `is_primary` demotes the current
                    primary of the same type.

                    Requires clearance for the subject's own record — an officer who may
                    not read a file may not attach to it either.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Stored"),
            @ApiResponse(responseCode = "400", description = "No file, or an invalid media type"),
            @ApiResponse(responseCode = "403", description = "Insufficient clearance"),
            @ApiResponse(responseCode = "404", description = "No such registry record"),
            @ApiResponse(responseCode = "413", description = "File too large"),
            @ApiResponse(responseCode = "415", description = "Unsupported media type"),
            @ApiResponse(responseCode = "503", description = "Object storage not configured")
    })
    public Map<String, Object> uploadMedia(
            @AuthenticationPrincipal AuthPayload user,
            @PathVariable UUID id,
            @RequestPart("file") MultipartFile file,
            @RequestParam(value = "media_type", required = false) String mediaType,
            @RequestParam(value = "capture_source", required = false) String captureSource,
            @RequestParam(value = "is_primary", required = false, defaultValue = "false") boolean primary,
            HttpServletRequest request) {
        return media.upload(user, id, file, mediaType, captureSource, primary,
                RequestContext.from(request));
    }

    @GetMapping("/{id}/desertions")
    @PreAuthorize("hasAuthority('desertion:read')")
    @Operation(summary = "This person's service-desertion history",
            description = """
                    The "Service Record" section of the 360° profile. Scoped exactly like
                    the register itself: a record above the caller's clearance, or
                    belonging to another institution when the caller is not NISS or RNP,
                    is simply absent — it is never revealed by its omission from a count.

                    Served as its own endpoint rather than folded into GET /suspects/{id}
                    so the existing response shape is unchanged for every current caller.""")
    public List<DesertionResponse> desertionsFor(@AuthenticationPrincipal AuthPayload user,
                                                 @PathVariable UUID id) {
        return desertions.forSubject(user, id);
    }

    @GetMapping("/{id}/community-reports")
    @PreAuthorize("hasAnyAuthority('community_threat:read','intel:report')")
    @Operation(summary = "Community reports naming this person",
            description = """
                    The structured half of what village leaders have reported about
                    them (mandate 2f) — the "Community Intelligence" section of the
                    360° profile.

                    The legacy `community_reports` array on GET /suspects/{id} is
                    unchanged and still served from the event notes. This endpoint is
                    additive: P07 migrates writers and readers in separate steps rather
                    than betting they can be swapped in one.

                    A caller without `community_threat:read` sees only reports they
                    filed themselves, and their copy carries no escalation flag.""")
    public List<CommunityThreatResponse> communityReportsFor(
            @AuthenticationPrincipal AuthPayload user,
            @PathVariable UUID id) {
        return communityThreats.forSubject(user, id);
    }

    @GetMapping("/{id}/transits")
    @PreAuthorize("hasAuthority('transit:read')")
    @Operation(summary = "This person's movement timeline",
            description = """
                    Recorded journeys, most recent first — the "when they are going"
                    half of the register. Scoped exactly like the movement register
                    itself, and served separately so GET /suspects/{id} keeps the
                    response shape every existing caller reads.""")
    public List<TransitResponse> transitsFor(@AuthenticationPrincipal AuthPayload user,
                                             @PathVariable UUID id) {
        return transits.forSubject(user, id);
    }

    @GetMapping("/{id}/profile")
    @PreAuthorize("hasAuthority('suspects:read')")
    @Operation(summary = "This person's extended civil profile",
            description = """
                    Parents, spouse, birth/residence/domicile chains, contact details,
                    occupation and education — the "Civil Profile" section of the 360°
                    view.

                    Guarded by the same checks as GET /suspects/{id}: the caller's
                    clearance must reach the record, and a TOP_SECRET file still requires
                    a justification, which is why that parameter is accepted here too.

                    Returns 200 with a null body when the person has no profile row, or
                    when the optional person_profiles table is absent — a missing side
                    table must not turn a file read into an error.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The profile, or null"),
            @ApiResponse(responseCode = "403", description = "Clearance too low, or justification missing for a TOP_SECRET file"),
            @ApiResponse(responseCode = "404", description = "No such registry record")
    })
    public PersonProfile profileFor(@AuthenticationPrincipal AuthPayload user,
                                    @PathVariable UUID id,
                                    @Parameter(description = "Required to read a TOP_SECRET file.")
                                    @RequestParam(required = false) String justification,
                                    HttpServletRequest http) {
        return service.profile(user, id, justification, RequestContext.from(http));
    }

    @GetMapping("/{id}/media")
    @PreAuthorize("hasAuthority('person_media:read')")
    @Operation(summary = "List a person's photographs and documents",
            description = """
                    Metadata plus a freshly signed URL per object, valid for five minutes.
                    Listing is itself a read of biometric data and is audited as one.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Objects"),
            @ApiResponse(responseCode = "403", description = "Insufficient clearance"),
            @ApiResponse(responseCode = "404", description = "No such registry record")
    })
    public List<Map<String, Object>> listMedia(@AuthenticationPrincipal AuthPayload user,
                                               @PathVariable UUID id,
                                               HttpServletRequest request) {
        return media.list(user, id, RequestContext.from(request));
    }

    @GetMapping
    @PreAuthorize("hasAuthority('suspects:read')")
    @Operation(summary = "List registry entries",
            description = """
                    Results are filtered by the caller's clearance in SQL, so the total
                    reflects only records the caller may see. `name` matches full name,
                    IMS reference and aliases.

                    `limit` is accepted as an alias for `page_size`.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Matching entries"),
            @ApiResponse(responseCode = "403", description = "Role lacks suspects:read")
    })
    public SuspectService.SuspectPage list(
            @AuthenticationPrincipal AuthPayload user,
            @RequestParam(required = false) String status,
            @Parameter(description = "Matches full name, IMS reference or any alias.")
            @RequestParam(required = false) String name,
            @RequestParam(name = "clearance_level", required = false) String clearanceLevel,
            @RequestParam(required = false) String institution,
            HttpServletRequest http) {
        return service.list(user, status, name, clearanceLevel, institution, Pagination.from(http));
    }

    @GetMapping("/{id}")
    @PreAuthorize("hasAuthority('suspects:read')")
    @Operation(summary = "Read one registry entry",
            description = """
                    Subject to two checks beyond the permission: the caller's clearance must
                    reach the record's classification, and a TOP_SECRET file additionally
                    requires a written justification of at least 10 characters, recorded
                    against the reader. Both refusals are audited.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The entry"),
            @ApiResponse(responseCode = "403", description = "Clearance too low, or justification missing for a TOP_SECRET file"),
            @ApiResponse(responseCode = "404", description = "No such entry")
    })
    public SuspectResponse get(@AuthenticationPrincipal AuthPayload user,
                               @PathVariable UUID id,
                               @Parameter(description = "Required to read a TOP_SECRET file.")
                               @RequestParam(required = false) String justification,
                               HttpServletRequest http) {
        return service.get(user, id, justification, RequestContext.from(http));
    }

    @PostMapping
    @PreAuthorize("hasAuthority('suspects:write')")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Create a registry entry",
            description = """
                    The IMS reference and full name are generated by the database and must
                    not be supplied. Address chains are re-validated against the official
                    Rwandan location dataset before anything is written.""")
    @ApiResponses({
            @ApiResponse(responseCode = "201", description = "Created"),
            @ApiResponse(responseCode = "400", description = "Validation failed, including an unrecognised location chain"),
            @ApiResponse(responseCode = "403", description = "Role lacks suspects:write")
    })
    public SuspectResponse create(@AuthenticationPrincipal AuthPayload user,
                                  @Valid @RequestBody CreateSuspectRequest request,
                                  HttpServletRequest http) {
        return service.create(user, request, RequestContext.from(http));
    }

    // ------------------------------------------------------------------
    // Amendments
    //
    // There is deliberately no PATCH /suspects/{id}. A registry record is the
    // identity every other institution resolves against, so it is not edited in
    // place — an amendment is proposed by the officer who registered the file and
    // takes effect only when their institution's command rank approves it.
    // ------------------------------------------------------------------

    @GetMapping("/amendments/queue")
    @PreAuthorize("hasAuthority('suspects:amend:approve')")
    @Operation(summary = "Amendments awaiting this reviewer's decision",
            description = """
                    Scoped to files the reviewer's own institution owns. A NISS_DIRECTOR,
                    who holds suspects:classify, reviews across institutions.""")
    public List<SuspectAmendmentService.AmendmentView> amendmentQueue(
            @AuthenticationPrincipal AuthPayload user) {
        return amendments.queue(user);
    }

    @GetMapping("/amendments/mine")
    @PreAuthorize("hasAuthority('suspects:read')")
    @Operation(summary = "Amendments this officer has raised, with their outcomes")
    public List<SuspectAmendmentService.AmendmentView> myAmendments(
            @AuthenticationPrincipal AuthPayload user) {
        return amendments.mine(user);
    }

    @GetMapping("/{id}/amendments")
    @PreAuthorize("hasAuthority('suspects:read')")
    @Operation(summary = "Amendment history of one file — who changed it, when and why")
    public List<SuspectAmendmentService.AmendmentView> amendmentHistory(
            @AuthenticationPrincipal AuthPayload user, @PathVariable UUID id) {
        return amendments.history(user, id);
    }

    @GetMapping("/{id}/amendments/rights")
    @PreAuthorize("hasAuthority('suspects:read')")
    @Operation(summary = "Whether this caller may amend or review this file",
            description = "Drives the edit affordance, so the UI never offers an action "
                    + "the server will refuse.")
    public SuspectAmendmentService.AmendmentRights amendmentRights(
            @AuthenticationPrincipal AuthPayload user, @PathVariable UUID id) {
        return amendments.rights(user, id);
    }

    @PostMapping("/{id}/amendments")
    @PreAuthorize("hasAuthority('suspects:write')")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Propose an amendment to a registry entry",
            description = """
                    Only the officer who registered the record may propose one, a written
                    reason of at least 10 characters is mandatory, and one file may carry
                    only one open proposal. Nothing on the record changes until a reviewer
                    approves it.""")
    @ApiResponses({
            @ApiResponse(responseCode = "201", description = "Raised, awaiting approval"),
            @ApiResponse(responseCode = "400", description = "No reason, no actual change, or one already open"),
            @ApiResponse(responseCode = "403", description = "Caller did not register this record")
    })
    public SuspectAmendmentService.AmendmentView proposeAmendment(
            @AuthenticationPrincipal AuthPayload user,
            @PathVariable UUID id,
            @RequestBody AmendmentRequest body,
            HttpServletRequest http) {
        return amendments.propose(user, id, body.changes(), body.reason(),
                RequestContext.from(http));
    }

    @PostMapping("/amendments/{requestId}/approve")
    @PreAuthorize("hasAuthority('suspects:amend:approve')")
    @Operation(summary = "Approve an amendment and write it onto the record",
            description = "Refused if the reviewer raised it themselves, or if the "
                    + "amendment changes the classification and they lack suspects:classify.")
    public SuspectAmendmentService.AmendmentView approveAmendment(
            @AuthenticationPrincipal AuthPayload user,
            @PathVariable UUID requestId,
            @RequestBody(required = false) DecisionRequest body,
            HttpServletRequest http) {
        return amendments.approve(user, requestId, body == null ? null : body.note(),
                RequestContext.from(http));
    }

    @PostMapping("/amendments/{requestId}/reject")
    @PreAuthorize("hasAuthority('suspects:amend:approve')")
    @Operation(summary = "Reject an amendment, leaving the record untouched")
    public SuspectAmendmentService.AmendmentView rejectAmendment(
            @AuthenticationPrincipal AuthPayload user,
            @PathVariable UUID requestId,
            @RequestBody(required = false) DecisionRequest body,
            HttpServletRequest http) {
        return amendments.reject(user, requestId, body == null ? null : body.note(),
                RequestContext.from(http));
    }

    @PostMapping("/amendments/{requestId}/withdraw")
    @PreAuthorize("hasAuthority('suspects:write')")
    @Operation(summary = "Take back an amendment you raised, while it is still open")
    public SuspectAmendmentService.AmendmentView withdrawAmendment(
            @AuthenticationPrincipal AuthPayload user,
            @PathVariable UUID requestId,
            HttpServletRequest http) {
        return amendments.withdraw(user, requestId, RequestContext.from(http));
    }

    /** {@code changes} is field → proposed value; the server diffs it against the record. */
    public record AmendmentRequest(Map<String, Object> changes, String reason) {
    }

    public record DecisionRequest(String note) {
    }
}
