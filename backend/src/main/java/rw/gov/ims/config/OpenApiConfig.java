package rw.gov.ims.config;

import io.swagger.v3.oas.models.Components;
import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.info.Contact;
import io.swagger.v3.oas.models.info.Info;
import io.swagger.v3.oas.models.info.License;
import io.swagger.v3.oas.models.security.SecurityRequirement;
import io.swagger.v3.oas.models.security.SecurityScheme;
import io.swagger.v3.oas.models.servers.Server;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.util.List;

/**
 * OpenAPI 3 description of the API, served at {@code /v3/api-docs} with an
 * interactive console at {@code /swagger-ui.html}.
 *
 * <p>The in-app API reference page at {@code /api-docs} continues to read the
 * specification from {@code /api/v1/openapi}, which is proxied to the springdoc
 * document — so the documentation the operators see is generated from the running
 * controllers rather than maintained by hand.
 */
@Configuration
public class OpenApiConfig {

    @Bean
    public OpenAPI imsOpenAPI() {
        SecurityScheme bearer = new SecurityScheme()
                .type(SecurityScheme.Type.HTTP)
                .scheme("bearer")
                .bearerFormat("JWT")
                .description("""
                        Access token issued by POST /api/v1/auth/login.

                        Every endpoint outside /auth requires it. The token also carries the
                        caller's role and clearance, which together decide what each endpoint
                        returns — two operators calling the same URL legitimately see
                        different results.""");

        return new OpenAPI()
                .info(new Info()
                        .title("Sentinel API")
                        .version("3.0.0")
                        .description("""
                                Sentinel — the single API surface behind the web console and both
                                mobile clients.

                                **Authorization** is enforced in two layers: a role must hold the
                                permission a route requires, and the caller's clearance must equal
                                or exceed the classification of each record returned. A 403 from
                                this API means "not permitted", never "no records".""")
                        .contact(new Contact().name("Sentinel Platform Team"))
                        .license(new License().name("Government of Rwanda — Restricted")))
                .servers(List.of(
                        new Server().url("/").description("This server"),
                        new Server().url("http://localhost:8080").description("Local development")))
                .components(new Components().addSecuritySchemes("bearerAuth", bearer))
                .addSecurityItem(new SecurityRequirement().addList("bearerAuth"));
    }
}
