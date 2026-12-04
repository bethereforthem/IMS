package rw.gov.ims.intel.model;

/**
 * One dated thing that happened to the subject (spec §7).
 *
 * @param at    ISO timestamp. Entries without a usable date are dropped, not faked.
 * @param geoId links the timeline row back to a map marker
 */
public record TimelineEvent(
        String id,
        String nodeId,
        String at,
        String title,
        String detail,
        String kind,
        String institution,
        String location,
        String geoId,
        Provenance provenance,
        String confidence) {

    public static final String REGISTRATION = "REGISTRATION";
    public static final String CASE = "CASE";
    public static final String CRIME = "CRIME";
    public static final String WARRANT = "WARRANT";
    public static final String CUSTODY = "CUSTODY";
    public static final String RELEASE = "RELEASE";
    public static final String SIGHTING = "SIGHTING";
    public static final String REPORT = "REPORT";
    public static final String ALERT = "ALERT";
    public static final String DOCUMENT = "DOCUMENT";
    public static final String OTHER = "OTHER";

    public static Builder of(String id, GraphNode node, String at, String title, String kind,
                             Provenance provenance) {
        return new Builder(id, node, at, title, kind, provenance);
    }

    public static final class Builder {
        private final String id;
        private final String nodeId;
        private final String at;
        private final String title;
        private final String kind;
        private final Provenance provenance;
        private String detail;
        private String location;
        private String geoId;
        private String confidence = NodeIds.DIRECT;

        private Builder(String id, GraphNode node, String at, String title, String kind,
                        Provenance provenance) {
            this.id = id;
            this.nodeId = node.getId();
            this.at = at;
            this.title = title;
            this.kind = kind;
            this.provenance = provenance;
        }

        public Builder detail(String v) {
            this.detail = v;
            return this;
        }

        public Builder location(String v) {
            this.location = v;
            return this;
        }

        public Builder geoId(String v) {
            this.geoId = v;
            return this;
        }

        public Builder confidence(String v) {
            this.confidence = v;
            return this;
        }

        public TimelineEvent build() {
            return new TimelineEvent(id, nodeId, at, title, detail, kind,
                    provenance == null ? null : provenance.sourceInstitution(),
                    location, geoId, provenance, confidence);
        }
    }
}
