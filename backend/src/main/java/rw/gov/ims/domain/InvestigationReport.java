package rw.gov.ims.domain;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.annotations.UuidGenerator;
import org.hibernate.type.SqlTypes;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * The investigation report attached to a case — at most one per case
 * ({@code UNIQUE (case_id)}).
 *
 * <p>{@code report_data} is the most sensitive payload in the system: victims,
 * suspects and witnesses with their home address chains, exhibits and the charge
 * summary. It has no columns of its own — the whole structure lives in JSONB, which
 * is also why the intelligence layer mines this blob for phones and addresses.
 *
 * <p>{@code status} is a CHECK constraint, not an enum: DRAFT, SUBMITTED, APPROVED,
 * REJECTED.
 */
@Entity
@Table(name = "investigation_reports")
@Getter
@Setter
public class InvestigationReport {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "case_id", nullable = false, updatable = false)
    private UUID caseId;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "report_data", nullable = false)
    private JsonNode reportData;

    @Column(name = "status", nullable = false)
    private String status = "DRAFT";

    @Column(name = "submitted_by")
    private UUID submittedBy;

    @Column(name = "submitted_at")
    private OffsetDateTime submittedAt;

    @Column(name = "created_by")
    private UUID createdBy;

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();

    @Column(name = "updated_at", nullable = false)
    private OffsetDateTime updatedAt = OffsetDateTime.now();
}
