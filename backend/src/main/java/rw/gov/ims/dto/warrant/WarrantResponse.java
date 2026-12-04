package rw.gov.ims.dto.warrant;

import com.fasterxml.jackson.annotation.JsonInclude;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.domain.Warrant;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * A warrant, with the subject's identity attached.
 *
 * <p>The nested {@code suspects} object is named for the table, not the relationship —
 * it came from the previous implementation's embedded select and the warrant screens
 * read it by that key, so renaming it to the singular would blank every subject name
 * in the register.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record WarrantResponse(
        UUID id,
        UUID suspectId,
        String warrantType,
        String issuedBy,
        String issuedByCourt,
        String caseReference,
        String charges,
        OffsetDateTime issuedAt,
        OffsetDateTime expiresAt,
        boolean active,
        OffsetDateTime executedAt,
        String priority,
        String notes,
        OffsetDateTime createdAt,
        @com.fasterxml.jackson.annotation.JsonProperty("suspects") SuspectSummary suspects) {

    public static WarrantResponse from(Warrant w) {
        return from(w, null);
    }

    public static WarrantResponse from(Warrant w, SuspectSummary subject) {
        return new WarrantResponse(
                w.getId(), w.getSuspectId(), w.getWarrantType(), w.getIssuedBy(),
                w.getIssuedByCourt(), w.getCaseReference(), w.getCharges(),
                w.getIssuedAt(), w.getExpiresAt(), w.isActive(), w.getExecutedAt(),
                w.getPriority(), w.getNotes(), w.getCreatedAt(), subject);
    }

    /**
     * The subject as the warrant screens show them.
     *
     * <p>The listing carries the short form; the detail response adds nationality and
     * date of birth, matching what each screen renders. Both are drawn from the
     * registry record rather than duplicated onto the warrant.
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record SuspectSummary(UUID id,
                                 String fullName,
                                 String imsReference,
                                 String status,
                                 Integer threatLevel,
                                 String nationality,
                                 LocalDate dateOfBirth) {

        /** Listing form — no nationality or date of birth. */
        public static SuspectSummary brief(Suspect s) {
            return new SuspectSummary(null, s.getFullName(), s.getImsReference(),
                    s.getStatus(), s.getThreatLevel(), null, null);
        }

        /** Detail form. */
        public static SuspectSummary full(Suspect s) {
            return new SuspectSummary(s.getId(), s.getFullName(), s.getImsReference(),
                    s.getStatus(), s.getThreatLevel(), s.getNationality(), s.getDateOfBirth());
        }
    }
}
