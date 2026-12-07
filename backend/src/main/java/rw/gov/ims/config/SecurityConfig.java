package rw.gov.ims.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter;
import org.springframework.security.web.header.writers.XXssProtectionHeaderWriter;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import rw.gov.ims.common.ErrorResponse;
import rw.gov.ims.security.JwtAuthenticationFilter;

import java.util.List;

/**
 * HTTP security policy.
 *
 * <p><strong>On CSRF:</strong> Spring's synchroniser-token CSRF filter is disabled
 * deliberately, not for convenience. CSRF is an attack on <em>ambient</em> credentials —
 * cookies the browser attaches automatically. This API authenticates only from an
 * explicit {@code Authorization: Bearer} header that an attacker's page cannot cause
 * the browser to send, and it holds no server-side session (
 * {@link SessionCreationPolicy#STATELESS}). Adding a CSRF token here would protect
 * nothing while breaking both mobile clients. The corresponding real protections —
 * a closed CORS policy and strict response headers — are configured below.
 */
@Configuration
@EnableMethodSecurity
public class SecurityConfig {

    private final ImsProperties properties;

    public SecurityConfig(ImsProperties properties) {
        this.properties = properties;
    }

    /**
     * BCrypt at the same cost factor the existing hashes were generated with, so
     * credentials created before the migration keep verifying.
     */
    @Bean
    public PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder(properties.getSecurity().getBcryptRounds());
    }

    @Bean
    public SecurityFilterChain filterChain(HttpSecurity http,
                                           JwtAuthenticationFilter jwtFilter,
                                           ObjectMapper objectMapper) throws Exception {
        http
                .csrf(csrf -> csrf.disable())
                .cors(Customizer.withDefaults())
                .sessionManagement(sm -> sm.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .formLogin(login -> login.disable())
                .httpBasic(basic -> basic.disable())
                .logout(logout -> logout.disable())

                .headers(headers -> headers
                        // The API returns JSON only; framing it has no legitimate use.
                        .frameOptions(frame -> frame.deny())
                        .contentTypeOptions(Customizer.withDefaults())
                        .xssProtection(xss -> xss.headerValue(
                                XXssProtectionHeaderWriter.HeaderValue.ENABLED_MODE_BLOCK))
                        .referrerPolicy(ref -> ref.policy(
                                ReferrerPolicyHeaderWriter.ReferrerPolicy.NO_REFERRER))
                        .httpStrictTransportSecurity(hsts -> hsts
                                .includeSubDomains(true)
                                .maxAgeInSeconds(31_536_000))
                        // A JSON API should never be treated as a document source. This
                        // neutralises reflected-XSS attempts against error strings that
                        // echo caller input.
                        .contentSecurityPolicy(csp -> csp.policyDirectives(
                                "default-src 'none'; frame-ancestors 'none'; sandbox")))

                .authorizeHttpRequests(auth -> auth
                        // Credential-bearing endpoints only. /auth/logout stays authenticated:
                        // it must know which session to revoke.
                        .requestMatchers(
                                "/api/v1/auth/login",
                                "/api/v1/auth/refresh",
                                "/api/v1/auth/verify-otp",
                                // Open by necessity: the caller is locked out, so requiring
                                // a token would make it unreachable by exactly the person it
                                // is for. Safe to open because it grants nothing — it writes
                                // a row for an administrator to read and answers every caller
                                // with the same sentence. See PasswordResetRequestService.
                                "/api/v1/auth/password-reset-request").permitAll()
                        .requestMatchers("/actuator/health", "/actuator/health/**", "/actuator/info").permitAll()
                        // What the QR code on an exported PDF opens. The scanner has no
                        // account; the answer identifies the document, never its content.
                        .requestMatchers(org.springframework.http.HttpMethod.GET, "/api/v1/public/verify/*").permitAll()
                        // A stored file behind a signed, five-minute link (LocalMediaStore). The
                        // signature is the authorisation, so an <img> tag can load it; the
                        // controller rejects any link that is unsigned, altered or expired.
                        .requestMatchers(org.springframework.http.HttpMethod.GET, "/api/v1/media/file").permitAll()
                        // The API description is NOT public. It enumerates every endpoint and
                        // the permission each one requires — a map of the attack surface and of
                        // which role reaches which classified material. The web app's own
                        // reference page renders a snapshot committed at build time and needs
                        // none of these paths, so gating them costs only browser Swagger UI,
                        // which cannot present a bearer token anyway.
                        .requestMatchers("/actuator/**").hasAuthority("admin:read")
                        .anyRequest().authenticated())

                .exceptionHandling(ex -> ex
                        .authenticationEntryPoint((req, res, e) ->
                                write(res, objectMapper, 401, "Authentication required"))
                        .accessDeniedHandler((req, res, e) ->
                                write(res, objectMapper, 403, "Insufficient permissions")))

                .addFilterBefore(jwtFilter, UsernamePasswordAuthenticationFilter.class);

        return http.build();
    }

    private static void write(jakarta.servlet.http.HttpServletResponse res,
                              ObjectMapper mapper,
                              int status,
                              String message) throws java.io.IOException {
        res.setStatus(status);
        res.setHeader(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_JSON_VALUE);
        res.setCharacterEncoding("UTF-8");
        mapper.writeValue(res.getWriter(), ErrorResponse.of(message));
    }

    /**
     * The web app reaches this service through a same-origin Next.js rewrite, so it
     * needs no entry here. The mobile clients call it cross-origin and do — configured
     * as an explicit allow-list, never a wildcard, because these responses carry
     * classified material.
     */
    @Bean
    public CorsConfigurationSource corsConfigurationSource() {
        CorsConfiguration config = new CorsConfiguration();
        config.setAllowedOrigins(properties.getCors().getAllowedOrigins());
        config.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
        config.setAllowedHeaders(List.of(
                "Authorization", "Content-Type", "Accept",
                "X-GPS-Lat", "X-GPS-Lng", "X-Requested-With"));
        config.setExposedHeaders(List.of("X-Total-Count"));
        // No credentials: this API never authenticates from cookies, and allowing them
        // would force the origin echo that makes an allow-list meaningless.
        config.setAllowCredentials(false);
        config.setMaxAge(3600L);

        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/api/**", config);
        return source;
    }
}
