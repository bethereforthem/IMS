package rw.gov.ims.service;

import com.fasterxml.jackson.databind.JsonNode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.client.ClientHttpRequestFactory;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import rw.gov.ims.common.ApiException;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Place search and directions, proxied server-side over OpenStreetMap services.
 *
 * <p>Proxied rather than called from the browser for three reasons: Nominatim's usage
 * policy requires an identifying User-Agent, the responses are worth caching across
 * operators, and no third-party endpoint should be reachable directly from a console
 * session.
 *
 * <p>Everything here is open data over open-source routing — no API key, no account.
 */
@Service
public class GeoService {

    private static final Logger log = LoggerFactory.getLogger(GeoService.class);

    private static final String USER_AGENT =
            "IMS-Rwanda/3.0 (intelligence management system; contact: admin@ims.gov.rw)";

    private static final String NOMINATIM =
            "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6"
                    + "&viewbox=28.85,-1.05,30.90,-2.85&bounded=0&countrycodes=rw&q=";

    /**
     * The public OSRM demo server carries only the car profile. FOSSGIS hosts one
     * instance per profile speaking the identical API — the same ones the
     * openstreetmap.org directions panel uses — so a travel mode is a change of host,
     * not of protocol.
     */
    private static final Map<String, String> MODE_ENDPOINT = Map.of(
            "car", "https://routing.openstreetmap.de/routed-car/route/v1/driving",
            "bike", "https://routing.openstreetmap.de/routed-bike/route/v1/driving",
            "foot", "https://routing.openstreetmap.de/routed-foot/route/v1/driving");

    /** Only the car profile has a second public instance to fall back to. */
    private static final String CAR_FALLBACK =
            "https://router.project-osrm.org/route/v1/driving";

    private static final Map<String, String> MODE_LABEL = Map.of(
            "car", "Driving", "bike", "Cycling", "foot", "Walking");

    public static final List<String> TRAVEL_MODES = List.of("car", "bike", "foot");

    private static final int MAX_POINTS = 12;
    private static final Duration SEARCH_TTL = Duration.ofMinutes(10);
    private static final Duration ROUTE_TTL = Duration.ofMinutes(5);
    private static final int MAX_SEARCH_ENTRIES = 500;
    private static final int MAX_ROUTE_ENTRIES = 300;

    private final RestClient restClient;

    private final Map<String, Cached<List<Place>>> searchCache = new ConcurrentHashMap<>();
    private final Map<String, Cached<Route>> routeCache = new ConcurrentHashMap<>();

    public GeoService(RestClient.Builder builder) {
        this.restClient = builder.requestFactory(timeoutFactory()).build();
    }

    private static ClientHttpRequestFactory timeoutFactory() {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout((int) Duration.ofSeconds(10).toMillis());
        factory.setReadTimeout((int) Duration.ofSeconds(10).toMillis());
        return factory;
    }

    private record Cached<T>(long at, T value) {
        boolean fresh(Duration ttl) {
            return System.currentTimeMillis() - at < ttl.toMillis();
        }
    }

    // ── Place search ─────────────────────────────────────────────────────────

    public record Place(String name, double lat, double lng, String type) {
    }

    public record SearchResults(List<Place> results) {
    }

    /**
     * Look up a place name, biased to Rwanda.
     *
     * <p>A query shorter than two characters returns empty rather than querying —
     * Nominatim would match half the country and the result would be noise.
     */
    public SearchResults search(String query) {
        String q = query == null ? "" : query.trim();
        if (q.length() < 2) {
            return new SearchResults(List.of());
        }

        String key = q.toLowerCase();
        Cached<List<Place>> hit = searchCache.get(key);
        if (hit != null && hit.fresh(SEARCH_TTL)) {
            return new SearchResults(hit.value());
        }

        JsonNode raw;
        try {
            raw = restClient.get()
                    .uri(NOMINATIM + URLEncoder.encode(q, StandardCharsets.UTF_8))
                    .header("User-Agent", USER_AGENT)
                    .header("Accept", "application/json")
                    .retrieve()
                    .body(JsonNode.class);
        } catch (RuntimeException e) {
            log.warn("[geo] place search failed for '{}': {}", q, e.getMessage());
            throw ApiException.unavailable("Location search unavailable");
        }

        List<Place> results = new ArrayList<>();
        if (raw != null && raw.isArray()) {
            for (JsonNode p : raw) {
                results.add(new Place(
                        p.path("display_name").asText(""),
                        p.path("lat").asDouble(),
                        p.path("lon").asDouble(),
                        p.path("type").asText("")));
            }
        }

        put(searchCache, key, results, MAX_SEARCH_ENTRIES);
        return new SearchResults(results);
    }

    // ── Directions ───────────────────────────────────────────────────────────

    public record Step(String instruction, long distance_m, long duration_s, int leg) {
    }

    public record Leg(long distance_m, long duration_s) {
    }

    public record ModeSummary(long distance_m, long duration_s, String label) {
    }

    public record Route(String mode,
                        String mode_label,
                        long distance_m,
                        long duration_s,
                        List<double[]> coordinates,
                        List<Leg> legs,
                        List<Step> steps,
                        Map<String, ModeSummary> by_mode) {
    }

    /**
     * Directions across up to {@value #MAX_POINTS} waypoints.
     *
     * <p>The selected mode is fetched with full geometry; when {@code compare} is set the
     * other two are priced without geometry and concurrently, so offering the comparison
     * costs one round trip rather than three sequential ones.
     *
     * <p>Coordinates come back as {@code [lat, lng]} — OSRM emits {@code [lng, lat]}, and
     * the console feeds these straight into a Leaflet polyline.
     */
    public Route route(String pointsParam, String modeParam, boolean compare) {
        String mode = modeParam == null || modeParam.isBlank()
                ? "car" : modeParam.toLowerCase();
        if (!TRAVEL_MODES.contains(mode)) {
            throw ApiException.badRequest("mode must be one of: " + String.join(", ", TRAVEL_MODES));
        }

        List<String> points = new ArrayList<>();
        for (String p : (pointsParam == null ? "" : pointsParam.trim()).split(";")) {
            if (!p.isBlank()) {
                points.add(p.trim());
            }
        }
        if (points.size() < 2) {
            throw ApiException.badRequest("At least 2 points are required");
        }
        if (points.size() > MAX_POINTS) {
            throw ApiException.badRequest("Maximum " + MAX_POINTS + " points supported");
        }
        for (String p : points) {
            validateCoordinate(p);
        }

        String key = mode + "|" + compare + "|" + String.join(";", points);
        Cached<Route> hit = routeCache.get(key);
        if (hit != null && hit.fresh(ROUTE_TTL)) {
            return hit.value();
        }

        List<String> otherModes = compare
                ? TRAVEL_MODES.stream().filter(m -> !m.equals(mode)).toList()
                : List.of();

        CompletableFuture<JsonNode> primaryCall = CompletableFuture.supplyAsync(
                () -> fetchRoute(MODE_ENDPOINT.get(mode), points, true));
        List<CompletableFuture<JsonNode>> otherCalls = otherModes.stream()
                .map(m -> CompletableFuture.supplyAsync(
                        () -> fetchRoute(MODE_ENDPOINT.get(m), points, false)))
                .toList();

        JsonNode primary = primaryCall.join();
        if ((primary == null || !"Ok".equals(primary.path("code").asText())) && "car".equals(mode)) {
            primary = fetchRoute(CAR_FALLBACK, points, true);
        }

        if (primary == null) {
            throw ApiException.unavailable("Routing service unavailable");
        }
        if (!"Ok".equals(primary.path("code").asText()) || !primary.path("routes").elements().hasNext()) {
            throw ApiException.notFound("No " + MODE_LABEL.get(mode).toLowerCase()
                    + " route found between the selected points");
        }

        JsonNode route = primary.path("routes").get(0);
        JsonNode legsNode = route.path("legs");

        List<Leg> legs = new ArrayList<>();
        List<Step> steps = new ArrayList<>();
        for (int i = 0; i < legsNode.size(); i++) {
            JsonNode leg = legsNode.get(i);
            legs.add(new Leg(Math.round(leg.path("distance").asDouble()),
                    Math.round(leg.path("duration").asDouble())));

            for (JsonNode s : leg.path("steps")) {
                double distance = s.path("distance").asDouble();
                String type = s.path("maneuver").path("type").asText("continue");
                // OSRM emits a zero-length arrival step at the end of every leg. Keep
                // only the final one, so a multi-stop route does not read as a series
                // of arrivals.
                boolean lastArrival = i == legsNode.size() - 1 && "arrive".equals(type);
                if (distance > 0 || lastArrival) {
                    steps.add(new Step(describeStep(s), Math.round(distance),
                            Math.round(s.path("duration").asDouble()), i));
                }
            }
        }

        List<double[]> coordinates = new ArrayList<>();
        for (JsonNode c : route.path("geometry").path("coordinates")) {
            coordinates.add(new double[]{c.get(1).asDouble(), c.get(0).asDouble()});
        }

        Map<String, ModeSummary> byMode = new LinkedHashMap<>();
        byMode.put(mode, new ModeSummary(Math.round(route.path("distance").asDouble()),
                Math.round(route.path("duration").asDouble()), MODE_LABEL.get(mode)));
        for (int i = 0; i < otherModes.size(); i++) {
            String m = otherModes.get(i);
            JsonNode r = otherCalls.get(i).join();
            JsonNode alt = (r != null && "Ok".equals(r.path("code").asText()))
                    ? r.path("routes").path(0) : null;
            // A null entry rather than an omitted key, so the client can say "no walking
            // route" instead of leaving a silent gap in the comparison.
            byMode.put(m, alt == null || alt.isMissingNode() ? null
                    : new ModeSummary(Math.round(alt.path("distance").asDouble()),
                            Math.round(alt.path("duration").asDouble()), MODE_LABEL.get(m)));
        }

        Route result = new Route(mode, MODE_LABEL.get(mode),
                Math.round(route.path("distance").asDouble()),
                Math.round(route.path("duration").asDouble()),
                coordinates, legs, steps, byMode);

        put(routeCache, key, result, MAX_ROUTE_ENTRIES);
        return result;
    }

    private JsonNode fetchRoute(String endpoint, List<String> points, boolean withGeometry) {
        String query = withGeometry
                ? "?overview=full&geometries=geojson&steps=true&alternatives=false"
                : "?overview=false&steps=false&alternatives=false";
        try {
            return restClient.get()
                    .uri(endpoint + "/" + String.join(";", points) + query)
                    .header("User-Agent", "IMS-Rwanda/3.0 (intelligence management system)")
                    .retrieve()
                    .body(JsonNode.class);
        } catch (RuntimeException e) {
            log.warn("[geo] routing call to {} failed: {}", endpoint, e.getMessage());
            return null;
        }
    }

    /** A human-readable instruction from an OSRM manoeuvre. */
    private static String describeStep(JsonNode step) {
        String type = step.path("maneuver").path("type").asText("continue");
        String modifier = step.path("maneuver").path("modifier").asText("");
        String road = step.path("name").asText("").trim();

        String base = switch (type) {
            case "depart" -> "Head out";
            case "arrive" -> "Arrive at destination";
            case "roundabout", "rotary" -> "Take the roundabout";
            case "merge" -> "Merge";
            case "fork" -> modifier.isEmpty() ? "Keep going at the fork" : "Keep " + modifier;
            case "new name" -> "Continue";
            case "turn" -> modifier.isEmpty() ? "Turn" : "Turn " + modifier;
            default -> modifier.isEmpty() ? type : type + " " + modifier;
        };

        String sentence = base.isEmpty() ? base
                : Character.toUpperCase(base.charAt(0)) + base.substring(1);
        return !road.isEmpty() && !"arrive".equals(type) ? sentence + " onto " + road : sentence;
    }

    private static void validateCoordinate(String pair) {
        String[] parts = pair.split(",");
        if (parts.length != 2) {
            throw ApiException.badRequest("Invalid coordinate pair: " + pair);
        }
        try {
            double lng = Double.parseDouble(parts[0]);
            double lat = Double.parseDouble(parts[1]);
            if (!Double.isFinite(lng) || !Double.isFinite(lat)
                    || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
                throw ApiException.badRequest("Invalid coordinate pair: " + pair);
            }
        } catch (NumberFormatException e) {
            throw ApiException.badRequest("Invalid coordinate pair: " + pair);
        }
    }

    /** Insert, evicting the oldest entry once the cache exceeds its bound. */
    private static <T> void put(Map<String, Cached<T>> cache, String key, T value, int max) {
        cache.put(key, new Cached<>(System.currentTimeMillis(), value));
        if (cache.size() > max) {
            cache.entrySet().stream()
                    .min(Comparator.comparingLong(e -> e.getValue().at()))
                    .map(Map.Entry::getKey)
                    .ifPresent(cache::remove);
        }
    }
}
