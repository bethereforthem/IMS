package rw.gov.ims.security;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.jsonwebtoken.JwtException;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import rw.gov.ims.common.ErrorResponse;

import java.io.IOException;

/**
 * Authenticates each request from its bearer token, then applies the runtime
 * access checks that a signature alone cannot express.
 *
 * <p>Step 6 — {@link AccessEnforcementService} — is the reason this runs as a filter
 * rather than as plain token validation. Without it, "terminate session", the
 * revocation a password reset performs, Emergency Lockdown and every System Controls
 * switch would change a database column and nothing else: the holder of a valid token
 * would keep working for the full 8-hour lifetime.
 */
@Component
public class JwtAuthenticationFilter extends OncePerRequestFilter {

    private static final Logger log = LoggerFactory.getLogger(JwtAuthenticationFilter.class);

    private final JwtService jwtService;
    private final AccessEnforcementService accessEnforcement;
    private final ObjectMapper objectMapper;

    public JwtAuthenticationFilter(JwtService jwtService,
                                   AccessEnforcementService accessEnforcement,
                                   ObjectMapper objectMapper) {
        this.jwtService = jwtService;
        this.accessEnforcement = accessEnforcement;
        this.objectMapper = objectMapper;
    }

    /**
     * The credential-bearing endpoints authenticate from the request body, not from a
     * bearer token, so they must bypass this filter. {@code /auth/logout} deliberately
     * does not — it needs to know which session to revoke, and a logout that cannot
     * identify its session would silently leave it live.
     *
     * <p><strong>This list and the {@code permitAll} matchers in {@code SecurityConfig}
     * must be changed together.</strong> They are two independent registries of the same
     * fact, and updating only one produces a 401 on an endpoint that reads as public
     * everywhere you would look for the answer — which is exactly how
     * {@code password-reset-request} first behaved.
     */
    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getServletPath();
        // The API description paths are deliberately absent: they enumerate every endpoint
        // and its required permission, so they authenticate like any other read.
        return path.equals("/api/v1/auth/login")
                || path.equals("/api/v1/auth/refresh")
                || path.equals("/api/v1/auth/verify-otp")
                // The caller is locked out by definition, so there is no token to present.
                || path.equals("/api/v1/auth/password-reset-request")
                // Public document verification (the QR code on exported PDFs).
                || path.startsWith("/api/v1/public/verify/")
                // A stored file behind a signed link: the HMAC is the authorisation
                // (MediaController.file, LocalMediaStore.verify).
                || path.equals("/api/v1/media/file")
                || path.startsWith("/actuator/health")
                || path.equals("/actuator/info");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request,
                                    HttpServletResponse response,
                                    FilterChain chain) throws ServletException, IOException {

        String header = request.getHeader("Authorization");
        String token = (header != null && header.startsWith("Bearer "))
                ? header.substring(7).trim()
                : null;

        if (token == null || token.isEmpty()) {
            deny(response, "Authentication required", 401);
            return;
        }

        AuthPayload user;
        try {
            user = jwtService.parseAccessToken(token);
        } catch (JwtException | IllegalArgumentException e) {
            // "Invalid token type" is a distinct failure from a bad signature, but both
            // are answered identically so the response is never an oracle for which.
            deny(response, "Invalid or expired token", 401);
            return;
        }

        // Session revocation + administrative lockdowns.
        AccessEnforcementService.AccessDenial denial =
                accessEnforcement.checkAccess(user, request.getRequestURI());
        if (denial != null) {
            deny(response, denial.message(), denial.status());
            return;
        }

        ImsAuthenticationToken authentication = new ImsAuthenticationToken(user);
        SecurityContextHolder.getContext().setAuthentication(authentication);
        try {
            chain.doFilter(request, response);
        } finally {
            SecurityContextHolder.clearContext();
        }
    }

    private void deny(HttpServletResponse response, String message, int status) throws IOException {
        SecurityContextHolder.clearContext();
        response.setStatus(status);
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        response.setCharacterEncoding("UTF-8");
        objectMapper.writeValue(response.getWriter(), ErrorResponse.of(message));
    }
}
