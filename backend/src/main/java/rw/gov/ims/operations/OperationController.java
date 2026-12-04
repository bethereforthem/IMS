package rw.gov.ims.operations;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import rw.gov.ims.common.ErrorResponse;
import rw.gov.ims.intel.MissingTable;
import rw.gov.ims.operations.OpsModels.BatchRequest;
import rw.gov.ims.operations.OpsModels.CreateOperationRequest;
import rw.gov.ims.operations.OpsModels.OperationList;
import rw.gov.ims.operations.OpsModels.PhasesRequest;
import rw.gov.ims.operations.OpsModels.Plan;
import rw.gov.ims.operations.OpsModels.RestoreRequest;
import rw.gov.ims.operations.OpsModels.SaveResult;
import rw.gov.ims.operations.OpsModels.TransitionRequest;
import rw.gov.ims.operations.OpsModels.UpdateOperationRequest;
import rw.gov.ims.operations.OpsModels.VersionList;
import rw.gov.ims.operations.OpsModels.VersionSnapshot;
import rw.gov.ims.security.AuthPayload;

import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Operations Planning &amp; Monitoring Map: plans, lifecycle, map objects, versions.
 *
 * <p>Role permission is checked here ({@code ops:read}, {@code ops:plan}); institution,
 * clearance, releasability and lifecycle rules are the service's (see
 * {@link OperationAccess}). All object edits go through one batch endpoint, so a
 * cordon pair, a search grid or an undo is saved as a single version.
 */
@RestController
@RequestMapping("/api/v1/operations")
@Tag(name = "Operations", description = "Operation planning map: plans, symbols, graphics, lifecycle and history.")
public class OperationController {

    private static final Logger log = LoggerFactory.getLogger(OperationController.class);

    private final OperationService service;

    public OperationController(OperationService service) {
        this.service = service;
    }

    @GetMapping
    @PreAuthorize("hasAuthority('ops:read')")
    @Operation(summary = "List operations",
            description = "Operations the caller's institution leads or takes part in, at or below their clearance.")
    public OperationList list(@AuthenticationPrincipal AuthPayload user,
                              @RequestParam(required = false) String status) {
        return service.list(user, status);
    }

    @GetMapping("/meta")
    @PreAuthorize("hasAuthority('ops:read')")
    @Operation(summary = "Values the create form offers",
            description = "Operation types, institutions and the classifications this caller may assign.")
    public Map<String, Object> meta(@AuthenticationPrincipal AuthPayload user) {
        return Map.of(
                "op_types", OperationService.OP_TYPES.stream().sorted().toList(),
                "institutions", List.of("RNP", "RIB", "RDF", "NISS", "RCS"),
                "classifications", OperationService.classifications(user),
                "institution", user.institution() == null ? "" : user.institution());
    }

    @PostMapping
    @PreAuthorize("hasAuthority('ops:plan')")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Create an operation",
            description = "The caller's institution leads it and the caller is its first commander. Starts as DRAFT.")
    public Plan create(@AuthenticationPrincipal AuthPayload user, @RequestBody CreateOperationRequest request) {
        return service.create(user, request);
    }

    @GetMapping("/{id}")
    @PreAuthorize("hasAuthority('ops:read')")
    @Operation(summary = "Open a plan",
            description = """
                    The operation, its phases and the objects the caller may see. `withheld` counts objects
                    that exist but are above the caller's clearance or not released to their institution.
                    An operation the caller may not see is reported as 404, and the attempt is audited.""")
    public Plan get(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id) {
        return service.plan(user, id);
    }

    @PatchMapping("/{id}")
    @PreAuthorize("hasAuthority('ops:plan')")
    @Operation(summary = "Change operation details",
            description = "Lead institution only. Once approved, `reason` is required and the change is an amendment.")
    public Plan update(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id,
                       @RequestBody UpdateOperationRequest request) {
        return service.update(user, id, request);
    }

    @PutMapping("/{id}/phases")
    @PreAuthorize("hasAuthority('ops:plan')")
    @Operation(summary = "Replace the phase list", description = "Order of the list is the phase order.")
    public Plan phases(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id,
                       @RequestBody PhasesRequest request) {
        return service.replacePhases(user, id, request);
    }

    @PostMapping("/{id}/objects/batch")
    @PreAuthorize("hasAuthority('ops:plan')")
    @Operation(summary = "Save map objects",
            description = """
                    Create, replace or delete any number of objects as one version. Ids are client-generated
                    UUIDs; replacing a deleted id restores it (this is how undo works). Send `base_rev` to be
                    told (409) when someone else changed the object first. Once the plan is approved, `reason`
                    is required and the save is a numbered amendment.""")
    public SaveResult saveObjects(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id,
                                  @RequestBody BatchRequest request) {
        return service.saveObjects(user, id, request);
    }

    @PostMapping("/{id}/transition")
    @PreAuthorize("hasAuthority('ops:read')")
    @Operation(summary = "Move the plan through its lifecycle",
            description = """
                    `action` is SUBMIT, RETURN, APPROVE, ACTIVATE, COMPLETE or ARCHIVE. The person who submitted
                    a plan cannot approve it. RETURN needs a `reason`.""")
    public Plan transition(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id,
                           @RequestBody TransitionRequest request) {
        return service.transition(user, id, request.action(), request.reason());
    }

    @GetMapping("/{id}/versions")
    @PreAuthorize("hasAuthority('ops:read')")
    @Operation(summary = "Version history", description = "Newest first. Amendments are flagged and numbered.")
    public VersionList versions(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id) {
        return service.versions(user, id);
    }

    @GetMapping("/{id}/versions/{version}")
    @PreAuthorize("hasAuthority('ops:read')")
    @Operation(summary = "One stored version", description = "Filtered to what the caller may see today.")
    public VersionSnapshot version(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id,
                                   @PathVariable int version) {
        return service.version(user, id, version);
    }

    @PostMapping("/{id}/versions/{version}/restore")
    @PreAuthorize("hasAuthority('ops:plan')")
    @Operation(summary = "Restore a version",
            description = "Saved as a new version. Objects the caller may not edit are left as they are.")
    public Plan restore(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id,
                        @PathVariable int version, @RequestBody(required = false) RestoreRequest request) {
        return service.restore(user, id, version, request == null ? null : request.reason());
    }

    /**
     * The tables come from a migration applied by hand. Until it is, say so plainly
     * instead of returning a 500 that looks like a bug.
     */
    @ExceptionHandler(DataAccessException.class)
    public ResponseEntity<ErrorResponse> dataAccess(DataAccessException e) {
        if (MissingTable.is(e)) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).body(ErrorResponse.of(
                    "The operations map is not installed on this database yet. "
                            + "Apply database/migrations/20261204_operations_map.sql."));
        }
        if (e instanceof DataIntegrityViolationException) {
            log.warn("[operations] data integrity violation", e);
            return ResponseEntity.status(HttpStatus.CONFLICT)
                    .body(ErrorResponse.of("The request conflicts with existing data"));
        }
        log.error("[operations] database error", e);
        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                .body(ErrorResponse.of("Internal server error"));
    }
}
