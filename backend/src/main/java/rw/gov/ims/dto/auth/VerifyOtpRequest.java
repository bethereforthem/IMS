package rw.gov.ims.dto.auth;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.NotBlank;

public record VerifyOtpRequest(

        @JsonProperty("session_token")
        @NotBlank(message = "is required")
        String sessionToken,

        @NotBlank(message = "is required")
        String otp) {
}
