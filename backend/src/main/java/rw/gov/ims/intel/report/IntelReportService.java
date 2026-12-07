package rw.gov.ims.intel.report;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.Pagination;
import rw.gov.ims.domain.IntelReport;
import rw.gov.ims.intel.IntelActivityLogger;
import rw.gov.ims.intel.MissingTable;
import rw.gov.ims.intel.graph.CorrelationDetector;
import rw.gov.ims.intel.graph.IntelContext;
import rw.gov.ims.intel.graph.IntelGraphBuilder;
import rw.gov.ims.intel.model.Correlation;
import rw.gov.ims.intel.model.GraphNode;
import rw.gov.ims.intel.model.IntelGraph;
import rw.gov.ims.intel.model.NodeIds;
import rw.gov.ims.intel.model.SearchFilters;
import rw.gov.ims.repository.IntelReportRepository;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.Rbac;
import rw.gov.ims.service.AuditService;

import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Generated intelligence reports (spec §15).
 *
 * <p>A report is a <strong>snapshot</strong>. The graph, map points, timeline and
 * correlations are frozen into {@code payload} at generation time, so the report still
 * says what the investigator saw and signed even after the underlying records change. It
 * references source rows and never writes to them (spec §21).
 */
@Service
public class IntelReportService {

    private static final String MISSING_TABLE_MESSAGE =
            "The intelligence report store is not available. "
                    + "Apply database/intelligence_layer_migration.sql to the local database with psql.";

    private static final List<String> CLASSIFICATION_ORDER =
            List.of("UNCLASSIFIED", "CONFIDENTIAL", "SECRET", "TOP_SECRET");

    private static final int MAX_REPORT_NODES = 500;

    private final IntelReportRepository reports;
    private final IntelGraphBuilder graphBuilder;
    private final IntelActivityLogger activity;
    private final AuditService audit;
    private final ObjectMapper objectMapper;

    public IntelReportService(IntelReportRepository reports,
                              IntelGraphBuilder graphBuilder,
                              IntelActivityLogger activity,
                              AuditService audit,
                              ObjectMapper objectMapper) {
        this.reports = reports;
        this.graphBuilder = graphBuilder;
        this.activity = activity;
        this.audit = audit;
        this.objectMapper = objectMapper;
    }

    public record ReportPage(List<IntelReport> reports, long total) {
    }

    // ── List ───────────────────────────────────────────────────────────────

    /**
     * @param mine own reports only (the default); otherwise institution-wide, with NISS
     *             reading across institutions in line with the existing case-read rule
     */
    @Transactional(readOnly = true)
    public ReportPage list(AuthPayload user, boolean mine, Pagination page) {
        String investigatorId = mine ? user.userId().toString() : null;
        String institution = (!mine && !"NISS".equals(user.institution())) ? user.institution() : null;
        try {
            return new ReportPage(
                    reports.list(investigatorId, institution, page.pageSize(), page.offset()),
                    reports.countList(investigatorId, institution));
        } catch (RuntimeException e) {
            throw translate(e, "Failed to list intelligence reports");
        }
    }

    // ── Create ─────────────────────────────────────────────────────────────

    /** The investigator-authored half of a generation request. */
    public record CreateRequest(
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
            String status) {
    }

    @Transactional
    public IntelReport create(AuthPayload user, IntelContext ctx, CreateRequest request,
                              SearchFilters filters) {
        String subject = request.subject() == null ? "" : request.subject().trim();
        if (subject.isEmpty()) {
            throw ApiException.badRequest("A subject node id is required");
        }
        NodeIds.Parsed parsed = NodeIds.parse(subject);
        if (parsed == null) {
            throw ApiException.badRequest("Malformed subject node id");
        }

        int depth = Math.min(IntelGraphBuilder.MAX_DEPTH,
                Math.max(1, request.depth() == null ? 2 : request.depth()));

        IntelGraph graph = graphBuilder.build(ctx, subject,
                IntelGraphBuilder.BuildOptions.of(depth, MAX_REPORT_NODES));

        GraphNode subjectNode = graph.getNodes().stream()
                .filter(n -> n.getId().equals(subject))
                .findFirst().orElse(null);
        if (subjectNode == null) {
            throw ApiException.notFound(
                    "Subject not found, or you do not have access to any record describing it");
        }
        if (subjectNode.isRestricted()) {
            throw ApiException.forbidden(
                    "You do not have access to this subject — a report cannot be generated");
        }

        List<Correlation> correlations = CorrelationDetector.detect(
                graph.getNodes(), graph.getEdges(), graph.getGeo(), graph.getTimeline(),
                graph.getSubjectId());
        graph.setCorrelations(correlations);

        String classification = resolveClassification(request.classification(), graph.getNodes());
        String status = "FINAL".equals(request.status()) ? "FINAL" : "DRAFT";

        IntelReport report = new IntelReport();
        report.setSubjectNodeId(subject);
        report.setSubjectType(parsed.type());
        report.setSubjectLabel(subjectNode.getLabel());
        report.setInvestigatorId(user.userId());
        report.setInvestigatorName(user.fullName());
        report.setInvestigatorBadge(user.badgeNumber());
        report.setInvestigatorRank(request.investigatorRank() != null
                ? request.investigatorRank() : user.role());
        report.setInvestigatorPhone(request.investigatorPhone());
        report.setInstitution(user.institution());
        report.setClassification(classification);
        report.setCaseReference(request.caseReference());
        report.setAssessment(request.assessment());
        report.setConclusion(request.conclusion());
        report.setRecommendations(request.recommendations());
        report.setStatus(status);
        report.setFinalisedAt("FINAL".equals(status) ? OffsetDateTime.now() : null);
        report.setPayload(buildPayload(subjectNode, graph, filters, depth, request));

        IntelReport saved;
        try {
            saved = reports.saveAndFlush(report);
        } catch (RuntimeException e) {
            throw translate(e, "Failed to generate intelligence report");
        }

        activity.activity(IntelActivityLogger.REPORT, user)
                .subject(subject)
                .filters(filters)
                .results(graph.getNodes().size(), graph.getRestrictedCount())
                .depth(depth)
                .save();

        Map<String, Object> after = new LinkedHashMap<>();
        after.put("report_number", saved.getReportNumber());
        after.put("subject", subjectNode.getLabel());
        after.put("subject_node_id", subject);
        after.put("classification", classification);
        after.put("nodes", graph.getNodes().size());
        after.put("correlations", correlations.size());

        audit.event("INTEL_REPORT_GENERATED", "CREATE")
                .actor(user)
                .target("intel_report", saved.getId())
                .after(after)
                .currentContext()
                .save();

        return saved;
    }

    /**
     * A report must never be classified above what the investigator holds, and never
     * below the most sensitive record it contains.
     */
    private String resolveClassification(String requested, List<GraphNode> nodes) {
        String highest = "UNCLASSIFIED";
        for (GraphNode n : nodes) {
            String c = n.getClassification() == null ? "UNCLASSIFIED" : n.getClassification();
            if (CLASSIFICATION_ORDER.indexOf(c) > CLASSIFICATION_ORDER.indexOf(highest)) {
                highest = c;
            }
        }
        return requested != null && CLASSIFICATION_ORDER.contains(requested) ? requested : highest;
    }

    private JsonNode buildPayload(GraphNode subjectNode, IntelGraph graph, SearchFilters filters,
                                  int depth, CreateRequest request) {
        Map<String, Object> graphBlock = new LinkedHashMap<>();
        graphBlock.put("nodes", graph.getNodes());
        graphBlock.put("edges", graph.getEdges());

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("subject", subjectNode);
        payload.put("graph", graphBlock);
        payload.put("geo", graph.getGeo());
        payload.put("timeline", graph.getTimeline());
        payload.put("correlations", graph.getCorrelations());
        payload.put("filters", filters);
        payload.put("depth", depth);
        payload.put("restricted_count", graph.getRestrictedCount());
        payload.put("truncated", graph.isTruncated());
        // Images are optional client-rendered exports of the graph and map views
        // (spec §16, §17) — data URLs, embedded so the report is self-contained.
        payload.put("graph_image", request.graphImage());
        payload.put("map_image", request.mapImage());
        payload.put("signature", request.signature());
        payload.put("generated_at", graph.getGeneratedAt());
        return objectMapper.valueToTree(payload);
    }

    // ── Read / update / delete ─────────────────────────────────────────────

    @Transactional(readOnly = true)
    public IntelReport get(AuthPayload user, UUID id) {
        IntelReport report = load(id);
        String denial = accessDenial(user, report);
        if (denial != null) {
            audit.event("INTEL_REPORT_READ_DENIED", "READ")
                    .actor(user)
                    .target("intel_report", id)
                    .justification(denial)
                    .currentContext()
                    .save();
            throw ApiException.forbidden(denial);
        }
        audit.event("INTEL_REPORT_READ", "READ")
                .actor(user)
                .target("intel_report", id)
                .currentContext()
                .save();
        return report;
    }

    /** The investigator-editable sections. Everything else is frozen. */
    public record UpdateRequest(
            String assessment,
            String conclusion,
            String recommendations,
            String caseReference,
            String status,
            String signature,
            String graphImage,
            String mapImage) {
    }

    @Transactional
    public IntelReport update(AuthPayload user, UUID id, UpdateRequest request) {
        IntelReport report = load(id);

        // Only the author edits the analysis. Colleagues can read a report; they cannot
        // put words in its author's assessment section.
        if (!user.userId().equals(report.getInvestigatorId())) {
            throw ApiException.forbidden(
                    "Only the investigator who generated this report may edit it");
        }
        if ("FINAL".equals(report.getStatus())) {
            throw ApiException.conflict(
                    "This report has been finalised and can no longer be edited");
        }

        boolean changed = false;
        if (request.assessment() != null) {
            report.setAssessment(request.assessment());
            changed = true;
        }
        if (request.conclusion() != null) {
            report.setConclusion(request.conclusion());
            changed = true;
        }
        if (request.recommendations() != null) {
            report.setRecommendations(request.recommendations());
            changed = true;
        }
        if (request.caseReference() != null) {
            report.setCaseReference(request.caseReference());
            changed = true;
        }
        boolean finalising = "FINAL".equals(request.status());
        if (finalising) {
            report.setStatus("FINAL");
            report.setFinalisedAt(OffsetDateTime.now());
            changed = true;
        }

        // Signature and exported images live inside the frozen payload so the whole
        // report renders from one JSON read.
        if (request.signature() != null || request.graphImage() != null
                || request.mapImage() != null || request.assessment() != null
                || request.conclusion() != null || request.recommendations() != null) {
            ObjectNode payload = report.getPayload() != null && report.getPayload().isObject()
                    ? ((ObjectNode) report.getPayload()).deepCopy()
                    : objectMapper.createObjectNode();
            putIfPresent(payload, "signature", request.signature());
            putIfPresent(payload, "graph_image", request.graphImage());
            putIfPresent(payload, "map_image", request.mapImage());
            putIfPresent(payload, "assessment", request.assessment());
            putIfPresent(payload, "conclusion", request.conclusion());
            putIfPresent(payload, "recommendations", request.recommendations());
            report.setPayload(payload);
            changed = true;
        }

        if (!changed) {
            throw ApiException.badRequest("No changes supplied");
        }

        String previousStatus = report.getStatus();
        report.setUpdatedAt(OffsetDateTime.now());
        IntelReport saved = reports.saveAndFlush(report);

        audit.event(finalising ? "INTEL_REPORT_FINALISED" : "INTEL_REPORT_UPDATED", "UPDATE")
                .actor(user)
                .target("intel_report", id)
                .before(Map.of("status", previousStatus))
                .after(Map.of("status", saved.getStatus(),
                        "report_number", String.valueOf(saved.getReportNumber())))
                .currentContext()
                .save();

        return saved;
    }

    @Transactional
    public void delete(AuthPayload user, UUID id) {
        IntelReport report = load(id);
        if (!user.userId().equals(report.getInvestigatorId())) {
            throw ApiException.forbidden(
                    "Only the investigator who generated this report may delete it");
        }
        // A finalised report is a signed intelligence product — it stays on record.
        if ("FINAL".equals(report.getStatus())) {
            throw ApiException.conflict("Finalised intelligence reports cannot be deleted");
        }

        reports.delete(report);

        audit.event("INTEL_REPORT_DELETED", "DELETE")
                .actor(user)
                .target("intel_report", id)
                .before(Map.of("report_number", String.valueOf(report.getReportNumber())))
                .currentContext()
                .save();
    }

    // ── Helpers ────────────────────────────────────────────────────────────

    private IntelReport load(UUID id) {
        Optional<IntelReport> found;
        try {
            found = reports.findById(id);
        } catch (RuntimeException e) {
            throw translate(e, "Failed to load intelligence report");
        }
        return found.orElseThrow(() -> ApiException.notFound("Intelligence report not found"));
    }

    /**
     * The shared read gate.
     *
     * <p>A report can carry material from several institutions, so reading one is gated
     * twice: by clearance against the classification stamped on the report, and by
     * ownership — the author, their institution, or NISS.
     */
    private static String accessDenial(AuthPayload user, IntelReport report) {
        boolean own = user.userId().equals(report.getInvestigatorId());
        boolean sameInstitution = user.institution() != null
                && user.institution().equals(report.getInstitution());
        boolean oversight = "NISS".equals(user.institution());
        if (!own && !sameInstitution && !oversight) {
            return "This intelligence report belongs to another institution";
        }
        Integer need = Rbac.CLEARANCE_RANK.get(report.getClassification());
        int required = need == null ? Rbac.clearanceRank("TOP_SECRET") : need;
        if (user.clearanceRank() < required) {
            return "This report is classified " + report.getClassification()
                    + " — above your " + user.clearance() + " clearance";
        }
        return null;
    }

    private static void putIfPresent(ObjectNode node, String field, String value) {
        if (value != null) {
            node.put(field, value);
        }
    }

    private static RuntimeException translate(RuntimeException e, String fallback) {
        if (MissingTable.is(e)) {
            return ApiException.unavailable(MISSING_TABLE_MESSAGE);
        }
        if (e instanceof ApiException) {
            return e;
        }
        return new ApiException(fallback, 500);
    }
}
