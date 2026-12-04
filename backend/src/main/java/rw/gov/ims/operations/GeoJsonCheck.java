package rw.gov.ims.operations;

import com.fasterxml.jackson.databind.JsonNode;

import java.util.Map;
import java.util.Set;

/**
 * Validates the GeoJSON geometry of a map object before it reaches PostGIS.
 *
 * <p>The database derives a geometry from the GeoJSON in a generated column, so a
 * malformed shape would surface as an opaque SQL error and fail the whole batch.
 * Checking here turns it into a 400 the planner can read, and caps the size of
 * what one object may carry.
 */
public final class GeoJsonCheck {

    private GeoJsonCheck() {
    }

    /** A drawn plan object has no business carrying more vertices than this. */
    public static final int MAX_VERTICES = 5000;

    /** Which geometry each kind of object may hold. */
    private static final Map<String, Set<String>> KIND_GEOMETRY = Map.of(
            "symbol", Set.of("Point"),
            "text", Set.of("Point"),
            "circle", Set.of("Point"),
            "line", Set.of("LineString"),
            "route", Set.of("LineString"),
            "freehand", Set.of("LineString"),
            "polygon", Set.of("Polygon", "MultiPolygon"),
            "rectangle", Set.of("Polygon"));

    public static Set<String> kinds() {
        return KIND_GEOMETRY.keySet();
    }

    /**
     * @return null when valid, otherwise an operator-readable reason
     */
    public static String validate(String kind, JsonNode geometry) {
        if (kind == null || !KIND_GEOMETRY.containsKey(kind)) {
            return "Unknown object kind: " + kind;
        }
        if (geometry == null || !geometry.isObject()) {
            return "Geometry is missing.";
        }
        String type = geometry.path("type").asText("");
        if (!KIND_GEOMETRY.get(kind).contains(type)) {
            return "A " + kind + " cannot have a " + (type.isEmpty() ? "missing" : type) + " geometry.";
        }
        JsonNode coords = geometry.get("coordinates");
        if (coords == null || !coords.isArray()) {
            return "Geometry has no coordinates.";
        }
        int[] count = {0};
        String problem = switch (type) {
            case "Point" -> position(coords, count);
            case "LineString" -> line(coords, count);
            case "Polygon" -> polygon(coords, count);
            case "MultiPolygon" -> multiPolygon(coords, count);
            default -> "Unsupported geometry type " + type;
        };
        if (problem != null) {
            return problem;
        }
        return count[0] > MAX_VERTICES ? "Shape has more than " + MAX_VERTICES + " points; simplify it." : null;
    }

    /** Validate an area-of-operations geometry. */
    public static String validateArea(JsonNode geometry) {
        return validate("polygon", geometry);
    }

    private static String position(JsonNode p, int[] count) {
        if (!p.isArray() || p.size() < 2 || !p.get(0).isNumber() || !p.get(1).isNumber()) {
            return "A coordinate must be [longitude, latitude].";
        }
        double lng = p.get(0).asDouble();
        double lat = p.get(1).asDouble();
        if (!Double.isFinite(lng) || !Double.isFinite(lat) || lng < -180 || lng > 180 || lat < -90 || lat > 90) {
            return "Coordinate out of range: [" + lng + ", " + lat + "].";
        }
        count[0]++;
        return null;
    }

    private static String line(JsonNode c, int[] count) {
        if (c.size() < 2) {
            return "A line needs at least two points.";
        }
        for (JsonNode p : c) {
            String e = position(p, count);
            if (e != null) {
                return e;
            }
        }
        return null;
    }

    private static String polygon(JsonNode rings, int[] count) {
        if (rings.isEmpty()) {
            return "A polygon needs an outer ring.";
        }
        for (JsonNode ring : rings) {
            if (!ring.isArray() || ring.size() < 4) {
                return "A polygon ring needs at least four points (closed).";
            }
            String e = line(ring, count);
            if (e != null) {
                return e;
            }
            JsonNode first = ring.get(0);
            JsonNode last = ring.get(ring.size() - 1);
            if (first.get(0).asDouble() != last.get(0).asDouble() || first.get(1).asDouble() != last.get(1).asDouble()) {
                return "A polygon ring must end where it starts.";
            }
        }
        return null;
    }

    private static String multiPolygon(JsonNode polys, int[] count) {
        if (polys.isEmpty()) {
            return "A multipolygon needs at least one polygon.";
        }
        for (JsonNode poly : polys) {
            if (!poly.isArray()) {
                return "Malformed multipolygon.";
            }
            String e = polygon(poly, count);
            if (e != null) {
                return e;
            }
        }
        return null;
    }
}
