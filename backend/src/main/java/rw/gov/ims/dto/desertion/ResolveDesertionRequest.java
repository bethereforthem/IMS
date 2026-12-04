package rw.gov.ims.dto.desertion;

import com.fasterxml.jackson.annotation.JsonProperty;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/**
 * Close a desertion.
 *
 * <p>The reason is mandatory and is not decorative: it is the only record of why a
 * person stopped being treated as a deserter, and CLEARED in particular means the
 * declaration is being withdrawn — an assertion somebody has to own.
 */
@Schema(description = "Resolve a desertion record.")
public record ResolveDesertionRequest(

        /** RETURNED | APPREHENDED | DECEASED | CLEARED. */
        @NotBlank(message = "is required")
        String status,

        @NotBlank(message = "is required — record why this desertion is being closed")
        @Size(min = 5, message = "must explain the resolution")
        @JsonProperty("resolution_notes")
        String resolutionNotes,

        /**
         * Lift the WANTED flag the desertion put on the registry record. Default is to
         * lift it on any resolution: leaving a returned officer wanted would have them
         * detained at the next checkpoint they pass.
         */
        @JsonProperty("clear_wanted")
        Boolean clearWanted) {
}
