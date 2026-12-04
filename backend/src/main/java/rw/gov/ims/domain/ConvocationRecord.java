package rw.gov.ims.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.UuidGenerator;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * A RIB summons and what became of it (mandate 2c).
 *
 * <p>A person summoned who does not appear stays a live intelligence subject —
 * findable at any checkpoint, by any institution — until they report. If they
 * report and are found not guilty they leave the register entirely; if they are
 * implicated, the matter becomes a case.
 *
 * <p><strong>Overdue is derived, never materialised.</strong> A row is
 * non-compliant when {@code status = 'ISSUED'} and {@code report_by} has passed.
 * There is deliberately no scheduler flipping the column, because a cron that
 * stops running would silently clear every outstanding summons in the country.
 *
 * <p><strong>Erasure.</strong> {@code CLEARED_INNOCENT} is the status a row
 * passes through immediately before it is DELETED. Nothing on this entity is
 * designed to survive that deletion; the audit trail is a non-identifying stub
 * written to {@code audit_log} by the service layer — no name, no NID, no NID
 * hash.
 *
 * <p>{@code status} is the {@code convocation_status} enum: ISSUED, COMPLIED,
 * NON_COMPLIANT, CLEARED_INNOCENT, ESCALATED_TO_CASE.
 */
@Entity
@Table(name = "convocation_records")
@Getter
@Setter
public class ConvocationRecord {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "suspect_id", nullable = false)
    private UUID suspectId;

    /** institution_type. Always RIB per the mandate; explicit so it is reportable. */
    @Column(name = "institution", nullable = false)
    private String institution = "RIB";

    @Column(name = "issuing_office", nullable = false)
    private String issuingOffice;

    /** Operator-supplied summons reference, unique across the register. */
    @Column(name = "convocation_reference", nullable = false, unique = true)
    private String convocationReference;

    @Column(name = "issued_at", nullable = false)
    private OffsetDateTime issuedAt = OffsetDateTime.now();

    /** The date the person must present themselves by. Drives the overdue derivation. */
    @Column(name = "report_by", nullable = false)
    private LocalDate reportBy;

    /** HAND_DELIVERY | POST | LOCAL_LEADER | PHONE | OTHER. */
    @Column(name = "delivery_method")
    private String deliveryMethod;

    @Column(name = "service_proof")
    private String serviceProof;

    @Column(name = "subject_matter")
    private String subjectMatter;

    /** convocation_status enum. */
    @Column(name = "status", nullable = false)
    private String status = "ISSUED";

    @Column(name = "appeared_at")
    private OffsetDateTime appearedAt;

    /** Set when the matter escalated into a case. */
    @Column(name = "case_id")
    private UUID caseId;

    @Column(name = "cleared_at")
    private OffsetDateTime clearedAt;

    @Column(name = "cleared_by")
    private UUID clearedBy;

    @Column(name = "clearance_reason")
    private String clearanceReason;

    @Column(name = "clearance_level", nullable = false)
    private String clearanceLevel = "CONFIDENTIAL";

    @Column(name = "province")
    private String province;

    @Column(name = "district")
    private String district;

    @Column(name = "sector")
    private String sector;

    @Column(name = "recorded_by")
    private UUID recordedBy;

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();

    @Column(name = "updated_at", nullable = false)
    private OffsetDateTime updatedAt = OffsetDateTime.now();
}
