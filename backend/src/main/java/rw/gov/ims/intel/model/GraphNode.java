package rw.gov.ims.intel.model;

import lombok.Getter;
import lombok.Setter;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * One entity in the intelligence graph.
 *
 * <p>Mutable by design. The same person is reached from a case, a phone and a custody
 * record within one traversal, and each pass knows different things — so nodes merge
 * rather than replace (see {@code GraphAccumulator.upsert}). A record type would force
 * a rebuild-and-swap on every merge and lose the identity of the object the
 * accumulator already handed out.
 */
@Getter
@Setter
public class GraphNode {

    /** Stable synthetic id — {@code type:naturalKey}. Deterministic across calls. */
    private String id;
    private String type;
    /** Primary display label. */
    private String label;
    /** Secondary line (IMS ref, case number, normalised identifier…). */
    private String sublabel;
    /** Institutions holding at least one record that contributed to this node. */
    private List<String> institutions = new ArrayList<>();
    /** Highest clearance level seen on any contributing record. */
    private String classification;
    /** Type-specific summary fields for the detail panel. */
    private Map<String, Object> properties = new LinkedHashMap<>();
    /** Every source record that contributed to this node. */
    private List<Provenance> provenance = new ArrayList<>();
    /**
     * True when the caller may not read the underlying record. The node still appears
     * in the graph — so the investigator learns a connection exists — but carries no
     * identifying detail (spec §12).
     */
    private Boolean restricted;
    /** Set when restricted; explains what is being withheld. */
    private String restrictedReason;
    /** Earliest / latest timestamps across contributing records. */
    private String firstSeen;
    private String lastSeen;
    /** How many hops from the search subject this node was discovered at. */
    private Integer degree;

    public boolean isRestricted() {
        return Boolean.TRUE.equals(restricted);
    }

    public static Builder of(String type, String key, String label) {
        return new Builder(type, key, label);
    }

    /** Mirrors {@code mkNode()} — every optional field defaults the same way. */
    public static final class Builder {
        private final GraphNode node = new GraphNode();

        private Builder(String type, String key, String label) {
            node.id = NodeIds.nodeId(type, key);
            node.type = type;
            node.label = label;
        }

        public Builder sublabel(String v) {
            node.sublabel = v;
            return this;
        }

        public Builder institution(String v) {
            if (v != null && !v.isBlank() && !node.institutions.contains(v)) {
                node.institutions.add(v);
            }
            return this;
        }

        public Builder institutions(List<String> v) {
            if (v != null) {
                v.forEach(this::institution);
            }
            return this;
        }

        public Builder classification(String v) {
            node.classification = v;
            return this;
        }

        public Builder prop(String key, Object value) {
            node.properties.put(key, value);
            return this;
        }

        public Builder properties(Map<String, Object> v) {
            if (v != null) {
                node.properties.putAll(v);
            }
            return this;
        }

        public Builder provenance(Provenance v) {
            if (v != null) {
                node.provenance.add(v);
            }
            return this;
        }

        public Builder firstSeen(String v) {
            node.firstSeen = v;
            return this;
        }

        public Builder lastSeen(String v) {
            node.lastSeen = v;
            return this;
        }

        public Builder degree(Integer v) {
            node.degree = v;
            return this;
        }

        public GraphNode build() {
            return node;
        }
    }
}
