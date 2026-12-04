package rw.gov.ims.dto.auth;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.NotBlank;

public record RefreshRequest(

        @JsonProperty("refresh_token")
        @NotBlank(message = "is required")
        String refreshToken) {
}
