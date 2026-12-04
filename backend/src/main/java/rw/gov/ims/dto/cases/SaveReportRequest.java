package rw.gov.ims.dto.cases;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.constraints.NotNull;

/**
 * Save a draft or file a submission.
 *
 * <p>{@code report_data} is free-form JSON by design — victims, suspects, witnesses,
 * crime scene, exhibits, investigators and the charge summary all live inside it, and
 * the shape is owned by the report form rather than by the database.
 */
public record SaveReportRequest(
        @NotNull(message = "report_data is required")
        @JsonProperty("report_data")
        JsonNode reportData,

        String status) {

    public boolean isSubmission() {
        return "SUBMITTED".equals(status);
    }
}
