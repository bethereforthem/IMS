package rw.gov.ims.dto.suspect;

import com.fasterxml.jackson.annotation.JsonProperty;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import java.time.LocalDate;
import java.util.Map;

/**
 * A new registry entry.
 *
 * <p>{@code ims_reference} and {@code full_name} are not accepted — both are
 * trigger-generated, and letting a caller supply either would let it collide with an
 * existing reference.
 *
 * <p>The three address chains are validated against the official location dataset
 * before anything is persisted, then folded into {@code notes} for storage. They are
 * sent as structured chains rather than free text because a village name alone does
 * not identify a place.
 */
@Schema(description = "Create a person of interest.")
public record CreateSuspectRequest(

        @JsonProperty("first_name")
        @NotBlank(message = "is required")
        @Size(max = 255)
        String firstName,

        @JsonProperty("last_name")
        @NotBlank(message = "is required")
        @Size(max = 255)
        String lastName,

        @JsonProperty("owning_institution")
        @NotBlank(message = "is required")
        String owningInstitution,

        String status,

        @JsonProperty("clearance_level")
        String clearanceLevel,

        @JsonProperty("date_of_birth")
        LocalDate dateOfBirth,

        @Size(max = 3, message = "must be an ISO alpha-3 code such as RWA")
        String nationality,

        String gender,

        @JsonProperty("threat_level")
        @Min(value = 1, message = "must be between 1 and 5")
        @Max(value = 5, message = "must be between 1 and 5")
        Integer threatLevel,

        String notes,

        @JsonProperty("known_associates")
        String[] knownAssociates,

        @JsonProperty("distinguishing_marks")
        String distinguishingMarks,

        @JsonProperty("physical_description")
        String physicalDescription,

        @JsonProperty("passport_number")
        String passportNumber,

        /**
         * National ID or passport as typed by the officer.
         *
         * <p>Hashed server-side and discarded — the digits are never stored, never
         * logged and never returned. Without this field the registry could not tell that
         * an investigator was adding somebody a village leader had already reported, so
         * the same person accumulated one row per institution.
         */
        @JsonProperty("national_id_or_passport")
        String nationalIdOrPassport,

        /**
         * The 20-field civil profile from the shared intake form, persisted to
         * {@code person_profiles}. Optional: callers that only need a registry entry may
         * omit it entirely.
         */
        @JsonProperty("person_profile")
        Map<String, Object> personProfile,

        @Schema(description = "Structured province/district/sector/cell/village chain.")
        Map<String, Object> birthplace,

        Map<String, Object> residence,

        Map<String, Object> domicile,

        /**
         * Marks this as a foreign-origin record filed through the INTERPOL channel.
         *
         * <p>When set, the address chains are NOT validated against the Rwandan
         * location dataset — a subject resident in Kampala or Brussels has no Rwandan
         * district, and the validator would reject the record outright. The chains are
         * instead read as {@code country / state / city}. It also stops the intake
         * pretending to a precision it does not have: a foreign address is free text
         * from a passport or a notice, not an administrative chain this system can
         * verify against anything.
         */
        @JsonProperty("international")
        Boolean international,

        /** Country of the address chains and of the travel document, ISO alpha-3. */
        @JsonProperty("country_of_residence")
        String countryOfResidence,

        @JsonProperty("interpol_file_no")
        @Size(max = 50)
        String interpolFileNo,

        /** Red, Blue, Yellow, Black, Green, Orange, Purple or a free-text note. */
        @JsonProperty("interpol_notice")
        String interpolNotice) {
}
