package rw.gov.ims.intel.model;

import java.util.List;

/**
 * A surfaced lead — never an accusation (spec §13).
 *
 * <p>Every headline states what the records show and stops there. "This number appears
 * in 4 records associated with 3 individuals" is a fact about the data; "these people
 * are conspiring" is not, and nothing in this layer will ever say it.
 *
 * @param strength LOW | MEDIUM | HIGH — how unusual the pattern is, not how criminal
 * @param nodeIds  nodes the investigator should look at next
 */
public record Correlation(
        String id,
        String kind,
        String headline,
        String detail,
        String strength,
        List<String> nodeIds,
        List<Provenance> provenance) {

    public static final String LOW = "LOW";
    public static final String MEDIUM = "MEDIUM";
    public static final String HIGH = "HIGH";

    /** Sort order used to present the strongest lead first. */
    public int strengthRank() {
        return switch (strength) {
            case HIGH -> 0;
            case MEDIUM -> 1;
            default -> 2;
        };
    }
}
