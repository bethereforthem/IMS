package rw.gov.ims.intel.graph;

import rw.gov.ims.intel.IntelAccess;
import rw.gov.ims.intel.model.GraphNode;
import rw.gov.ims.intel.model.SearchFilters;
import rw.gov.ims.intel.registry.Roster;
import rw.gov.ims.intel.source.SourceIndex;

import java.util.HashMap;
import java.util.Map;

/**
 * Everything one intelligence request needs, resolved once.
 *
 * <p>The index and roster are process-wide caches; the access decision and the filters
 * belong to this caller alone. {@code caseNodes} is a per-request memo so a case reached
 * from six different postings is fetched once.
 */
public class IntelContext {

    private final IntelAccess access;
    private final SourceIndex index;
    private final Roster roster;
    private final SearchFilters filters;
    private final Map<String, GraphNode> caseNodes = new HashMap<>();

    public IntelContext(IntelAccess access, SourceIndex index, Roster roster, SearchFilters filters) {
        this.access = access;
        this.index = index;
        this.roster = roster;
        this.filters = filters == null ? SearchFilters.EMPTY : filters;
    }

    public IntelAccess access() {
        return access;
    }

    public SourceIndex index() {
        return index;
    }

    public Roster roster() {
        return roster;
    }

    public SearchFilters filters() {
        return filters;
    }

    public Map<String, GraphNode> caseNodeCache() {
        return caseNodes;
    }
}
