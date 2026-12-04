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
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import rw.gov.ims.common.Pagination;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.dto.community.CommunityThreatResponse;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.CommunityThreatService;

import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * The community threat register (mandate 2f).
 *
 * <p>Two audiences on one set of paths. A caller with {@code community_threat:read} —
 * RNP, RIB and NISS — reads the national channel. A village leader holds only
 * {@code intel:report} and is narrowed in SQL to the reports they filed themselves,
 * with the escalation flags and review notes elided from their copy.
 *
 * <p>Filing a report is not here: it stays on {@code POST /api/v1/patrol/report}, which
 * is the form village leaders already use and the one place identity resolution
 * happens. This controller is the read, filter, triage and own-area surface P07 owes
 * that channel.
 */
@RestController
@RequestMapping("/api/v1/community-reports")
@Tag(name = "Community reports",
        description = "Village leader insecurity reports as first-class register records.")
public class CommunityThreatController {

    private final CommunityThreatService service;

    public CommunityThreatController(CommunityThreatService service) {
        this.service = service;
    }

    @GetMapping
    @PreAuthorize("hasAnyAuthority('community_threat:read','intel:report')")
    @Operation(summary = "List community threat reports",
            description = """
                    Filtered by the caller's clearance AND scope in SQL, so the total
                    reflects only records the caller may see.

                    A caller without `community_threat:read` sees only the reports they
                    filed. `own_reports_only` in the response says which of the two
                    listings this is. `limit` is accepted as an alias for `page_size`.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The register"),
            @ApiResponse(responseCode = "403", description = "Neither community_threat:read nor intel:report")
    })
    public CommunityThreatResponse.Page list(
            @AuthenticationPrincipal AuthPayload user,
            @Parameter(description = "One status or a comma-separated set")
            @RequestParam(required = false) String status,
            @Parameter(description = "THEFT | DRUG_DEALING | GBV | ... — see /types")
            @RequestParam(value = "insecurity_type", required = false) String insecurityType,
            @Parameter(description = "Only reports on a person carrying an adverse record. "
                    + "Ignored for an own-reports caller.")
            @RequestParam(value = "escalated_only", required = false) Boolean escalatedOnly,
            @RequestParam(required = false) String district,
            @RequestParam(required = false) String village,
            @Parameter(description = "ISO-8601 instant, inclusive")
            @RequestParam(required = false) String from,
            @Parameter(description = "ISO-8601 instant, exclusive")
            @RequestParam(required = false) String to,
            @Parameter(description = "Name, IMS reference, reported name or description")
            @RequestParam(required = false) String q,
            @RequestParam(required = false, defaultValue = "reported_at") String sort,
            @RequestParam(required = false, defaultValue = "desc") String order,
            HttpServletRequest request) {
        return service.list(user, status, insecurityType, escalatedOnly, district, village,
                from, to, q, sort, order, Pagination.from(request));
    }

    @GetMapping("/stats")
    @PreAuthorize("hasAnyAuthority('community_threat:read','intel:report')")
    @Operation(summary = "Register totals for the dashboard tiles",
            description = """
                    Counted in SQL under the same scope as the listing, so the tiles
                    cannot disclose a record the list hides.""")
    public CommunityThreatResponse.Stats stats(
            @AuthenticationPrincipal AuthPayload user,
            @RequestParam(required = false) String village) {
        return service.stats(user, village);
    }

    @GetMapping("/types")
    @PreAuthorize("hasAnyAuthority('community_threat:read','intel:report')")
    @Operation(summary = "Insecurity categories present in the caller's scope",
            description = """
                    Derived from the data rather than a hardcoded list: the category
                    vocabulary is free text so that adding one does not need a
                    migration, and a filter dropdown must follow it.""")
    public Map<String, List<String>> types(@AuthenticationPrincipal AuthPayload user) {
        return Map.of("insecurity_types", service.insecurityTypes(user));
    }

    @GetMapping("/village-register")
    @PreAuthorize("hasAuthority('village_register:read')")
    @Operation(summary = "Who in my own village is on the register",
            description = """
                    Status level only — name, registry status, threat level, how many of
                    the channel's reports name them, and whether they carry an adverse
                    record somewhere. Never an institution, a case, a clearance or the
                    content of another leader's report.

                    Bounded to people the community channel itself put on the register.
                    Widening it to every registry person resident in the village would
                    turn the deliberately non-enumerable screening endpoint into an
                    enumeration oracle with one extra step.

                    The area comes from `users.area_village`; a leader who has never
                    been assigned one falls back to the villages they have filed reports
                    in, and a leader with neither gets an empty register — never the
                    whole country. `area_source` says which of the three it was.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The own-area register"),
            @ApiResponse(responseCode = "403", description = "Missing village_register:read")
    })
    public CommunityThreatResponse.VillagePage villageRegister(
            @AuthenticationPrincipal AuthPayload user) {
        return service.villageRegister(user);
    }

    @GetMapping("/{id}")
    @PreAuthorize("hasAnyAuthority('community_threat:read','intel:report')")
    @Operation(summary = "One community report",
            description = """
                    A record above the caller's clearance, or another leader's report
                    read by an own-scope caller, returns 403 and is audited as
                    COMMUNITY_REPORT_READ_DENIED.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The record"),
            @ApiResponse(responseCode = "403", description = "Out of clearance or out of scope"),
            @ApiResponse(responseCode = "404", description = "No such record")
    })
    public CommunityThreatResponse get(@AuthenticationPrincipal AuthPayload user,
                                       @PathVariable UUID id,
                                       HttpServletRequest request) {
        return service.get(user, id, RequestContext.from(request));
    }

    @PatchMapping("/{id}")
    @PreAuthorize("hasAuthority('community_threat:write')")
    @Operation(summary = "Triage a community report",
            description = """
                    UNDER_REVIEW | ACTIONED | DISMISSED | ESCALATED_TO_CASE.

                    DISMISSED requires `review_notes` and ESCALATED_TO_CASE requires
                    `case_id`. DISMISSED is not a delete: a report that turns out to be
                    a neighbour dispute is itself intelligence about the reporter.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Triaged"),
            @ApiResponse(responseCode = "400", description = "Invalid status, or a missing reason/case"),
            @ApiResponse(responseCode = "403", description = "Missing community_threat:write")
    })
    public CommunityThreatResponse review(@AuthenticationPrincipal AuthPayload user,
                                          @PathVariable UUID id,
                                          @RequestBody Map<String, Object> body,
                                          HttpServletRequest request) {
        return service.review(user, id, body, RequestContext.from(request));
    }

    @GetMapping("/signals")
    @PreAuthorize("hasAuthority('intelligence:search')")
    @Operation(summary = "Community reports as a labelled ML signal source",
            description = """
                    The P13 feature set reads this. Subject keys and categorical
                    features only — no names, no descriptions, no civil profile.

                    `signal_source` is carried explicitly rather than assumed: a model
                    trained on community reports and institutional records mixed
                    together cannot be told which of the two it learned from, and the
                    community channel's precision profile is not an investigator's.""")
    public Map<String, Object> signals(
            @Parameter(description = "ISO-8601 instant; defaults to the whole corpus")
            @RequestParam(required = false) String since) {
        List<Map<String, Object>> rows = service.featureSignals(since);
        return Map.of("signal_source", "COMMUNITY_REPORT",
                "count", rows.size(),
                "signals", rows);
    }
}
