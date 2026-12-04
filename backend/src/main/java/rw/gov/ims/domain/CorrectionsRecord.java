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
 * A custody record.
 *
 * <p>These nineteen columns are the whole table as it exists in the live database,
 * verified by probing it rather than read off the SQL files. Three things the previous
 * implementation writes are <em>not</em> here and are not persisted anywhere:
 * {@code intake_verified_by}, {@code escape_reported_at} and
 * {@code escape_recaptured_at}. Its {@code splitByAvailableColumns} helper asks the
 * database which columns exist and silently drops the rest, so those writes have always
 * been discarded at runtime. Adding fields for them here would fail the insert outright,
 * which is why the escape timestamps are absent from the events feed and the escape
 * alert is the only durable record of an escape.
 *
 * <p>The personal-information columns (father_name, mother_name, visitor_log, court
 * conclusion, …) belong to {@code corrections_personal_info_migration.sql}, which is
 * still unapplied — confirmed absent on 2026-08-22.
 *
 * <p>{@code custody_status} is the {@code custody_status} enum: PRE_TRIAL, SENTENCED,
 * TRANSFERRED, RELEASED, ESCAPED, DECEASED.
 */
@Entity
@Table(name = "corrections_records")
@Getter
@Setter
public class CorrectionsRecord {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "suspect_id", nullable = false)
    private UUID suspectId;

    @Column(name = "case_id")
    private UUID caseId;

    @Column(name = "facility_name", nullable = false)
    private String facilityName;

    @Column(name = "cell_block")
    private String cellBlock;

    @Column(name = "custody_status", nullable = false)
    private String custodyStatus = "PRE_TRIAL";

    @Column(name = "intake_date", nullable = false)
    private OffsetDateTime intakeDate = OffsetDateTime.now();

    @Column(name = "sentence_start")
    private LocalDate sentenceStart;

    @Column(name = "sentence_end")
    private LocalDate sentenceEnd;

    @Column(name = "sentence_years")
    private Integer sentenceYears;

    @Column(name = "offense_description")
    private String offenseDescription;

    @Column(name = "court_name")
    private String courtName;

    /** The scheduled review date. Mapped to {@code next_review} in responses. */
    @Column(name = "next_review")
    private LocalDate nextReview;

    /** The <em>scheduled</em> release date — not evidence a release happened. */
    @Column(name = "release_date")
    private LocalDate releaseDate;

    /** Set only when a release actually occurred. This is what the stats count. */
    @Column(name = "actual_release_at")
    private OffsetDateTime actualReleaseAt;

    @Column(name = "threat_level")
    private Integer threatLevel;

    @Column(name = "notes")
    private String notes;

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();

    @Column(name = "updated_at", nullable = false)
    private OffsetDateTime updatedAt = OffsetDateTime.now();
}
