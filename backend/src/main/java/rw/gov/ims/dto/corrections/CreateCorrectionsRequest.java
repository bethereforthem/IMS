package rw.gov.ims.dto.corrections;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.Map;
import java.util.UUID;

/**
 * An intake.
 *
 * <p>The personal-information fields the intake form collects (parents, addresses,
 * contact details, court conclusion, visitor log) are accepted and then dropped: the
 * columns belong to {@code corrections_personal_info_migration.sql}, which is not
 * applied to the live database. The response says so explicitly through
 * {@code unsupported_fields} rather than reporting a clean save, because an operator
 * who fills in the whole form and is told it saved has no way to discover that two
 * thirds of what they typed was discarded.
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record CreateCorrectionsRequest(
        @JsonProperty("suspect_id") UUID suspectId,
        @JsonProperty("facility_name") String facilityName,
        @JsonProperty("cell_block") String cellBlock,
        @JsonProperty("custody_status") String custodyStatus,
        @JsonProperty("intake_date") OffsetDateTime intakeDate,
        @JsonProperty("sentence_years") Integer sentenceYears,
        @JsonProperty("court_name") String courtName,
        @JsonProperty("offense_description") String offenseDescription,
        @JsonProperty("next_review") LocalDate nextReview,
        @JsonProperty("threat_level") Integer threatLevel,
        String notes,

        /** Structured address chains, validated then discarded — there are no columns. */
        Map<String, Object> residence,
        Map<String, Object> domicile,

        // ---- Fields awaiting corrections_personal_info_migration.sql ----
        @JsonProperty("father_name") String fatherName,
        @JsonProperty("mother_name") String motherName,
        String sex,
        @JsonProperty("place_of_birth") String placeOfBirth,
        @JsonProperty("residential_address") String residentialAddress,
        @JsonProperty("domicile_address") String domicileAddress,
        @JsonProperty("phone_number") String phoneNumber,
        String email,
        @JsonProperty("national_id") String nationalId,
        @JsonProperty("marital_status") String maritalStatus,
        String profession,
        @JsonProperty("properties_owned") String propertiesOwned,
        @JsonProperty("health_status") String healthStatus,
        @JsonProperty("education_level") String educationLevel,
        @JsonProperty("children_count") Integer childrenCount,
        @JsonProperty("alternative_contact") String alternativeContact,
        @JsonProperty("party_status") String partyStatus,
        @JsonProperty("passport_photo_url") String passportPhotoUrl,
        @JsonProperty("presiding_judge") String presidingJudge,
        @JsonProperty("verdict_date") LocalDate verdictDate,
        @JsonProperty("sentence_type") String sentenceType,
        @JsonProperty("court_conclusion") String courtConclusion) {
}
