package rw.gov.ims.dto.suspect;

import com.fasterxml.jackson.annotation.JsonProperty;
import io.swagger.v3.oas.annotations.media.Schema;
import rw.gov.ims.domain.Suspect;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * A suspect as the clients consume it.
 *
 * <p>Three fields are derived rather than stored, and the existing UI binds to them:
 * {@code institution_classification} (from {@code owning_institution}),
 * {@code clearance_required} (from {@code clearance_level}) and {@code alias} (the
 * first entry of the aliases array). Dropping them would blank columns across several
 * dashboards.
 *
 * <p>{@code national_id_hash} is deliberately absent. It is a lookup key, not
 * something any client needs, and publishing it would let a holder confirm a National
 * ID offline by hashing candidates.
 */
@Schema(description = "A person of interest in the registry.")
public record SuspectResponse(
        UUID id,

        @JsonProperty("ims_reference")
        String imsReference,

        String status,

        @JsonProperty("clearance_level")
        String clearanceLevel,

        @JsonProperty("first_name")
        String firstName,

        @JsonProperty("last_name")
        String lastName,

        @JsonProperty("full_name")
        String fullName,

        String[] aliases,

        @Schema(description = "First alias, surfaced separately for list views.")
        String alias,

        @JsonProperty("date_of_birth")
        LocalDate dateOfBirth,

        String gender,

        @Schema(description = "ISO alpha-3 country code.")
        String nationality,

        @JsonProperty("passport_number")
        String passportNumber,

        /**
         * Masked National ID for display, e.g. "1193 8*** **** *467". Lossy and
         * not unique — never use it as a search key; that is what the hash is for.
         */
        @JsonProperty("national_id_masked")
        String nationalIdMasked,

        @JsonProperty("height_cm")
        Integer heightCm,

        @JsonProperty("weight_kg")
        Integer weightKg,

        @JsonProperty("eye_color")
        String eyeColor,

        @JsonProperty("distinguishing_marks")
        String distinguishingMarks,

        @JsonProperty("physical_description")
        String physicalDescription,

        @JsonProperty("mugshot_sha256")
        String mugshotSha256,

        @JsonProperty("owning_institution")
        String owningInstitution,

        @JsonProperty("institution_classification")
        @Schema(description = "Alias of owning_institution kept for client compatibility.")
        String institutionClassification,

        @JsonProperty("clearance_required")
        @Schema(description = "Alias of clearance_level kept for client compatibility.")
        String clearanceRequired,

        @JsonProperty("interpol_file_no")
        String interpolFileNo,

        @JsonProperty("interpol_notice")
        String interpolNotice,

        @JsonProperty("threat_level")
        Integer threatLevel,

        @JsonProperty("known_associates")
        String[] knownAssociates,

        String notes,

        @JsonProperty("created_by")
        UUID createdBy,

        @JsonProperty("created_at")
        OffsetDateTime createdAt,

        @JsonProperty("updated_at")
        OffsetDateTime updatedAt) {

    public static SuspectResponse from(Suspect s) {
        String[] aliases = s.getAliases();
        String firstAlias = (aliases != null && aliases.length > 0) ? aliases[0] : null;

        return new SuspectResponse(
                s.getId(),
                s.getImsReference(),
                s.getStatus(),
                s.getClearanceLevel(),
                s.getFirstName(),
                s.getLastName(),
                s.getFullName(),
                aliases,
                firstAlias,
                s.getDateOfBirth(),
                s.getGender(),
                s.getNationality(),
                s.getPassportNumber(),
                s.getNationalIdMasked(),
                s.getHeightCm(),
                s.getWeightKg(),
                s.getEyeColor(),
                s.getDistinguishingMarks(),
                s.getPhysicalDescription(),
                s.getMugshotSha256(),
                s.getOwningInstitution(),
                s.getOwningInstitution(),
                s.getClearanceLevel(),
                s.getInterpolFileNo(),
                s.getInterpolNotice(),
                s.getThreatLevel(),
                s.getKnownAssociates(),
                s.getNotes(),
                s.getCreatedBy(),
                s.getCreatedAt(),
                s.getUpdatedAt());
    }
}
