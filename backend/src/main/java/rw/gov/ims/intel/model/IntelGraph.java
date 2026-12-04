package rw.gov.ims.intel.model;

import lombok.Getter;
import lombok.Setter;

import java.util.List;

/**
 * The full result of an intelligence query — the four synchronised views the
 * workspace renders from one payload.
 *
 * @param restrictedCount nodes that exist but were withheld, counted for the
 *                        "restricted" notice
 * @param truncated       set when expansion hit a cap, so the UI can offer to expand
 *                        specific nodes rather than widening everything
 */
@Getter
@Setter
public class IntelGraph {

    private List<GraphNode> nodes;
    private List<GraphEdge> edges;
    private List<GeoPoint> geo;
    private List<TimelineEvent> timeline;
    private List<Correlation> correlations;
    private int restrictedCount;
    private boolean truncated;
    private String subjectId;
    private String generatedAt;

    public IntelGraph(List<GraphNode> nodes, List<GraphEdge> edges, List<GeoPoint> geo,
                      List<TimelineEvent> timeline, List<Correlation> correlations,
                      int restrictedCount, boolean truncated, String subjectId, String generatedAt) {
        this.nodes = nodes;
        this.edges = edges;
        this.geo = geo;
        this.timeline = timeline;
        this.correlations = correlations;
        this.restrictedCount = restrictedCount;
        this.truncated = truncated;
        this.subjectId = subjectId;
        this.generatedAt = generatedAt;
    }
}
