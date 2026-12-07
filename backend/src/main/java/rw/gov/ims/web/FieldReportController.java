package rw.gov.ims.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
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
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.FieldReportService;

import java.util.Map;
import java.util.UUID;

/**
 * Field incident reports filed by officers in the field — what the Field Incidents
 * page of every institution lists and maps.
 *
 * <p>The service, repository and table existed, but no endpoint exposed them after
 * the move from the Next.js route handlers to this backend, so those pages had
 * nothing to load. Scope rules (NISS sees all institutions; others their own) live
 * in {@link FieldReportService}.
 */
@RestController
@RequestMapping("/api/v1/field-reports")
@Tag(name = "Field reports", description = "Incident reports filed by officers in the field.")
public class FieldReportController {

    private final FieldReportService service;

    public FieldReportController(FieldReportService service) {
        this.service = service;
    }

    @GetMapping
    @PreAuthorize("hasAuthority('field_reports:read')")
    @Operation(summary = "List field reports", description = "Newest first. Filter by `status` and `priority`.")
    public FieldReportService.ReportPage list(@AuthenticationPrincipal AuthPayload user,
                                              @RequestParam(required = false) String status,
                                              @RequestParam(required = false) String priority,
                                              HttpServletRequest http) {
        return service.list(user, status, priority, Pagination.from(http));
    }

    @GetMapping("/{id}")
    @PreAuthorize("hasAuthority('field_reports:read')")
    @Operation(summary = "One field report")
    public Map<String, Object> get(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id) {
        return service.get(user, id);
    }

    @PostMapping
    @PreAuthorize("hasAuthority('field_reports:write')")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "File a field report")
    public Map<String, Object> create(@AuthenticationPrincipal AuthPayload user, @RequestBody Map<String, Object> body,
                                      HttpServletRequest http) {
        return service.create(user, body, RequestContext.from(http));
    }

    @PatchMapping("/{id}")
    @PreAuthorize("hasAuthority('field_reports:write')")
    @Operation(summary = "Update a field report")
    public Map<String, Object> update(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id,
                                      @RequestBody Map<String, Object> body, HttpServletRequest http) {
        return service.update(user, id, body, RequestContext.from(http));
    }

    @PostMapping("/{id}/close")
    @PreAuthorize("hasAuthority('field_reports:write')")
    @Operation(summary = "Close a field report")
    public Map<String, Object> close(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id,
                                     HttpServletRequest http) {
        return service.close(user, id, RequestContext.from(http));
    }

    @PatchMapping("/{id}/assign")
    @PreAuthorize("hasAuthority('field_reports:assign')")
    @Operation(summary = "Assign officers to a field report", description = "Body: `assigned_to` (user ids), optional `status`.")
    public Map<String, Object> assign(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id,
                                      @RequestBody Map<String, Object> body, HttpServletRequest http) {
        return service.assign(user, id, body, RequestContext.from(http));
    }
}
