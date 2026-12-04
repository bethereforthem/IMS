package rw.gov.ims.intel;

import jakarta.servlet.http.HttpServletRequest;
import rw.gov.ims.intel.model.NodeIds;
import rw.gov.ims.intel.model.SearchFilters;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/**
 * Query string → {@link SearchFilters} (spec §14).
 *
 * <p>One parser shared by every intel route, so a filter means the same thing on the
 * search, the graph and the map. Unknown or malformed values are dropped rather than
 * passed through — a filter the backend does not understand must not silently widen a
 * result set.
 *
 * <p>Ported from {@code web/src/lib/intel/filters.ts}.
 */
public final class IntelFilters {

    private IntelFilters() {
    }

    private static final Pattern DATE_SHAPE = Pattern.compile("^\\d{4}-\\d{2}-\\d{2}([T ].*)?$");

    private static String clean(HttpServletRequest req, String name) {
        String v = req.getParameter(name);
        if (v == null) {
            return null;
        }
        String t = v.trim();
        return t.isEmpty() ? null : t;
    }

    /** Accept YYYY-MM-DD or a full ISO timestamp; reject anything else. */
    private static String cleanDate(HttpServletRequest req, String name) {
        String t = clean(req, name);
        if (t == null || !DATE_SHAPE.matcher(t).matches()) {
            return null;
        }
        try {
            LocalDate.parse(t.substring(0, 10));
        } catch (DateTimeParseException e) {
            return null;
        }
        return t.substring(0, 10);
    }

    public static SearchFilters parse(HttpServletRequest req) {
        String types = clean(req, "entity_types");
        List<String> parsedTypes = null;
        if (types != null) {
            List<String> acc = new ArrayList<>();
            for (String s : types.split(",")) {
                String t = s.trim();
                if (NodeIds.isEntityType(t)) {
                    acc.add(t);
                }
            }
            parsedTypes = acc.isEmpty() ? null : acc;
        }

        return new SearchFilters(
                clean(req, "institution"),
                clean(req, "case_status"),
                clean(req, "crime_type"),
                clean(req, "person_role"),
                cleanDate(req, "date_from"),
                cleanDate(req, "date_to"),
                clean(req, "province"),
                clean(req, "district"),
                clean(req, "sector"),
                clean(req, "cell"),
                clean(req, "village"),
                parsedTypes,
                clean(req, "record_type"));
    }

    /** Bounded integer query param. */
    public static int intParam(HttpServletRequest req, String name, int fallback, int min, int max) {
        String raw = req.getParameter(name);
        if (raw == null || raw.isBlank()) {
            return fallback;
        }
        try {
            return Math.min(max, Math.max(min, Integer.parseInt(raw.trim())));
        } catch (NumberFormatException e) {
            return fallback;
        }
    }
}
