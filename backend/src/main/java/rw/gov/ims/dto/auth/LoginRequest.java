package rw.gov.ims.dto.auth;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import com.fasterxml.jackson.annotation.JsonProperty;

@Schema(description = "Badge and password credentials.")
public record LoginRequest(

        @JsonProperty("badge_number")
        @NotBlank(message = "is required")
        @Size(max = 50)
        @Schema(example = "RIB-INV-001")
        String badgeNumber,

        @NotBlank(message = "is required")
        @Size(max = 200)
        @Schema(format = "password")
        String password) {
}
