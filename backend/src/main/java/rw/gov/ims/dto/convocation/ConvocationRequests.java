package rw.gov.ims.dto.convocation;

import com.fasterxml.jackson.annotation.JsonProperty;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.time.LocalDate;
import java.util.Map;
import java.util.UUID;

/** Request bodies for the convocation lifecycle. */
public final class ConvocationRequests {

    private ConvocationRequests() {
    }

    /** Issue a summons. */
    @Schema(description = "Issue a RIB convocation.")
    public record Issue(

            @NotBlank(message = "is required")
            @JsonProperty("full_name")
            String fullName,

            @JsonProperty("national_id_or_passport")
            String nationalIdOrPassport,

            @JsonProperty("date_of_birth")
            LocalDate dateOfBirth,

            String sex,
            String nationality,

            @NotBlank(message = "is required")
            @JsonProperty("issuing_office")
            @Size(max = 255)
            String issuingOffice,

            /** Operator-supplied summons reference, unique across the register. */
            @NotBlank(message = "is required")
            @JsonProperty("convocation_reference")
            @Size(max = 50)
            String convocationReference,

            /**
             * The date the person must present themselves by. Everything downstream —
             * the outstanding queue, the checkpoint check — derives from this.
             */
            @NotNull(message = "is required")
            @JsonProperty("report_by")
            LocalDate reportBy,

            /** HAND_DELIVERY | POST | LOCAL_LEADER | PHONE | OTHER. */
            @JsonProperty("delivery_method")
            String deliveryMethod,

            @JsonProperty("service_proof")
            String serviceProof,

            @JsonProperty("subject_matter")
            String subjectMatter,

            String province,
            String district,
            String sector,

            @JsonProperty("clearance_level")
            String clearanceLevel,

            @JsonProperty("person_profile")
            Map<String, Object> personProfile) {
    }

    /**
     * Clear a person who reported and was found not guilty.
     *
     * <p>This ERASES. The convocation row is deleted, and the registry person with it
     * when this summons is the only reason they were ever recorded. What survives is a
     * non-identifying audit stub carrying the reason below — so the reason must stand
     * on its own without naming anybody.
     */
    @Schema(description = "Clear an innocent person and erase the record.")
    public record Clear(

            @NotBlank(message = "is required — record why this person is being cleared")
            @Size(min = 5, message = "must explain the clearance")
            String reason) {
    }

    /** Escalate a person who is implicated. */
    @Schema(description = "Escalate a convocation into a case.")
    public record Escalate(

            /** Link to this existing case, or omit and supply a title to open a new one. */
            @JsonProperty("case_id")
            UUID caseId,

            @JsonProperty("case_title")
            String caseTitle,

            String category,

            @JsonProperty("clearance_level")
            String clearanceLevel,

            @NotBlank(message = "is required — record the grounds for escalation")
            @Size(min = 5, message = "must explain the escalation")
            String reason) {
    }

    /** Record that the person presented themselves. */
    @Schema(description = "Record an appearance.")
    public record Appearance(

            /** Defaults to now if omitted. */
            @JsonProperty("appeared_at")
            java.time.OffsetDateTime appearedAt,

            String notes) {
    }
}
