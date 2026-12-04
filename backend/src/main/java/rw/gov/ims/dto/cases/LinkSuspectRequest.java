package rw.gov.ims.dto.cases;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.NotNull;

import java.util.UUID;

/** Add or remove one person on a case roster. */
public record LinkSuspectRequest(
        @NotNull(message = "suspect_id is required")
        @JsonProperty("suspect_id")
        UUID suspectId,

        String role) {
}
