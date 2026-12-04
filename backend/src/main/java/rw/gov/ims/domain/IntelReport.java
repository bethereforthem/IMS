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
 * A generated intelligence report (spec §15).
 *
 * <p>A report is a <strong>snapshot</strong>. The graph, map points, timeline and
 * correlations are frozen into {@code payload} at generation time, so the report still
 * says what the investigator saw and signed even after the underlying records change.
 * It references source rows and never writes to them (spec §21).
 *
 * <p>{@code report_number} is assigned by a database trigger
 * ({@code IMS-INT-{YEAR}-{NNNNN}}), so it is read-only here — supplying a value from
 * Java would be silently overwritten and the two would disagree.
 */
@Entity
@Table(name = "intel_reports")
@Getter
@Setter
public class IntelReport {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "report_number", insertable = false, updatable = false)
    private String reportNumber;

    @Column(name = "subject_node_id", nullable = false)
    private String subjectNodeId;

    @Column(name = "subject_type", nullable = false)
    private String subjectType;

    @Column(name = "subject_label", nullable = false)
    private String subjectLabel;

    @Column(name = "investigator_id")
    private UUID investigatorId;

    @Column(name = "investigator_name")
    private String investigatorName;

    @Column(name = "investigator_badge")
    private String investigatorBadge;

    @Column(name = "investigator_rank")
    private String investigatorRank;

    @Column(name = "investigator_phone")
    private String investigatorPhone;

    @Column(name = "institution")
    private String institution;

    @Column(name = "classification", nullable = false)
    private String classification = "CONFIDENTIAL";

    @Column(name = "case_reference")
    private String caseReference;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "payload", nullable = false)
    private JsonNode payload;

    @Column(name = "assessment")
    private String assessment;

    @Column(name = "conclusion")
    private String conclusion;

    @Column(name = "recommendations")
    private String recommendations;

    /** DRAFT | FINAL — a CHECK constraint, not an enum. */
    @Column(name = "status", nullable = false)
    private String status = "DRAFT";

    @Column(name = "finalised_at")
    private OffsetDateTime finalisedAt;

    @Column(name = "created_at", nullable = false, updatable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();

    @Column(name = "updated_at", nullable = false)
    private OffsetDateTime updatedAt = OffsetDateTime.now();
}
