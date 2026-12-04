package rw.gov.ims.dto.auth;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.NotBlank;

/**
 * An operator changing their own password.
 *
 * <p>The current password is required and is not a formality: without it, anyone who
 * finds an unlocked workstation — or a stolen access token — could lock the real owner
 * out of their own account permanently. It is the one thing an attacker holding a live
 * session still does not have.
 *
 * <p>Length is checked in the service rather than with {@code @Size} so the minimum is
 * stated once, next to the rule that the new password may not be the standard temporary
 * one.
 */
public record ChangePasswordRequest(

        @JsonProperty("current_password")
        @NotBlank(message = "is required")
        String currentPassword,

        @JsonProperty("new_password")
        @NotBlank(message = "is required")
        String newPassword) {
}
