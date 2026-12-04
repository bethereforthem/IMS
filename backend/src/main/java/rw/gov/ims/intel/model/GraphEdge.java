package rw.gov.ims.intel.model;

/**
 * A relationship between two entities.
 *
 * @param type       machine label, e.g. {@code SUSPECT_IN_CASE}, {@code SHARES_PHONE}
 * @param label      human label rendered on the edge, e.g. "suspect in"
 * @param confidence {@code DIRECT} when a foreign key or an explicit field in one
 *                   source row states it; {@code INFERRED} when two records merely
 *                   share a normalised identifier or a name key. An inferred link is
 *                   a lead, not a fact, and the UI always labels it as such — nothing
 *                   in this system may promote a name-only match to DIRECT.
 * @param basis      plain-language reason the link exists, shown verbatim in the UI
 */
public record GraphEdge(
        String id,
        String source,
        String target,
        String type,
        String label,
        String confidence,
        String basis,
        Provenance provenance,
        String occurredAt) {

    public static GraphEdge of(String source, String target, String type, String label,
                               String confidence, String basis, Provenance provenance) {
        return of(source, target, type, label, confidence, basis, provenance, null);
    }

    public static GraphEdge of(String source, String target, String type, String label,
                               String confidence, String basis, Provenance provenance,
                               String occurredAt) {
        return new GraphEdge(NodeIds.edgeId(source, target, type), source, target,
                type, label, confidence, basis, provenance, occurredAt);
    }

    public boolean isDirect() {
        return NodeIds.DIRECT.equals(confidence);
    }
}
