package rw.gov.ims.dto.cases;

import jakarta.validation.constraints.NotBlank;

import java.time.OffsetDateTime;

/**
 * A new case. {@code case_reference} is composed server-side and must not be supplied.
 */
public record CreateCaseRequest(
        @NotBlank(message = "title and lead_institution are required")
        String title,

        String category,
        String status,
        String clearanceLevel,

        @NotBlank(message = "title and lead_institution are required")
        String leadInstitution,

        String summary,
        OffsetDateTime incidentDate,
        String locationName) {
}
