package rw.gov.ims.intel.model;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.util.List;

/**
 * The filter set shared by every intelligence route, so a filter means the same thing
 * on the search, the graph and the map (spec §14).
 *
 * <p>Serialised with {@code NON_NULL} on purpose: this object is echoed into
 * {@code intel_activity_log.filters} and frozen into a report payload, and both should
 * record only what the investigator actually chose — not a wall of nulls implying
 * filters that were never set.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record SearchFilters(
        String institution,
        String caseStatus,
        String crimeType,
        String personRole,
        String dateFrom,
        String dateTo,
        String province,
        String district,
        String sector,
        String cell,
        String village,
        List<String> entityTypes,
        String recordType) {

    public static final SearchFilters EMPTY =
            new SearchFilters(null, null, null, null, null, null, null, null, null, null, null, null, null);

    public boolean isEmpty() {
        return institution == null && caseStatus == null && crimeType == null && personRole == null
                && dateFrom == null && dateTo == null && province == null && district == null
                && sector == null && cell == null && village == null
                && (entityTypes == null || entityTypes.isEmpty()) && recordType == null;
    }
}
