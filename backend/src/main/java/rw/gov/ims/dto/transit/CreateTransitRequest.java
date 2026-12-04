package rw.gov.ims.dto.transit;

import com.fasterxml.jackson.annotation.JsonProperty;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.Map;

/**
 * Record a person's journey.
 *
 * <p>The mandate says RNP uses "the normal form used by RIB investigators", so the
 * person section is the shared intake vocabulary — {@code full_name},
 * {@code national_id_or_passport}, {@code person_profile} — not a reduced one.
 *
 * <p>Origin and destination are structured administrative chains, never free text: a
 * village name alone is ambiguous (nine cells in Rwanda are called Karambi), so a
 * bare name cannot identify a place.
 */
@Schema(description = "Record a person in transit.")
public record CreateTransitRequest(

        @NotBlank(message = "is required")
        @JsonProperty("full_name")
        String fullName,

        @JsonProperty("national_id_or_passport")
        String nationalIdOrPassport,

        @JsonProperty("date_of_birth")
        LocalDate dateOfBirth,

        String sex,

        String nationality,

        @Schema(description = "Structured province/district/sector chain.")
        Map<String, Object> origin,

        Map<String, Object> destination,

        @JsonProperty("origin_description")
        String originDescription,

        @JsonProperty("destination_description")
        String destinationDescription,

        @JsonProperty("origin_lat") Double originLat,
        @JsonProperty("origin_lng") Double originLng,
        @JsonProperty("destination_lat") Double destinationLat,
        @JsonProperty("destination_lng") Double destinationLng,

        /** ROAD | RAIL | AIR | WATER | FOOT. */
        @JsonProperty("mode_of_travel")
        @Size(max = 50)
        String modeOfTravel,

        @JsonProperty("carrier_name")
        @Size(max = 255)
        String carrierName,

        @JsonProperty("vehicle_plate")
        @Size(max = 30)
        String vehiclePlate,

        @JsonProperty("departure_at")
        OffsetDateTime departureAt,

        @JsonProperty("expected_arrival_at")
        OffsetDateTime expectedArrivalAt,

        String purpose,

        /** 1-5, the same scale as {@code suspects.threat_level} so the two compare. */
        @JsonProperty("risk_assessment")
        @Min(value = 1, message = "must be between 1 and 5")
        @Max(value = 5, message = "must be between 1 and 5")
        Integer riskAssessment,

        @JsonProperty("risk_notes")
        String riskNotes,

        @JsonProperty("clearance_level")
        String clearanceLevel,

        @JsonProperty("person_profile")
        Map<String, Object> personProfile) {
}
