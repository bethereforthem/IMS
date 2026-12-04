package rw.gov.ims.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import rw.gov.ims.service.GeoService;

/**
 * Place lookup and directions over OpenStreetMap, proxied server-side.
 *
 * <p>Authenticated but not permission-gated: these are map utilities backing the
 * location pickers and the route overlay, and carry no case or subject data. What an
 * operator may see on a map is decided by the endpoints that supply the markers.
 */
@RestController
@RequestMapping("/api/v1/geo")
@Tag(name = "Geo", description = "Place search and directions.")
public class GeoController {

    private final GeoService geo;

    public GeoController(GeoService geo) {
        this.geo = geo;
    }

    @GetMapping("/search")
    @Operation(summary = "Search for a place",
            description = """
                    Nominatim lookup biased to Rwanda, capped at six matches and cached
                    for ten minutes.

                    A query shorter than two characters returns empty without calling out
                    — the result would match half the country.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Matches, possibly empty"),
            @ApiResponse(responseCode = "503", description = "Upstream geocoder unavailable")
    })
    public GeoService.SearchResults search(
            @Parameter(description = "Place name. Fewer than 2 characters returns empty.")
            @RequestParam(required = false) String q) {
        return geo.search(q);
    }

    @GetMapping("/route")
    @Operation(summary = "Directions between waypoints",
            description = """
                    OSRM directions across 2–12 waypoints, given as `lng,lat` pairs
                    separated by `;` — note the order is longitude first, matching OSRM.

                    Returns total and per-leg distance and duration, turn-by-turn
                    manoeuvres, and the geometry as `[lat, lng]` pairs ready for a Leaflet
                    polyline.

                    Set `compare=true` to additionally price the other travel modes; they
                    are fetched concurrently and without geometry, so the comparison costs
                    one round trip rather than three. A mode with no viable route appears
                    in `by_mode` as null rather than being omitted.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "The route"),
            @ApiResponse(responseCode = "400", description = "Bad mode, too few or too many points, or a malformed coordinate"),
            @ApiResponse(responseCode = "404", description = "No route exists between the points for this mode"),
            @ApiResponse(responseCode = "503", description = "Upstream routing service unavailable")
    })
    public GeoService.Route route(
            @Parameter(description = "`lng,lat` pairs separated by `;`. Two to twelve.")
            @RequestParam(required = false) String points,
            @Parameter(description = "car, bike or foot. Defaults to car.")
            @RequestParam(required = false) String mode,
            @Parameter(description = "Also price the other travel modes.")
            @RequestParam(required = false, defaultValue = "false") boolean compare) {
        return geo.route(points, mode, compare);
    }
}
