package rw.gov.ims.dto.auth;

import com.fasterxml.jackson.annotation.JsonProperty;
import io.swagger.v3.oas.annotations.media.Schema;

import java.util.UUID;

/**
 * The sign-in result.
 *
 * <p>Snake-case keys are a compatibility constraint, not a style choice: the web
 * client stores {@code access_token}/{@code refresh_token} directly into cookies and
 * the Flutter client reads the same names out of secure storage.
 */
@Schema(description = "Issued token pair and the identity behind it.")
public record TokenResponse(

        @JsonProperty("access_token")
        String accessToken,

        @JsonProperty("refresh_token")
        String refreshToken,

        @JsonProperty("token_type")
        String tokenType,

        @JsonProperty("expires_in")
        long expiresIn,

        AuthenticatedUser user) {

    public static TokenResponse bearer(String access, String refresh, long ttlSeconds,
                                       AuthenticatedUser user) {
        return new TokenResponse(access, refresh, "bearer", ttlSeconds, user);
    }

    @Schema(description = "Identity summary echoed back to the client after sign-in.")
    public record AuthenticatedUser(
            UUID id,

            @JsonProperty("badge_number")
            String badgeNumber,

            @JsonProperty("full_name")
            String fullName,

            String institution,

            String role,

            @JsonProperty("clearance_level")
            String clearanceLevel,

            @JsonProperty("has_accepted_policies")
            boolean hasAcceptedPolicies,

            @Schema(description = "True while the account still stands on a password an "
                    + "administrator issued. That password authenticated this one session "
                    + "and will not authenticate another, so the client must take the "
                    + "holder to the change-password screen before anything else.")
            @JsonProperty("must_change_password")
            boolean mustChangePassword,

            @JsonProperty("session_id")
            UUID sessionId,

            @Schema(description = "Access token expiry as a Unix timestamp in seconds.")
            long exp) {
    }
}
