package rw.gov.ims.dto.corrections;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import rw.gov.ims.domain.CorrectionsRecord;
import rw.gov.ims.domain.Suspect;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * A custody record as the RCS screens read it.
 *
 * <p>{@code facility} and {@code status} duplicate {@code facility_name} and
 * {@code custody_status}. The clients bind the short names and the columns carry the
 * long ones; both are emitted because dropping either blanks a column in the register.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record CorrectionsResponse(
        UUID id,
        @JsonProperty("suspect_id") UUID suspectId,
        @JsonProperty("case_id") UUID caseId,
        @JsonProperty("facility_name") String facilityName,
        String facility,
        @JsonProperty("cell_block") String cellBlock,
        @JsonProperty("custody_status") String custodyStatus,
        String status,
        @JsonProperty("intake_date") OffsetDateTime intakeDate,
        @JsonProperty("sentence_start") LocalDate sentenceStart,
        @JsonProperty("sentence_end") LocalDate sentenceEnd,
        @JsonProperty("sentence_years") Integer sentenceYears,
        @JsonProperty("offense_description") String offenseDescription,
        @JsonProperty("court_name") String courtName,
        @JsonProperty("next_review") LocalDate nextReview,
        @JsonProperty("release_date") LocalDate releaseDate,
        @JsonProperty("actual_release_at") OffsetDateTime actualReleaseAt,
        @JsonProperty("threat_level") Integer threatLevel,
        String notes,
        @JsonProperty("created_at") OffsetDateTime createdAt,
        @JsonProperty("updated_at") OffsetDateTime updatedAt,
        // Flattened from the joined registry row.
        @JsonProperty("full_name") String fullName,
        @JsonProperty("ims_reference") String imsReference,
        @JsonProperty("suspect_status") String suspectStatus,
        // Present only on the detail response.
        @JsonProperty("suspects") SubjectSummary suspects) {

    public static CorrectionsResponse from(CorrectionsRecord r) {
        return build(r, null, null, null, null);
    }

    /** Listing form: the subject's identity flattened onto the record. */
    public static CorrectionsResponse withSubject(CorrectionsRecord r, Suspect s) {
        return build(r,
                s == null ? null : s.getFullName(),
                s == null ? null : s.getImsReference(),
                s == null ? null : s.getStatus(),
                null);
    }

    /** Detail form: adds the nested object the detail screen reads. */
    public static CorrectionsResponse withNestedSubject(CorrectionsRecord r, Suspect s) {
        return build(r,
                s == null ? null : s.getFullName(),
                s == null ? null : s.getImsReference(),
                s == null ? null : s.getStatus(),
                s == null ? null : new SubjectSummary(s.getId(), s.getFullName(), s.getImsReference(),
                        s.getStatus(), s.getThreatLevel(), s.getNationality(), s.getDateOfBirth()));
    }

    private static CorrectionsResponse build(CorrectionsRecord r, String fullName,
                                             String imsReference, String suspectStatus,
                                             SubjectSummary nested) {
        return new CorrectionsResponse(
                r.getId(), r.getSuspectId(), r.getCaseId(),
                r.getFacilityName(), r.getFacilityName(),
                r.getCellBlock(),
                r.getCustodyStatus(), r.getCustodyStatus(),
                r.getIntakeDate(), r.getSentenceStart(), r.getSentenceEnd(), r.getSentenceYears(),
                r.getOffenseDescription(), r.getCourtName(), r.getNextReview(),
                r.getReleaseDate(), r.getActualReleaseAt(), r.getThreatLevel(), r.getNotes(),
                r.getCreatedAt(), r.getUpdatedAt(),
                fullName, imsReference, suspectStatus, nested);
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record SubjectSummary(UUID id,
                                 @JsonProperty("full_name") String fullName,
                                 @JsonProperty("ims_reference") String imsReference,
                                 String status,
                                 @JsonProperty("threat_level") Integer threatLevel,
                                 String nationality,
                                 @JsonProperty("date_of_birth") LocalDate dateOfBirth) {
    }
}
