package rw.gov.ims.intel.model;

import lombok.Getter;
import lombok.Setter;

/**
 * One search result.
 *
 * <p>Mutable because the same entity can match several ways — a name <em>and</em> a
 * telephone — and both reasons have to end up on one row so the investigator can see
 * why it surfaced.
 *
 * @see QueryKinds for the {@code matchKind} vocabulary
 */
@Getter
@Setter
public class SearchHit {

    private GraphNode node;
    /** 0–1. Exact identifier matches score 1, fuzzy name matches score lower. */
    private double score;
    /** Why this row matched, e.g. "National ID exact match". */
    private String matchedOn;
    private String matchKind;

    public SearchHit(GraphNode node, double score, String matchedOn, String matchKind) {
        this.node = node;
        this.score = score;
        this.matchedOn = matchedOn;
        this.matchKind = matchKind;
    }
}
