package rw.gov.ims.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import org.springdoc.webmvc.api.OpenApiWebMvcResource;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Locale;

/**
 * The machine-readable API description, at the path the clients already use.
 *
 * <p>Springdoc publishes the same document at {@code /v3/api-docs}; this is the stable
 * {@code /api/v1/openapi} alias the mobile clients and tooling were written against. It
 * delegates to springdoc's own resource bean rather than rebuilding one, so the two paths
 * can never describe different APIs.
 *
 * <p><strong>Authenticated deliberately.</strong> The spec enumerates every endpoint and
 * the exact permission each one requires — a map of the system's attack surface and of
 * which role reaches which classified material. It is RESTRICTED, and the security filter
 * chain requires a bearer token for it.
 */
@RestController
@Tag(name = "OpenAPI", description = "The machine-readable API description.")
public class OpenApiController {

    private final OpenApiWebMvcResource springdoc;

    public OpenApiController(OpenApiWebMvcResource springdoc) {
        this.springdoc = springdoc;
    }

    @GetMapping(value = "/api/v1/openapi", produces = MediaType.APPLICATION_JSON_VALUE)
    @Operation(summary = "The OpenAPI description of this service",
            description = "Authenticated: the document maps every endpoint to the permission it "
                    + "requires, which is itself restricted material.")
    public byte[] openapi(HttpServletRequest request) throws Exception {
        // Springdoc hands back the already-serialised document; returning the bytes
        // verbatim avoids a decode/re-encode round trip that could alter the JSON.
        return springdoc.openapiJson(request, "/v3/api-docs", Locale.ENGLISH);
    }
}
