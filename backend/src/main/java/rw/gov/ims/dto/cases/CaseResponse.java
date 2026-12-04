package rw.gov.ims.dto.cases;

import com.fasterxml.jackson.annotation.JsonInclude;
import rw.gov.ims.domain.Case;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/**
 * A case as the clients read it.
 *
 * <p>{@code classification} duplicates {@code clearance_level}. The web client reads
 * the former and the database column is the latter; the previous implementation added
 * the alias on every case response, and dropping it here would blank the
 * classification banner on every case screen.
 *
 * <p>{@code suspects} is populated only on the detail response — the roster is a join,
 * and fetching it for every row of a listing would be a query per case.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record CaseResponse(
        UUID id,
        String caseReference,
        String title,
        String category,
        String status,
        String clearanceLevel,
        String classification,
        String leadInstitution,
        UUID leadOfficerId,
        String summary,
        OffsetDateTime incidentDate,
        String locationName,
        UUID createdBy,
        OffsetDateTime createdAt,
        OffsetDateTime updatedAt,
        List<RosterMember> suspects) {

    public static CaseResponse from(Case c) {
        return from(c, null);
    }

    public static CaseResponse from(Case c, List<RosterMember> suspects) {
        return new CaseResponse(
                c.getId(),
                c.getCaseReference(),
                c.getTitle(),
                c.getCategory(),
                c.getStatus(),
                c.getClearanceLevel(),
                c.getClearanceLevel(),
                c.getLeadInstitution(),
                c.getLeadOfficerId(),
                c.getSummary(),
                c.getIncidentDate(),
                c.getLocationName(),
                c.getCreatedBy(),
                c.getCreatedAt(),
                c.getUpdatedAt(),
                suspects);
    }

    /**
     * One person on the case roster, flattened.
     *
     * <p>The previous implementation returned {@code case_suspects[]} each wrapping a
     * nested {@code suspects} object and spread the two together before responding.
     * The clients read the flattened shape, so it is produced here rather than nested.
     */
    public record RosterMember(UUID id,
                               String fullName,
                               String imsReference,
                               String status,
                               Integer threatLevel,
                               String role,
                               OffsetDateTime addedAt) {
    }
}
