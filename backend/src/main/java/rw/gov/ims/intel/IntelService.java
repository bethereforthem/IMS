package rw.gov.ims.intel;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.domain.IntelligenceEvent;
import rw.gov.ims.domain.PersonProfile;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.intel.graph.GraphAccumulator;
import rw.gov.ims.intel.graph.GraphFilter;
import rw.gov.ims.intel.graph.IntelContext;
import rw.gov.ims.intel.graph.IntelGraphBuilder;
import rw.gov.ims.intel.model.GeoPoint;
import rw.gov.ims.intel.model.GraphEdge;
import rw.gov.ims.intel.model.GraphNode;
import rw.gov.ims.intel.model.IntelGraph;
import rw.gov.ims.intel.model.NodeIds;
import rw.gov.ims.intel.model.Provenance;
import rw.gov.ims.intel.model.SearchFilters;
import rw.gov.ims.intel.profile.PersonProfileBuilder;
import rw.gov.ims.intel.registry.RosterService;
import rw.gov.ims.intel.source.IndexedReport;
import rw.gov.ims.intel.source.Json;
import rw.gov.ims.intel.source.SourceIndexService;
import rw.gov.ims.repository.IntelligenceEventRepository;
import rw.gov.ims.repository.PersonProfileRepository;
import rw.gov.ims.repository.SuspectRepository;
import rw.gov.ims.security.AuthPayload;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/**
 * Orchestration for the intelligence workspace: builds the per-request context, and
 * assembles the entity panel and the crime map on top of the graph builder.
 */
@Service
public class IntelService {

    private final SourceIndexService sourceIndex;
    private final RosterService roster;
    private final IntelGraphBuilder graphBuilder;
    private final SuspectRepository suspects;
    private final PersonProfileRepository personProfiles;
    private final IntelligenceEventRepository events;

    public IntelService(SourceIndexService sourceIndex,
                        RosterService roster,
                        IntelGraphBuilder graphBuilder,
                        SuspectRepository suspects,
                        PersonProfileRepository personProfiles,
                        IntelligenceEventRepository events) {
        this.sourceIndex = sourceIndex;
        this.roster = roster;
        this.graphBuilder = graphBuilder;
        this.suspects = suspects;
        this.personProfiles = personProfiles;
        this.events = events;
    }

    public IntelContext context(AuthPayload user, SearchFilters filters) {
        return new IntelContext(new IntelAccess(user), sourceIndex.get(), roster.get(), filters);
    }

    // ── Entity panel (spec §6) ─────────────────────────────────────────────

    /**
     * @param related one-hop neighbourhood grouped by relationship
     * @param sources every source record that says anything about this entity
     */
    public record EntityView(
            GraphNode entity,
            boolean restricted,
            String message,
            String reason,
            PersonProfileBuilder.PersonProfileView profile,
            List<RelatedGroup> related,
            List<rw.gov.ims.intel.model.TimelineEvent> timeline,
            List<GeoPoint> geo,
            List<Provenance> sources,
            int restrictedCount,
            String restrictedNotice,
            String generatedAt) {
    }

    public record RelatedItem(GraphNode node, String basis, String confidence,
                              String occurredAt, Provenance provenance) {
    }

    public record RelatedGroup(String relationship, String label, String confidence,
                               List<RelatedItem> items) {
    }

    @Transactional(readOnly = true)
    public EntityView entity(IntelContext ctx, String id) {
        NodeIds.Parsed parsed = NodeIds.parse(id);
        IntelGraph graph = graphBuilder.build(ctx, id, IntelGraphBuilder.BuildOptions.of(1, 250));

        GraphNode entity = graph.getNodes().stream()
                .filter(n -> n.getId().equals(id))
                .findFirst().orElse(null);
        if (entity == null) {
            return null;
        }

        if (entity.isRestricted()) {
            return new EntityView(entity, true, IntelAccess.RESTRICTED_NOTICE,
                    entity.getRestrictedReason(), null, List.of(), List.of(), List.of(), List.of(),
                    graph.getRestrictedCount(), null, graph.getGeneratedAt());
        }

        // The full civil profile — only for registry persons, which are the nodes keyed by
        // a suspect uuid. Report-only people (`person:rp:…`) have no registry record to
        // profile, and inventing one would assert an identity the source records never did.
        PersonProfileBuilder.PersonProfileView profile = null;
        if (parsed != null && NodeIds.PERSON.equals(parsed.type()) && !parsed.key().startsWith("rp:")) {
            profile = buildProfile(parsed.key(), id, graph, entity);
        }

        Set<String> knownNodeIds = new LinkedHashSet<>();
        graph.getNodes().forEach(n -> knownNodeIds.add(n.getId()));

        return new EntityView(
                entity,
                false,
                null,
                null,
                profile,
                groupRelated(id, graph.getNodes(), graph.getEdges()),
                graph.getTimeline().stream()
                        .filter(t -> knownNodeIds.contains(t.nodeId()))
                        .toList(),
                graph.getGeo(),
                collectSources(entity, graph.getEdges(), id),
                graph.getRestrictedCount(),
                graph.getRestrictedCount() > 0 ? IntelAccess.RESTRICTED_NOTICE : null,
                graph.getGeneratedAt());
    }

    private PersonProfileBuilder.PersonProfileView buildProfile(String suspectKey, String nodeId,
                                                                IntelGraph graph, GraphNode entity) {
        UUID suspectId;
        try {
            suspectId = UUID.fromString(suspectKey);
        } catch (IllegalArgumentException e) {
            return null;
        }
        Optional<Suspect> registry = suspects.findById(suspectId);
        if (registry.isEmpty()) {
            return null;
        }

        PersonProfile row = null;
        boolean storeUnavailable = false;
        try {
            row = personProfiles.findById(suspectId).orElse(null);
        } catch (RuntimeException e) {
            if (!MissingTable.is(e)) {
                throw e;
            }
            storeUnavailable = true;
        }

        return PersonProfileBuilder.build(registry.get(), row, storeUnavailable, nodeId,
                graph.getNodes(), graph.getEdges(), entity.getInstitutions());
    }

    /**
     * Group the one-hop neighbourhood by relationship type.
     *
     * <p>Investigators read a profile as "which cases, which phones, which addresses", not
     * as a flat edge list — so the panel is organised by the relationship, with the DIRECT
     * groups ahead of the INFERRED ones.
     */
    private static List<RelatedGroup> groupRelated(String id, List<GraphNode> nodes,
                                                   List<GraphEdge> edges) {
        Map<String, GraphNode> byId = new LinkedHashMap<>();
        nodes.forEach(n -> byId.put(n.getId(), n));

        record Key(String type, String confidence) {
        }
        Map<Key, List<RelatedItem>> grouped = new LinkedHashMap<>();
        Map<Key, String> labels = new LinkedHashMap<>();

        for (GraphEdge e : edges) {
            String otherId;
            if (e.source().equals(id)) {
                otherId = e.target();
            } else if (e.target().equals(id)) {
                otherId = e.source();
            } else {
                continue;
            }
            GraphNode node = byId.get(otherId);
            if (node == null) {
                continue;
            }
            Key key = new Key(e.type(), e.confidence());
            labels.putIfAbsent(key, e.label());
            grouped.computeIfAbsent(key, k -> new ArrayList<>())
                    .add(new RelatedItem(node, e.basis(), e.confidence(), e.occurredAt(),
                            e.provenance()));
        }

        List<RelatedGroup> out = new ArrayList<>();
        grouped.forEach((key, items) ->
                out.add(new RelatedGroup(key.type(), labels.get(key), key.confidence(), items)));

        out.sort((a, b) -> {
            if (!a.confidence().equals(b.confidence())) {
                return NodeIds.DIRECT.equals(a.confidence()) ? -1 : 1;
            }
            return b.items().size() - a.items().size();
        });
        return out;
    }

    /** Every source record that says anything about this entity, deduped by table+row. */
    private static List<Provenance> collectSources(GraphNode entity, List<GraphEdge> edges, String id) {
        Set<String> seen = new LinkedHashSet<>();
        List<Provenance> out = new ArrayList<>();

        for (Provenance p : entity.getProvenance()) {
            addSource(seen, out, p);
        }
        for (GraphEdge e : edges) {
            if (e.source().equals(id) || e.target().equals(id)) {
                addSource(seen, out, e.provenance());
            }
        }
        return out;
    }

    private static void addSource(Set<String> seen, List<Provenance> out, Provenance p) {
        String key = p.sourceTable() + ":" + p.sourceId() + ":" + p.recordType();
        if (seen.add(key)) {
            out.add(p);
        }
    }

    // ── Crime map (spec §8, §9) ────────────────────────────────────────────

    /**
     * The overview crime map.
     *
     * <p>Crime-scene coordinates live in {@code investigation_reports.report_data.crime_info}
     * and incident coordinates on {@code intelligence_events} — the {@code cases} table
     * itself has no lat/lng. Both are drawn, each carrying the access decision of the
     * record it came from. Nothing the caller may not read is emitted at all in this mode,
     * because an unlabelled dot on a national map communicates nothing useful while still
     * disclosing that something happened there.
     */
    @Transactional(readOnly = true)
    public List<GeoPoint> crimeMapPoints(IntelContext ctx, SearchFilters filters, int limit) {
        List<GeoPoint> out = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();

        if (ctx.access().canCases()) {
            collectCrimeScenes(ctx, filters, limit, out, seen);
        }
        if (ctx.access().canEvents() && out.size() < limit) {
            collectEventPoints(ctx, filters, limit, out, seen);
        }
        return out;
    }

    private void collectCrimeScenes(IntelContext ctx, SearchFilters filters, int limit,
                                    List<GeoPoint> out, Set<String> seen) {
        for (IndexedReport report : ctx.index().reports()) {
            if (out.size() >= limit) {
                return;
            }
            var ci = report.getCrimeInfo();
            if (ci == null) {
                continue;
            }
            Double lat = Json.number(ci, "gps_lat");
            Double lng = Json.number(ci, "gps_lng");
            if (!usable(lat, lng)) {
                continue;
            }

            IntelAccess.Decision decision = ctx.access().canRead(
                    IntelAccess.Kind.REPORT, report.getClassification(), report.getInstitution());
            if (!decision.allowed()) {
                continue;
            }
            if (filters.institution() != null && report.getInstitution() != null
                    && !report.getInstitution().equals(filters.institution())) {
                continue;
            }

            String at = Timestamps.parseLoose(Json.text(ci, "date_of_crime"));
            if (at == null) {
                at = report.getRecordedAt();
            }
            if (!inRange(at, filters)) {
                continue;
            }

            String province = Json.textOrNull(ci, "province");
            String district = Json.textOrNull(ci, "district");
            String sector = Json.textOrNull(ci, "sector");
            String cell = Json.textOrNull(ci, "cell");
            String village = Json.textOrNull(ci, "village");
            if (!areaMatches(filters, province, district, sector, cell, village)) {
                continue;
            }

            String caseNode = NodeIds.nodeId(NodeIds.CASE, String.valueOf(report.getCaseId()));
            String id = "map:crime:" + report.getReportId();
            if (!seen.add(id)) {
                continue;
            }
            out.add(new GeoPoint(id, caseNode, caseNode, lat, lng,
                    orDefault(report.getCaseReference(), "Case") + " — "
                            + orDefault(report.getCaseTitle(), "crime scene"),
                    GeoPoint.CRIME_SCENE, province, district, sector, cell, village,
                    at, report.getInstitution(),
                    Provenance.builder("investigation_reports", report.getReportId(),
                                    "Investigation Report")
                            .institution(report.getInstitution())
                            .reference(report.getCaseReference())
                            .recordedAt(report.getRecordedAt())
                            .occurredAt(at)
                            .classification(report.getClassification())
                            .build()));
        }
    }

    private void collectEventPoints(IntelContext ctx, SearchFilters filters, int limit,
                                    List<GeoPoint> out, Set<String> seen) {
        int fetch = Math.min(2000, limit * 3);
        String from = filters.dateFrom();
        String to = filters.dateTo() == null ? null : filters.dateTo() + "T23:59:59Z";

        for (IntelligenceEvent e : events.findGeolocated(filters.institution(), from, to, fetch)) {
            if (out.size() >= limit) {
                return;
            }
            Double lat = e.getLocationLat() == null ? null : e.getLocationLat().doubleValue();
            Double lng = e.getLocationLng() == null ? null : e.getLocationLng().doubleValue();
            if (!usable(lat, lng)) {
                continue;
            }

            IntelAccess.Decision decision = ctx.access().canRead(
                    IntelAccess.Kind.EVENT, e.getClassification(), e.getInstitution());
            if (!decision.allowed()) {
                continue;
            }

            String at = Timestamps.iso(e.getEventTimestamp());
            String tag = e.getSourceTag() == null ? "" : e.getSourceTag();
            String id = "map:event:" + e.getId() + ":" + Identity.geoKey(lat, lng);
            if (!seen.add(id)) {
                continue;
            }

            String label = (tag.isEmpty() ? "Intelligence event" : tag.replace('_', ' '))
                    + (e.getLocationDescription() == null || e.getLocationDescription().isBlank()
                            ? "" : " — " + e.getLocationDescription());

            out.add(new GeoPoint(id,
                    NodeIds.nodeId(NodeIds.EVENT, e.getId().toString()),
                    e.getSuspectId() == null
                            ? null : NodeIds.nodeId(NodeIds.PERSON, e.getSuspectId().toString()),
                    lat, lng, label,
                    "OFFICER_REPORT".equals(tag) ? GeoPoint.REPORT
                            : e.isCriminalRecordFound() ? GeoPoint.INCIDENT : GeoPoint.SIGHTING,
                    null, null, null, null, null,
                    at, e.getInstitution(),
                    Provenance.builder("intelligence_events", e.getId().toString(),
                                    "Intelligence Event")
                            .institution(e.getInstitution())
                            .recordedAt(at)
                            .occurredAt(at)
                            .classification(e.getClassification())
                            .build()));
        }
    }

    // ── Expansion fragment ─────────────────────────────────────────────────

    /**
     * The fragment produced by expanding one node, already filtered.
     *
     * @param nodeCount nodes after filtering — what the client will actually merge, and
     *                  therefore what the activity log should record as the result size
     */
    public record ExpandResult(List<GraphNode> nodes, List<GraphEdge> edges,
                               List<GeoPoint> geo, List<rw.gov.ims.intel.model.TimelineEvent> timeline,
                               int nodeCount, int restrictedCount, boolean truncated) {
    }

    /**
     * One more hop around a single node — the "expand this node" interaction (spec §4).
     *
     * <p>Filtered by the same pass as a whole graph build. Without it, expanding a node
     * inside a filtered investigation would merge unfiltered neighbours into the view and
     * quietly defeat the filter the investigator had set.
     */
    @Transactional(readOnly = true)
    public ExpandResult expand(IntelContext ctx, String id, int hops, int maxNodes) {
        GraphAccumulator acc = new GraphAccumulator(maxNodes, maxNodes * 3);
        List<String> frontier = List.of(id);
        Set<String> visited = new LinkedHashSet<>();

        for (int h = 0; h < hops; h++) {
            List<String> next = new ArrayList<>();
            for (String nodeId : frontier) {
                if (!visited.add(nodeId)) {
                    continue;
                }
                if (acc.isFull()) {
                    break;
                }
                next.addAll(graphBuilder.expandOne(ctx, acc, nodeId, h));
            }
            if (acc.isFull()) {
                acc.markTruncated();
                break;
            }
            frontier = new ArrayList<>(new LinkedHashSet<>(next));
            if (frontier.isEmpty()) {
                break;
            }
        }

        // The expanded node itself is the subject of this fragment, so it survives its own
        // expansion the way a graph subject survives a build.
        GraphFilter.Result filtered = GraphFilter.apply(ctx.filters(), id,
                acc.nodes(), acc.edges(), acc.geo(), acc.timelineSorted());

        return new ExpandResult(filtered.nodes(), filtered.edges(), filtered.geo(),
                filtered.timeline(), filtered.nodes().size(), acc.restrictedCount(),
                acc.isTruncated());
    }

    // ── Helpers ────────────────────────────────────────────────────────────

    /** Reject placeholder and swapped coordinates before they reach the map. */
    private static boolean usable(Double lat, Double lng) {
        if (lat == null || lng == null || !Double.isFinite(lat) || !Double.isFinite(lng)) {
            return false;
        }
        if (lat == 0 && lng == 0) {
            return false;
        }
        return lat >= -35 && lat <= 40 && lng >= -20 && lng <= 55;
    }

    private static boolean inRange(String date, SearchFilters filters) {
        if (date == null) {
            return true;
        }
        String day = Timestamps.dateOnly(date);
        if (filters.dateFrom() != null && day.compareTo(filters.dateFrom()) < 0) {
            return false;
        }
        return filters.dateTo() == null || day.compareTo(filters.dateTo()) <= 0;
    }

    private static boolean areaMatches(SearchFilters f, String province, String district,
                                       String sector, String cell, String village) {
        return matches(f.province(), province) && matches(f.district(), district)
                && matches(f.sector(), sector) && matches(f.cell(), cell)
                && matches(f.village(), village);
    }

    private static boolean matches(String want, String got) {
        return want == null || got == null || got.equalsIgnoreCase(want);
    }

    private static String orDefault(String value, String fallback) {
        return value != null && !value.isBlank() ? value : fallback;
    }

    /** Sorted map points, newest first, for a stable client render. */
    public static List<GeoPoint> sortedByTime(List<GeoPoint> points) {
        List<GeoPoint> copy = new ArrayList<>(points);
        copy.sort(Comparator.comparing(GeoPoint::occurredAt,
                Comparator.nullsLast(Comparator.reverseOrder())));
        return copy;
    }
}
