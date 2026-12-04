package rw.gov.ims.web;

import io.swagger.v3.oas.annotations.Operation;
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
import org.springframework.web.bind.annotation.RestController;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.PolicyService;

import java.util.List;
import java.util.UUID;

/**
 * The policy acceptance gate and the administrative side that publishes it.
 *
 * <p>Both halves live here because they are the same table seen from two ends. The
 * operator endpoints under {@code /policies} are open to any authenticated caller —
 * gating them on a permission would lock out exactly the roles that have to pass
 * through the gate. The {@code /admin/policies} half is gated on {@code admin:read} /
 * {@code admin:write}.
 */
@RestController
@RequestMapping("/api/v1")
@Tag(name = "Policies", description = "Policy acceptance gate and policy publication.")
public class PolicyController {

    private final PolicyService policies;

    public PolicyController(PolicyService policies) {
        this.policies = policies;
    }

    // ── Operator-facing ──────────────────────────────────────────────────────

    @GetMapping("/policies/pending")
    @Operation(summary = "Policies awaiting this operator's acceptance",
            description = """
                    Active policy documents the caller has not yet accepted.

                    Deliberately open to any authenticated caller: this is the gate every
                    role must pass, so it cannot itself require a permission.

                    `all_accepted` is true when nothing is outstanding — including on an
                    estate with no active policies at all, where there is nothing to gate
                    on. `accepted_count` counts only acceptances matching a currently
                    active document, so an acceptance of a superseded version does not
                    clear today's gate.""")
    @ApiResponses({@ApiResponse(responseCode = "200", description = "Outstanding policies")})
    public PolicyService.Pending pending(@AuthenticationPrincipal AuthPayload user) {
        return policies.pending(user);
    }

    public record AcceptRequest(List<UUID> policy_ids) {
    }

    @PostMapping("/policies/accept")
    @Operation(summary = "Accept policies",
            description = """
                    Records acceptance of the supplied documents and sets the caller's
                    `has_accepted_policies` flag, which is embedded in the next access
                    token so the gate is skipped without a query.

                    The submitted IDs are re-read and filtered to active documents rather
                    than trusted — an acceptance is a legal record, and accepting an
                    arbitrary or superseded ID would forge one. Re-accepting a document
                    already accepted is a no-op, so a double submission is not an error.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Acceptance recorded"),
            @ApiResponse(responseCode = "400", description = "No policy_ids, or none of them name an active policy")
    })
    public PolicyService.Accepted accept(@AuthenticationPrincipal AuthPayload user,
                                         @RequestBody(required = false) AcceptRequest body,
                                         HttpServletRequest http) {
        if (body == null) {
            throw ApiException.badRequest("policy_ids array is required");
        }
        return policies.accept(user, body.policy_ids(), RequestContext.from(http));
    }

    // ── Administrative ───────────────────────────────────────────────────────

    @GetMapping("/admin/policies")
    @PreAuthorize("hasAuthority('admin:read')")
    @Operation(summary = "List every policy version",
            description = """
                    All versions ever issued, ordered by type then newest version first,
                    each with the number of operators who accepted it.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The register"),
            @ApiResponse(responseCode = "403", description = "Role lacks admin:read")
    })
    public PolicyService.PolicyList list() {
        return policies.list();
    }

    @GetMapping("/admin/policies/{id}")
    @PreAuthorize("hasAuthority('admin:read')")
    @Operation(summary = "One policy version with its acceptance history",
            description = """
                    `acceptances` is capped at the 100 most recent and is therefore a
                    sample, not a total — read `acceptance_count` for the true figure.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The document and who accepted it"),
            @ApiResponse(responseCode = "403", description = "Role lacks admin:read"),
            @ApiResponse(responseCode = "404", description = "No such policy")
    })
    public PolicyService.PolicyDetail get(@PathVariable UUID id) {
        return policies.get(id);
    }

    @PostMapping("/admin/policies")
    @PreAuthorize("hasAuthority('admin:write')")
    @Operation(summary = "Publish the next version of a policy type",
            description = """
                    Inserts a new active version and deactivates every earlier one of the
                    same type, which is what forces the estate to re-accept. The version
                    number follows the highest yet issued for the type and cannot be set
                    by the caller.

                    `policy_type` must be one of TERMS_OF_SERVICE, PRIVACY_POLICY,
                    SECURITY_POLICY or LOCATION_SHARING_POLICY. `effective_date` defaults
                    to today.""")
    @ApiResponses({
            @ApiResponse(responseCode = "201", description = "Published"),
            @ApiResponse(responseCode = "400", description = "Unknown policy_type, or a required field is missing"),
            @ApiResponse(responseCode = "403", description = "Role lacks admin:write")
    })
    public ResponseEntity<PolicyService.PolicyView> publish(
            @AuthenticationPrincipal AuthPayload user,
            @RequestBody(required = false) PolicyService.PublishRequest body,
            HttpServletRequest http) {
        PolicyService.PolicyView created = policies.publish(user, body, RequestContext.from(http));
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @PatchMapping("/admin/policies/{id}")
    @PreAuthorize("hasAuthority('admin:write')")
    @Operation(summary = "Amend a policy version in place",
            description = """
                    Corrects presentation fields on an existing version. Omitted or blank
                    fields are left alone rather than nulled.

                    This does not bump the version and therefore does not force
                    re-acceptance — publish a new version for a change that materially
                    alters what operators agreed to.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Updated"),
            @ApiResponse(responseCode = "403", description = "Role lacks admin:write"),
            @ApiResponse(responseCode = "404", description = "No such policy")
    })
    public PolicyService.PolicyView update(@AuthenticationPrincipal AuthPayload user,
                                           @PathVariable UUID id,
                                           @RequestBody(required = false) PolicyService.UpdateRequest body,
                                           HttpServletRequest http) {
        return policies.update(user, id, body, RequestContext.from(http));
    }
}
