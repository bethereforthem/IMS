package rw.gov.ims.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.ClearanceCheckService;

import java.util.Map;

/**
 * "Is this person clear?" — mandate clause 7.
 *
 * <p>One endpoint for the whole country. Every authenticated operational role may call
 * it; what comes back is decided by the caller's permissions and clearance, never by
 * anything in the request.
 */
@RestController
@RequestMapping("/api/v1")
@Tag(name = "Clearance check",
        description = "The universal checkpoint check, at the caller's disclosure tier.")
public class ClearanceCheckController {

    private final ClearanceCheckService clearance;

    public ClearanceCheckController(ClearanceCheckService clearance) {
        this.clearance = clearance;
    }

    /**
     * The permission gate is the union of the three tiers, so every operational role
     * reaches the endpoint and each is answered at its own level. SYSTEM_ADMIN holds
     * none of the three and is refused here — see
     * {@link ClearanceCheckService#maxTierFor}.
     */
    @PostMapping("/clearance-check")
    @PreAuthorize("hasAnyAuthority('suspects:read','nid:scan','nid:scan:result_only')")
    @Operation(summary = "Check whether a person is clear",
            description = """
                    Supply **exactly one** identifier: `national_id`, `passport`, `phone`,
                    `full_name` or `subject_id`. Optional `location_lat`, `location_lng`
                    and `location_description` place the check.

                    **Verdicts.** `CLEAR` — the register holds nothing. `NOT_CLEAR` — an
                    adverse record: wanted or Interpol-flagged status, an active warrant,
                    an Interpol notice, a watchlist entry, an open desertion, an
                    unanswered convocation, or an active or escaped custody spell.
                    `PARTIAL` — something to note rather than to stop for: an open journey
                    or community report, more than one person matching the identifier, or
                    a source that could not answer.

                    **Tiers**, chosen server-side from the caller's permissions and never
                    from the request:
                    * `RESULT_ONLY` (`nid:scan:result_only`) — verdict, threat level and
                      owning institution. No identity, no reasons.
                    * `STANDARD` (`nid:scan`) — plus record kinds and dates. No case
                      content.
                    * `FULL` (`suspects:read` and clearance for the subject) — the 360°
                      profile.

                    A subject classified above the caller drops the response to
                    `RESULT_ONLY` whatever permissions the caller holds.

                    **Withheld records.** A record the caller may not read still makes the
                    person `NOT_CLEAR`; the response sets `withheld: true` and discloses
                    nothing else about it. This is the system's one deliberate
                    existence-disclosure channel, and every check records `withheld` in
                    the audit log.

                    **Matching is exact.** No prefix, no wildcard, no similarity. Volume
                    is rate-limited per user and abnormal patterns file a SIEM detection.

                    A hit on a wanted, Interpol-flagged or escaped subject records a
                    GPS-tagged sighting and raises a CRITICAL alert targeted at RNP, NISS,
                    the owning institution and the checking officer's own.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The verdict, at the caller's tier"),
            @ApiResponse(responseCode = "400", description = "No identifier, more than one, or one that is too short"),
            @ApiResponse(responseCode = "403", description = "Role holds none of the three tier permissions"),
            @ApiResponse(responseCode = "429", description = "Per-user rate limit reached")
    })
    public Map<String, Object> check(@AuthenticationPrincipal AuthPayload user,
                                     @RequestBody Map<String, Object> body,
                                     HttpServletRequest http) {
        return clearance.check(user, body, RequestContext.from(http));
    }
}
