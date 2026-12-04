package rw.gov.ims.dto.warrant;

import com.fasterxml.jackson.annotation.JsonProperty;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * A warrant to issue.
 *
 * <p>Nothing is annotated with bean validation: the two entry points require different
 * fields — the collection route needs {@code suspect_id} and {@code charges}, the
 * nested route takes the subject from the path but requires {@code warrant_type} — and
 * they carry different defaults. The service enforces each, so the messages stay the
 * ones the clients already display.
 *
 * <p>{@code issued_by} is never accepted from the client. It is the caller's own
 * institution, taken from the token: a warrant must be attributable to the body that
 * issued it, not to whatever the request body claimed.
 */
public record CreateWarrantRequest(
        @JsonProperty("suspect_id") UUID suspectId,
        @JsonProperty("warrant_type") String warrantType,
        String charges,
        @JsonProperty("issued_by_court") String issuedByCourt,
        @JsonProperty("case_reference") String caseReference,
        @JsonProperty("expires_at") OffsetDateTime expiresAt,
        String priority,
        String notes) {
}
