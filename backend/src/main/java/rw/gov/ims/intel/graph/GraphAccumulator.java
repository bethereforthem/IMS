package rw.gov.ims.intel.graph;

import rw.gov.ims.intel.Timestamps;
import rw.gov.ims.intel.model.GeoPoint;
import rw.gov.ims.intel.model.GraphEdge;
import rw.gov.ims.intel.model.GraphNode;
import rw.gov.ims.intel.model.Provenance;
import rw.gov.ims.intel.model.TimelineEvent;

import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Collects one traversal's nodes, edges, map points and timeline, enforcing the budget.
 *
 * <p>The caps are what make the worst case bounded regardless of how connected a subject
 * is: a hub entity — a busy police station, a shared handset — can never pull the whole
 * database into one response.
 */
public class GraphAccumulator {

    private static final List<String> CLEARANCE_ORDER =
            List.of("UNCLASSIFIED", "CONFIDENTIAL", "SECRET", "TOP_SECRET");

    private final Map<String, GraphNode> nodes = new LinkedHashMap<>();
    private final Map<String, GraphEdge> edges = new LinkedHashMap<>();
    private final Map<String, GeoPoint> geo = new LinkedHashMap<>();
    private final Map<String, TimelineEvent> timeline = new LinkedHashMap<>();
    /** Nodes whose content was withheld, by node id. */
    private final Set<String> restricted = new LinkedHashSet<>();

    private final int maxNodes;
    private final int maxEdges;
    private boolean truncated;

    public GraphAccumulator(int maxNodes, int maxEdges) {
        this.maxNodes = maxNodes;
        this.maxEdges = maxEdges;
    }

    public boolean isFull() {
        return nodes.size() >= maxNodes || edges.size() >= maxEdges;
    }

    public boolean isTruncated() {
        return truncated;
    }

    public void markTruncated() {
        this.truncated = true;
    }

    public GraphNode node(String id) {
        return nodes.get(id);
    }

    public boolean hasNode(String id) {
        return nodes.containsKey(id);
    }

    public List<GraphNode> nodes() {
        return List.copyOf(nodes.values());
    }

    public List<GraphEdge> edges() {
        return List.copyOf(edges.values());
    }

    public List<GeoPoint> geo() {
        return List.copyOf(geo.values());
    }

    public List<TimelineEvent> timelineSorted() {
        return timeline.values().stream()
                .sorted(Comparator.comparing(TimelineEvent::at,
                        Comparator.nullsLast(Comparator.naturalOrder())))
                .toList();
    }

    public int nodeCount() {
        return nodes.size();
    }

    public int restrictedCount() {
        return restricted.size();
    }

    public void markRestricted(String id) {
        restricted.add(id);
    }

    /**
     * Insert or merge a node.
     *
     * <p>Merging matters: the same person is reached from a case, a phone and a custody
     * record, and each pass knows different things. Properties fill in blanks without
     * overwriting, provenance accumulates, and the seen-window widens.
     *
     * @return the node now held under this id — which may be the existing one
     */
    public GraphNode upsert(GraphNode incoming) {
        GraphNode existing = nodes.get(incoming.getId());
        if (existing == null) {
            if (nodes.size() >= maxNodes) {
                truncated = true;
                return incoming;
            }
            nodes.put(incoming.getId(), incoming);
            return incoming;
        }

        // A restricted stub never overwrites content the caller is allowed to see, and
        // content never overwrites a stub — whichever arrived restricted wins, because
        // the restriction came from a real access decision.
        if (incoming.isRestricted() && !existing.isRestricted()) {
            existing.setRestricted(true);
            existing.setRestrictedReason(incoming.getRestrictedReason());
            existing.setProperties(new LinkedHashMap<>());
            existing.setLabel(incoming.getLabel());
            existing.setSublabel(incoming.getSublabel());
        }

        if (!existing.isRestricted()) {
            if (isBlank(existing.getSublabel()) && !isBlank(incoming.getSublabel())) {
                existing.setSublabel(incoming.getSublabel());
            }
            for (Map.Entry<String, Object> e : incoming.getProperties().entrySet()) {
                Object value = e.getValue();
                if (value == null || "".equals(value)) {
                    continue;
                }
                Object held = existing.getProperties().get(e.getKey());
                if (held == null || "".equals(held)) {
                    existing.getProperties().put(e.getKey(), value);
                }
            }
        }

        for (String inst : incoming.getInstitutions()) {
            if (!existing.getInstitutions().contains(inst)) {
                existing.getInstitutions().add(inst);
            }
        }
        for (Provenance p : incoming.getProvenance()) {
            boolean dup = existing.getProvenance().stream().anyMatch(q ->
                    eq(q.sourceTable(), p.sourceTable())
                            && eq(q.sourceId(), p.sourceId())
                            && eq(q.recordType(), p.recordType()));
            if (!dup) {
                existing.getProvenance().add(p);
            }
        }
        existing.setFirstSeen(Timestamps.min(existing.getFirstSeen(), incoming.getFirstSeen()));
        existing.setLastSeen(Timestamps.max(existing.getLastSeen(), incoming.getLastSeen()));
        if (incoming.getDegree() != null) {
            existing.setDegree(existing.getDegree() == null
                    ? incoming.getDegree()
                    : Math.min(existing.getDegree(), incoming.getDegree()));
        }
        if (incoming.getClassification() != null
                && rankOf(incoming.getClassification()) > rankOf(existing.getClassification())) {
            existing.setClassification(incoming.getClassification());
        }
        return existing;
    }

    public void link(GraphEdge edge) {
        if (edge.source().equals(edge.target())) {
            return;
        }
        // Both endpoints must exist — an edge to a node the cap dropped would render as
        // a dangling line.
        if (!nodes.containsKey(edge.source()) || !nodes.containsKey(edge.target())) {
            return;
        }
        GraphEdge prev = edges.get(edge.id());
        if (prev != null) {
            // Keep the strongest claim if the same pair is reached twice.
            if (!prev.isDirect() && edge.isDirect()) {
                edges.put(edge.id(), edge);
            }
            return;
        }
        if (edges.size() >= maxEdges) {
            truncated = true;
            return;
        }
        edges.put(edge.id(), edge);
    }

    public void addGeo(GeoPoint point) {
        if (point != null) {
            geo.putIfAbsent(point.id(), point);
        }
    }

    public void addTimeline(TimelineEvent event) {
        if (event != null && event.at() != null) {
            timeline.putIfAbsent(event.id(), event);
        }
    }

    private static int rankOf(String clearance) {
        return clearance == null ? -1 : CLEARANCE_ORDER.indexOf(clearance);
    }

    private static boolean isBlank(String v) {
        return v == null || v.isEmpty();
    }

    private static boolean eq(String a, String b) {
        return a == null ? b == null : a.equals(b);
    }
}
