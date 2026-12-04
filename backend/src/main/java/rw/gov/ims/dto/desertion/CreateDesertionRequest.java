package rw.gov.ims.dto.desertion;

import com.fasterxml.jackson.annotation.JsonProperty;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

/**
 * Declare an officer of this institution to have deserted.
 *
 * <p>The subject is resolved through the shared registry resolver, so a deserter who
 * is already known to the register — reported by a village leader, named in a case —
 * attaches to their existing file instead of opening a second one.
 */
@Schema(description = "Record a desertion from service.")
public record CreateDesertionRequest(

        /**
         * The person. Uses the shared intake vocabulary (`full_name`,
         * `national_id_or_passport`, …) so this form and every other institution's
         * describe a person identically.
         */
        @NotBlank(message = "is required")
        @JsonProperty("full_name")
        String fullName,

        @JsonProperty("national_id_or_passport")
        String nationalIdOrPassport,

        @JsonProperty("date_of_birth")
        LocalDate dateOfBirth,

        String sex,

        String nationality,

        /**
         * The institution the person deserted FROM. Must be the caller's own — see
         * {@code DesertionAccess.assertMayWriteFor}.
         */
        @NotBlank(message = "is required")
        String institution,

        @JsonProperty("service_number")
        @Size(max = 50)
        String serviceNumber,

        /** Named `service_rank`: `rank` is a window function and a standing ambiguity. */
        @JsonProperty("service_rank")
        @Size(max = 100)
        String serviceRank,

        @Size(max = 255)
        String unit,

        @JsonProperty("duty_station")
        @Size(max = 255)
        String dutyStation,

        String province,
        String district,
        String sector,

        @JsonProperty("last_seen_on_duty")
        LocalDate lastSeenOnDuty,

        @JsonProperty("declared_deserted_at")
        LocalDate declaredDesertedAt,

        /**
         * Whether a firearm is still outstanding. This is the field that decides
         * whether the alert raised is HIGH or CRITICAL, so it is not merely
         * descriptive.
         */
        @JsonProperty("weapon_taken")
        Boolean weaponTaken,

        @JsonProperty("weapon_description")
        String weaponDescription,

        @JsonProperty("equipment_taken")
        List<Object> equipmentTaken,

        String circumstances,

        /**
         * CONFIDENTIAL if omitted. A desertion is never UNCLASSIFIED — the fact that
         * a named officer has absconded is not public information.
         */
        @JsonProperty("clearance_level")
        String clearanceLevel,

        /**
         * Mark the subject WANTED on the registry. The institution's call: an officer
         * absent without leave is not automatically a wanted person, but one who left
         * with a weapon usually is.
         */
        @JsonProperty("mark_wanted")
        Boolean markWanted,

        /** Optional full civil profile, persisted to person_profiles. */
        @JsonProperty("person_profile")
        Map<String, Object> personProfile) {
}
