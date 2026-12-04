package rw.gov.ims.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.UuidGenerator;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * An investigation case.
 *
 * <p>{@code case_reference} is <em>not</em> trigger-generated — unlike
 * {@code suspects.ims_reference}. It is composed in application code as
 * {@code RWA-<institution>-<year>-<5-digit sequence>} and carries a UNIQUE
 * constraint, so concurrent creates can collide; {@code CaseService} handles that.
 *
 * <p>{@code status} is the Postgres enum {@code case_status}, whose only members are
 * OPEN, UNDER_INVESTIGATION, PROSECUTION, CLOSED and COLD. There is no ARCHIVED —
 * see {@code CaseService.archive}.
 */
@Entity
@Table(name = "cases")
@Getter
@Setter
public class Case {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "case_reference", nullable = false, updatable = false)
    private String caseReference;

    @Column(name = "title", nullable = false)
    private String title;

    @Column(name = "category", nullable = false)
    private String category = "OTHER";

    @Column(name = "status", nullable = false)
    private String status = "OPEN";

    @Column(name = "clearance_level", nullable = false)
    private String clearanceLevel = "CONFIDENTIAL";

    @Column(name = "lead_institution", nullable = false)
    private String leadInstitution;

    @Column(name = "lead_officer_id")
    private UUID leadOfficerId;

    @Column(name = "summary")
    private String summary;

    @Column(name = "incident_date")
    private OffsetDateTime incidentDate;

    @Column(name = "location_name")
    private String locationName;

    @Column(name = "created_by")
    private UUID createdBy;

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();

    @Column(name = "updated_at", nullable = false)
    private OffsetDateTime updatedAt = OffsetDateTime.now();
}
