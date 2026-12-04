package rw.gov.ims.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.Pagination;
import rw.gov.ims.domain.IntelReport;
import rw.gov.ims.intel.IntelAccess;
import rw.gov.ims.intel.IntelActivityLogger;
import rw.gov.ims.intel.IntelFilters;
import rw.gov.ims.intel.IntelService;
import rw.gov.ims.intel.Timestamps;
import rw.gov.ims.intel.graph.CorrelationDetector;
import rw.gov.ims.intel.graph.GraphAccumulator;
import rw.gov.ims.intel.graph.IntelContext;
import rw.gov.ims.intel.graph.IntelGraphBuilder;
import rw.gov.ims.intel.model.GeoPoint;
import rw.gov.ims.intel.model.GraphNode;
import rw.gov.ims.intel.model.IntelGraph;
import rw.gov.ims.intel.model.NodeIds;
import rw.gov.ims.intel.model.SearchFilters;
import rw.gov.ims.intel.model.SearchHit;
import rw.gov.ims.intel.report.IntelReportService;
import rw.gov.ims.intel.search.IntelSearchService;
import rw.gov.ims.security.AuthPayload;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * The cross-institution intelligence layer.
 *
 * <p>Read-only over the operational tables. Nodes and edges are derived per request and
 * never stored, and every one of them carries a provenance back to the source row.
 *
 * <p>Node ids are passed as query parameters rather than path segments because they carry
 * a {@code :} separator ({@code person:<uuid>}), which is awkward in a route path.
 */
@RestController
@RequestMapping("/api/v1/intel")
@Tag(name = "Intelligence", description = "Cross-institution search, graph, map and reports.")
public class IntelController {

    private final IntelService intel;
    private final IntelSearchService searchService;
    private final IntelGraphBuilder graphBuilder;
    private final IntelReportService reportService;
    private final IntelActivityLogger activity;

    public IntelController(IntelService intel,
                           IntelSearchService searchService,
                           IntelGraphBuilder graphBuilder,
                           IntelReportService reportService,
                           IntelActivityLogger activity) {
        this.intel = intel;
        this.searchService = searchService;
        this.graphBuilder = graphBuilder;
        this.reportService = reportService;
        this.activity = activity;
    }

    // ── Search ─────────────────────────────────────────────────────────────

    @GetMapping("/search")
    @PreAuthorize("hasAuthority('intelligence:search')")
    @Operation(summary = "Unified intelligence search",
            description = """
                    One query string is matched against every identifier the system holds —
                    name, National ID, passport, telephone, email, case reference, IMS
                    reference, vehicle registration, location and date — across every
                    institution the caller is permitted to see.

                    This route intentionally does NOT scope to the caller's own institution.
                    Scoping is by permission, enforced per record: records the caller cannot
                    read come back as restricted stubs, so a cross-institution lead is
                    visible without its content being disclosed.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Ranked hits"),
            @ApiResponse(responseCode = "403", description = "Role lacks intelligence:search")
    })
    public Map<String, Object> search(@AuthenticationPrincipal AuthPayload user,
                                      @Parameter(description = "Minimum 2 characters.")
                                      @RequestParam(name = "q", required = false) String q,
                                      HttpServletRequest http) {
        String query = q == null ? "" : q.trim();
        if (query.length() < 2) {
            Map<String, Object> empty = new LinkedHashMap<>();
            empty.put("hits", List.of());
            empty.put("kinds", List.of());
            empty.put("total", 0);
            empty.put("restricted_count", 0);
            empty.put("query", query);
            return empty;
        }

        int limit = IntelFilters.intParam(http, "limit", IntelSearchService.DEFAULT_LIMIT, 1, 100);
        SearchFilters filters = IntelFilters.parse(http);
        IntelContext ctx = intel.context(user, filters);

        IntelSearchService.Result result = searchService.search(ctx, query, filters, limit);

        activity.activity(IntelActivityLogger.SEARCH, user)
                .query(query)
                .queryKinds(result.kinds())
                .filters(filters)
                .results(result.total(), result.restrictedCount())
                .save();

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("hits", result.hits());
        body.put("kinds", result.kinds());
        body.put("total", result.total());
        body.put("restricted_count", result.restrictedCount());
        body.put("query", query);
        body.put("restricted_notice",
                result.restrictedCount() > 0 ? IntelAccess.RESTRICTED_NOTICE : null);
        return body;
    }

    // ── Graph ──────────────────────────────────────────────────────────────

    @GetMapping("/graph")
    @PreAuthorize("hasAuthority('intelligence:search')")
    @Operation(summary = "Build the investigation graph for a subject",
            description = """
                    Returns the four synchronised views in one payload: nodes/edges (who is
                    connected to whom), geo (where it happened), timeline (when it happened)
                    and correlations (which patterns are worth a second look).

                    Supply either `subject` (a node id such as `person:<uuid>`) or `q`, which
                    resolves the best search hit and expands from there. The whole traversal
                    is server-side and bounded by depth and node budget, so no request can
                    pull the database into the browser (spec §22).""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The graph"),
            @ApiResponse(responseCode = "400", description = "Missing or malformed subject"),
            @ApiResponse(responseCode = "403", description = "Role lacks intelligence:search")
    })
    public Map<String, Object> graph(@AuthenticationPrincipal AuthPayload user,
                                     @RequestParam(required = false) String subject,
                                     @RequestParam(name = "q", required = false) String q,
                                     HttpServletRequest http) {
        SearchFilters filters = IntelFilters.parse(http);
        int depth = IntelFilters.intParam(http, "depth", 2, 1, IntelGraphBuilder.MAX_DEPTH);
        int maxNodes = IntelFilters.intParam(http, "max_nodes", 400, 50, 800);

        IntelContext ctx = intel.context(user, filters);

        String subjectId = subject == null ? "" : subject.trim();
        String query = q == null ? "" : q.trim();
        String resolvedFrom = null;

        // `q` is a convenience for "search and open the best match" — the graph still needs
        // a concrete subject node to expand from.
        if (subjectId.isEmpty() && query.length() >= 2) {
            IntelSearchService.Result result = searchService.search(ctx, query, filters, 5);
            SearchHit best = result.hits().stream()
                    .filter(h -> !h.getNode().isRestricted())
                    .findFirst()
                    .orElse(result.hits().isEmpty() ? null : result.hits().get(0));
            if (best == null) {
                Map<String, Object> empty = emptyGraph();
                empty.put("message", "No intelligence records match \"" + query + "\".");
                return empty;
            }
            subjectId = best.getNode().getId();
            resolvedFrom = query;
        }

        if (subjectId.isEmpty()) {
            throw ApiException.badRequest("A subject node id or a search term (q) is required");
        }
        if (NodeIds.parse(subjectId) == null) {
            throw ApiException.badRequest("Malformed subject node id");
        }

        IntelGraph graph = graphBuilder.build(ctx, subjectId,
                IntelGraphBuilder.BuildOptions.of(depth, maxNodes));
        graph.setCorrelations(CorrelationDetector.detect(graph.getNodes(), graph.getEdges(),
                graph.getGeo(), graph.getTimeline(), graph.getSubjectId()));

        activity.activity(IntelActivityLogger.GRAPH, user)
                .query(resolvedFrom)
                .subject(subjectId)
                .filters(filters)
                .results(graph.getNodes().size(), graph.getRestrictedCount())
                .depth(depth)
                .save();

        Map<String, Object> body = graphBody(graph);
        body.put("depth", depth);
        body.put("resolved_from", resolvedFrom);
        body.put("restricted_notice",
                graph.getRestrictedCount() > 0 ? IntelAccess.RESTRICTED_NOTICE : null);
        return body;
    }

    // ── Expand ─────────────────────────────────────────────────────────────

    @GetMapping("/expand")
    @PreAuthorize("hasAuthority('intelligence:search')")
    @Operation(summary = "Expand one node by a further hop",
            description = """
                    This is what makes second- and third-degree discovery affordable: the
                    client asks for exactly the branch the investigator clicked instead of
                    re-requesting a deeper whole graph, then merges the fragment into what it
                    already holds. Node ids are deterministic, so merging is a plain map
                    union with no reconciliation.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The fragment"),
            @ApiResponse(responseCode = "400", description = "Missing or malformed node id")
    })
    public Map<String, Object> expand(@AuthenticationPrincipal AuthPayload user,
                                      @RequestParam(name = "id", required = false) String id,
                                      HttpServletRequest http) {
        String nodeId = id == null ? "" : id.trim();
        if (nodeId.isEmpty()) {
            throw ApiException.badRequest("A node id is required");
        }
        if (NodeIds.parse(nodeId) == null) {
            throw ApiException.badRequest("Malformed node id");
        }

        SearchFilters filters = IntelFilters.parse(http);
        int hops = IntelFilters.intParam(http, "hops", 1, 1, 2);
        int maxNodes = IntelFilters.intParam(http, "max_nodes", 150, 20, 400);

        IntelContext ctx = intel.context(user, filters);
        IntelService.ExpandResult acc = intel.expand(ctx, nodeId, hops, maxNodes);

        activity.activity(IntelActivityLogger.EXPAND, user)
                .subject(nodeId)
                .results(acc.nodeCount(), acc.restrictedCount())
                .depth(hops)
                .save();

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("nodes", acc.nodes());
        body.put("edges", acc.edges());
        body.put("geo", acc.geo());
        body.put("timeline", acc.timeline());
        body.put("expanded", nodeId);
        body.put("truncated", acc.truncated());
        body.put("restricted_count", acc.restrictedCount());
        body.put("restricted_notice",
                acc.restrictedCount() > 0 ? IntelAccess.RESTRICTED_NOTICE : null);
        body.put("generated_at", Timestamps.now());
        return body;
    }

    // ── Entity detail panel ────────────────────────────────────────────────

    @GetMapping("/entity")
    @PreAuthorize("hasAuthority('intelligence:search')")
    @Operation(summary = "The intelligence detail panel behind a node click",
            description = """
                    Returns the entity itself, everything one hop away grouped by
                    relationship, its timeline, its mapped locations, and — critically — the
                    source of every fact: which institution recorded it, in what kind of
                    record, under what reference, when it was recorded and when the event
                    itself occurred.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The entity"),
            @ApiResponse(responseCode = "400", description = "Malformed entity id"),
            @ApiResponse(responseCode = "404", description = "No readable record describes it")
    })
    public IntelService.EntityView entity(@AuthenticationPrincipal AuthPayload user,
                                          @RequestParam(name = "id", required = false) String id,
                                          HttpServletRequest http) {
        String nodeId = id == null ? "" : id.trim();
        if (nodeId.isEmpty()) {
            throw ApiException.badRequest("An entity id is required");
        }
        if (NodeIds.parse(nodeId) == null) {
            throw ApiException.badRequest("Malformed entity id");
        }

        SearchFilters filters = IntelFilters.parse(http);
        IntelContext ctx = intel.context(user, filters);
        IntelService.EntityView view = intel.entity(ctx, nodeId);

        if (view == null) {
            throw ApiException.notFound(
                    "Entity not found, or you do not have access to any record describing it");
        }

        activity.activity(IntelActivityLogger.ENTITY, user)
                .subject(nodeId)
                .results(view.related().size(), view.restrictedCount())
                .depth(1)
                .save();

        return view;
    }

    // ── Map ────────────────────────────────────────────────────────────────

    @GetMapping("/map")
    @PreAuthorize("hasAuthority('intelligence:search')")
    @Operation(summary = "Crime map, by subject or institution-wide",
            description = """
                    With `subject`, every location connected to that one subject: home,
                    workplace, crime scenes, custody, sightings, associates' addresses.
                    Without it, the institution-wide crime map — every crime and
                    investigation location the caller may see, filtered by date, crime type,
                    institution and administrative area.

                    Clustering is left to the client, but the row budget is enforced here so
                    a nationwide query cannot stream tens of thousands of markers.""")
    public Map<String, Object> map(@AuthenticationPrincipal AuthPayload user,
                                   @RequestParam(required = false) String subject,
                                   HttpServletRequest http) {
        SearchFilters filters = IntelFilters.parse(http);
        int limit = IntelFilters.intParam(http, "limit", 500, 10, 2000);
        IntelContext ctx = intel.context(user, filters);

        String subjectId = subject == null ? "" : subject.trim();
        Map<String, Object> body = new LinkedHashMap<>();

        if (!subjectId.isEmpty()) {
            int depth = IntelFilters.intParam(http, "depth", 2, 1, 3);
            IntelGraph graph = graphBuilder.build(ctx, subjectId,
                    IntelGraphBuilder.BuildOptions.of(depth, 300));

            activity.activity(IntelActivityLogger.MAP, user)
                    .subject(subjectId)
                    .filters(filters)
                    .results(graph.getGeo().size(), graph.getRestrictedCount())
                    .save();

            List<GeoPoint> points = graph.getGeo();
            body.put("mode", "subject");
            body.put("subject_id", graph.getSubjectId());
            body.put("points", points.size() > limit ? points.subList(0, limit) : points);
            body.put("nodes", graph.getNodes());
            body.put("total", points.size());
            body.put("generated_at", graph.getGeneratedAt());
            return body;
        }

        List<GeoPoint> points = intel.crimeMapPoints(ctx, filters, limit);

        activity.activity(IntelActivityLogger.MAP, user)
                .filters(filters)
                .results(points.size())
                .save();

        body.put("mode", "overview");
        body.put("subject_id", null);
        body.put("points", points);
        body.put("nodes", List.of());
        body.put("total", points.size());
        body.put("generated_at", Timestamps.now());
        return body;
    }

    // ── Reports ────────────────────────────────────────────────────────────

    @GetMapping("/reports")
    @PreAuthorize("hasAuthority('intelligence:report')")
    @Operation(summary = "List generated intelligence reports",
            description = "Own reports by default; pass `mine=false` for institution-wide. "
                    + "NISS reads across institutions, in line with the existing case-read rule.")
    @ApiResponse(responseCode = "503",
            description = "intelligence_layer_migration.sql has not been applied")
    public Map<String, Object> listReports(@AuthenticationPrincipal AuthPayload user,
                                           @RequestParam(required = false) String mine,
                                           HttpServletRequest http) {
        boolean own = !"false".equals(mine);
        IntelReportService.ReportPage page =
                reportService.list(user, own, Pagination.from(http));

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("reports", page.reports());
        body.put("total", page.total());
        return body;
    }

    @PostMapping("/reports")
    @PreAuthorize("hasAuthority('intelligence:report')")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Generate an intelligence report for a subject",
            description = """
                    The graph, map points, timeline and correlations are frozen into the
                    report payload at generation time, so the report still says what the
                    investigator saw and signed even after the underlying records change.

                    Classification is never below the most sensitive record the report
                    contains; a lower value supplied by the caller is ignored.""")
    @ApiResponses({
            @ApiResponse(responseCode = "201", description = "Generated"),
            @ApiResponse(responseCode = "403", description = "Subject is not readable by this caller"),
            @ApiResponse(responseCode = "404", description = "Subject not found")
    })
    public IntelReport createReport(@AuthenticationPrincipal AuthPayload user,
                                    @RequestBody CreateReportBody body,
                                    HttpServletRequest http) {
        // Filters may arrive in the body as well as the query string; the query string is
        // the canonical form, so body filters are folded into a parse of it.
        SearchFilters filters = IntelFilters.parse(
                new FilterOverrideRequest(http, body == null ? null : body.filters()));
        IntelContext ctx = intel.context(user, filters);

        IntelReportService.CreateRequest request = new IntelReportService.CreateRequest(
                body == null ? null : body.subject(),
                body == null ? null : body.depth(),
                body == null ? null : body.classification(),
                body == null ? null : body.caseReference(),
                body == null ? null : body.assessment(),
                body == null ? null : body.conclusion(),
                body == null ? null : body.recommendations(),
                body == null ? null : body.investigatorRank(),
                body == null ? null : body.investigatorPhone(),
                body == null ? null : body.signature(),
                body == null ? null : body.mapImage(),
                body == null ? null : body.graphImage(),
                body == null ? null : body.status());

        return reportService.create(user, ctx, request, filters);
    }

    @GetMapping("/reports/{id}")
    @PreAuthorize("hasAuthority('intelligence:report')")
    @Operation(summary = "Read a generated intelligence report",
            description = "Gated twice: by clearance against the classification stamped on the "
                    + "report, and by ownership — the author, their institution, or NISS.")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The report"),
            @ApiResponse(responseCode = "403", description = "Another institution, or clearance too low"),
            @ApiResponse(responseCode = "404", description = "No such report")
    })
    public IntelReport getReport(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id) {
        return reportService.get(user, id);
    }

    @PutMapping("/reports/{id}")
    @PreAuthorize("hasAuthority('intelligence:report')")
    @Operation(summary = "Update the investigator's own sections",
            description = "Only the author may edit. A finalised report is closed to further "
                    + "edits.")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Updated"),
            @ApiResponse(responseCode = "403", description = "Not the author"),
            @ApiResponse(responseCode = "409", description = "Already finalised")
    })
    public IntelReport updateReport(@AuthenticationPrincipal AuthPayload user,
                                    @PathVariable UUID id,
                                    @RequestBody UpdateReportBody body) {
        return reportService.update(user, id, new IntelReportService.UpdateRequest(
                body.assessment(), body.conclusion(), body.recommendations(),
                body.caseReference(), body.status(), body.signature(),
                body.graphImage(), body.mapImage()));
    }

    @DeleteMapping("/reports/{id}")
    @PreAuthorize("hasAuthority('intelligence:report')")
    @Operation(summary = "Delete a draft the caller authored",
            description = "A finalised report is a signed intelligence product and stays on "
                    + "record.")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Deleted"),
            @ApiResponse(responseCode = "403", description = "Not the author"),
            @ApiResponse(responseCode = "409", description = "Finalised reports cannot be deleted")
    })
    public Map<String, Object> deleteReport(@AuthenticationPrincipal AuthPayload user,
                                            @PathVariable UUID id) {
        reportService.delete(user, id);
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("deleted", true);
        body.put("id", id);
        return body;
    }

    // ── Request bodies ─────────────────────────────────────────────────────

    public record CreateReportBody(
            String subject,
            Integer depth,
            String classification,
            String caseReference,
            String assessment,
            String conclusion,
            String recommendations,
            String investigatorRank,
            String investigatorPhone,
            String signature,
            String mapImage,
            String graphImage,
            Map<String, String> filters,
            String status) {
    }

    public record UpdateReportBody(
            String assessment,
            String conclusion,
            String recommendations,
            String caseReference,
            String status,
            String signature,
            String graphImage,
            String mapImage) {
    }

    // ── Helpers ────────────────────────────────────────────────────────────

    private static Map<String, Object> emptyGraph() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("nodes", List.of());
        body.put("edges", List.of());
        body.put("geo", List.of());
        body.put("timeline", List.of());
        body.put("correlations", List.of());
        body.put("subject_id", null);
        body.put("restricted_count", 0);
        body.put("truncated", false);
        body.put("generated_at", Timestamps.now());
        return body;
    }

    private static Map<String, Object> graphBody(IntelGraph graph) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("nodes", graph.getNodes());
        body.put("edges", graph.getEdges());
        body.put("geo", graph.getGeo());
        body.put("timeline", graph.getTimeline());
        body.put("correlations", graph.getCorrelations());
        body.put("restricted_count", graph.getRestrictedCount());
        body.put("truncated", graph.isTruncated());
        body.put("subject_id", graph.getSubjectId());
        body.put("generated_at", graph.getGeneratedAt());
        return body;
    }

    /**
     * Lets the report-generation body carry the same filters the query string would.
     *
     * <p>A wrapper rather than a second parser, so a filter can never mean one thing on the
     * graph and another on the report generated from it.
     */
    private static final class FilterOverrideRequest
            extends jakarta.servlet.http.HttpServletRequestWrapper {

        private final Map<String, String> overrides;

        private FilterOverrideRequest(HttpServletRequest request, Map<String, String> overrides) {
            super(request);
            this.overrides = overrides == null ? Map.of() : overrides;
        }

        @Override
        public String getParameter(String name) {
            String override = overrides.get(name);
            if (override != null && !override.isBlank()) {
                return override;
            }
            return super.getParameter(name);
        }
    }
}
