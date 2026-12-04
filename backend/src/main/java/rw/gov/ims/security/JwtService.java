package rw.gov.ims.security;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.stereotype.Service;
import rw.gov.ims.config.ImsProperties;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/**
 * Mints and verifies the platform's JWTs.
 *
 * <p>Wire-compatible with the tokens the Next.js routes issued through {@code jose}:
 * HS256 over the raw UTF-8 bytes of the shared secret, same claim names, same
 * {@code type} discriminator. Sessions therefore survive the cutover — an operator
 * holding an 8-hour token does not get logged out when traffic moves to this service.
 */
@Service
public class JwtService {

    public static final String TYPE_ACCESS = "access";
    public static final String TYPE_REFRESH = "refresh";
    public static final String STEP_OTP_PENDING = "otp_pending";

    private final SecretKey key;
    private final ImsProperties properties;

    public JwtService(ImsProperties properties) {
        this.properties = properties;
        byte[] secretBytes = properties.getJwt().getSecret().getBytes(StandardCharsets.UTF_8);
        if (secretBytes.length < 32) {
            throw new IllegalStateException(
                    "ims.jwt.secret must be at least 32 bytes for HS256; got " + secretBytes.length);
        }
        this.key = Keys.hmacShaKeyFor(secretBytes);
    }

    // ------------------------------------------------------------------
    // Minting
    // ------------------------------------------------------------------

    /**
     * Sign an access token for a freshly authenticated user.
     *
     * <p>Both {@code clearance} and {@code clearance_level} are written because
     * different consumers read different ones — the web client reads
     * {@code clearance_level} off the login response while the API middleware
     * historically accepted either.
     *
     * <p>{@code must_change_password} rides in the token rather than being fetched
     * separately so that it survives a page reload and a token refresh. A gate the
     * client can forget by refreshing is not a gate.
     */
    public String signAccessToken(UUID userId,
                                  String badgeNumber,
                                  String fullName,
                                  String institution,
                                  String role,
                                  String clearanceLevel,
                                  UUID sessionId,
                                  boolean hasAcceptedPolicies,
                                  boolean mustChangePassword) {
        Map<String, Object> claims = new LinkedHashMap<>();
        claims.put("sub", userId.toString());
        claims.put("user_id", userId.toString());
        claims.put("badge_number", badgeNumber);
        claims.put("full_name", fullName);
        claims.put("institution", institution);
        claims.put("role", role);
        claims.put("clearance", clearanceLevel);
        claims.put("clearance_level", clearanceLevel);
        claims.put("has_accepted_policies", hasAcceptedPolicies);
        claims.put("must_change_password", mustChangePassword);
        claims.put("session_id", sessionId.toString());
        claims.put("type", TYPE_ACCESS);
        return sign(claims, properties.getJwt().getAccessTtl());
    }

    public String signRefreshToken(UUID userId, UUID sessionId) {
        Map<String, Object> claims = new LinkedHashMap<>();
        claims.put("sub", userId.toString());
        claims.put("session_id", sessionId.toString());
        claims.put("type", TYPE_REFRESH);
        return sign(claims, properties.getJwt().getRefreshTtl());
    }

    /** Short-lived step token used between password verification and OTP entry. */
    public String signOtpStepToken(UUID userId) {
        Map<String, Object> claims = new LinkedHashMap<>();
        claims.put("user_id", userId.toString());
        claims.put("step", STEP_OTP_PENDING);
        return sign(claims, properties.getJwt().getOtpStepTtl());
    }

    private String sign(Map<String, Object> claims, Duration ttl) {
        Instant now = Instant.now();
        return Jwts.builder()
                .claims(claims)
                .issuedAt(Date.from(now))
                .expiration(Date.from(now.plus(ttl)))
                .signWith(key, Jwts.SIG.HS256)
                .compact();
    }

    // ------------------------------------------------------------------
    // Verification
    // ------------------------------------------------------------------

    /**
     * Verify signature and expiry and return the claims.
     *
     * @throws JwtException when the token is malformed, tampered with, or expired
     */
    public Claims parse(String token) {
        return Jwts.parser()
                .verifyWith(key)
                .build()
                .parseSignedClaims(token)
                .getPayload();
    }

    /**
     * Decode an access token into a principal.
     *
     * @throws JwtException when the token is invalid, expired, or is not an access token
     */
    public AuthPayload parseAccessToken(String token) {
        Claims claims = parse(token);
        if (!TYPE_ACCESS.equals(claims.get("type", String.class))) {
            throw new io.jsonwebtoken.MalformedJwtException("Invalid token type");
        }
        String clearance = claims.get("clearance", String.class);
        if (clearance == null) {
            clearance = claims.get("clearance_level", String.class);
        }
        return new AuthPayload(
                uuid(claims.get("user_id", String.class), claims.getSubject()),
                claims.get("badge_number", String.class),
                claims.get("full_name", String.class),
                claims.get("institution", String.class),
                claims.get("role", String.class),
                clearance,
                uuid(claims.get("session_id", String.class), null),
                claims.getExpiration() == null ? null : claims.getExpiration().toInstant().getEpochSecond(),
                claims.get("has_accepted_policies", Boolean.class));
    }

    private static UUID uuid(String primary, String fallback) {
        String raw = (primary != null && !primary.isBlank()) ? primary : fallback;
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return UUID.fromString(raw);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    public long accessTtlSeconds() {
        return properties.getJwt().getAccessTtl().toSeconds();
    }

    public long refreshTtlSeconds() {
        return properties.getJwt().getRefreshTtl().toSeconds();
    }
}
