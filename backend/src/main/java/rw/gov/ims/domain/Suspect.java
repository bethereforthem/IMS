package rw.gov.ims.domain;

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

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * A person of interest — the identity spine the rest of the platform hangs off.
 *
 * <p>{@code ims_reference} and {@code full_name} are maintained by database triggers
 * from the name parts, so neither is set on insert.
 *
 * <p>{@code national_id_hash} is the only National ID store in the system: SHA-256 hex
 * over the digits-only string. Plaintext National IDs are never persisted anywhere.
 * The column carries a <em>non-unique</em> index, so duplicate hashes are possible and
 * lookups must tolerate more than one row.
 *
 * <p>{@code nationality} is CHAR(3) — ISO alpha-3, e.g. {@code RWA}. Longer values
 * fail the insert.
 */
@Entity
@Table(name = "suspects")
@Getter
@Setter
public class Suspect {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    /**
     * Trigger-generated, e.g. {@code RWA-IMS-2026-00060}.
     *
     * <p>Filled by the {@code trg_suspects_ims_ref} BEFORE INSERT trigger, so it is
     * null on the object until the row is re-read. Anything that creates a person and
     * then uses this in the same transaction must flush and refresh first — see
     * {@code PersonResolutionService.create}.
     */
    @Column(name = "ims_reference", insertable = false, updatable = false)
    private String imsReference;

    @Column(name = "status", nullable = false)
    private String status = "ACTIVE";

    @Column(name = "clearance_level", nullable = false)
    private String clearanceLevel = "CONFIDENTIAL";

    @Column(name = "first_name")
    private String firstName;

    @Column(name = "last_name")
    private String lastName;

    /**
     * Trigger-maintained from the name parts.
     *
     * <p>A Postgres {@code GENERATED ALWAYS} column over the name parts — the database
     * recomputes it on every write and Hibernate never sends it. So after changing
     * {@code first_name} or {@code last_name} the in-memory value is stale until the row
     * is refreshed, which is why the amendment path re-reads it before responding.
     */
    @Column(name = "full_name", insertable = false, updatable = false)
    private String fullName;

    @JdbcTypeCode(SqlTypes.ARRAY)
    @Column(name = "aliases")
    private String[] aliases;

    @Column(name = "date_of_birth")
    private LocalDate dateOfBirth;

    @Column(name = "gender")
    private String gender;

    /** ISO alpha-3, CHAR(3). */
    @Column(name = "nationality", length = 3)
    private String nationality;

    /** SHA-256 hex of the digits-only National ID. Never the ID itself. */
    @Column(name = "national_id_hash")
    private String nationalIdHash;

    /**
     * Display-only masked National ID, e.g. {@code "1193 8*** **** *467"}.
     *
     * <p>A hash cannot be rendered, so the file screen previously had no identity
     * document to show at all. This carries enough of the number to recognise and
     * read back, and no more: 9 of the 16 digits are hidden, and a database
     * CHECK constraint rejects any value containing 5 consecutive digits, so a
     * full NID cannot be written here even by mistake.
     *
     * <p><b>Never use this for lookup.</b> It is lossy and not unique — identity
     * matching goes through {@link #nationalIdHash}, which remains the only
     * National ID store in the system.
     */
    @Column(name = "national_id_masked")
    private String nationalIdMasked;

    @Column(name = "passport_number")
    private String passportNumber;

    @Column(name = "height_cm")
    private Integer heightCm;

    @Column(name = "weight_kg")
    private Integer weightKg;

    @Column(name = "eye_color")
    private String eyeColor;

    @Column(name = "distinguishing_marks")
    private String distinguishingMarks;

    @Column(name = "physical_description")
    private String physicalDescription;

    @Column(name = "mugshot_sha256")
    private String mugshotSha256;

    @Column(name = "owning_institution", nullable = false)
    private String owningInstitution;

    @Column(name = "interpol_file_no")
    private String interpolFileNo;

    @Column(name = "interpol_notice")
    private String interpolNotice;

    @Column(name = "threat_level")
    private Integer threatLevel;

    @JdbcTypeCode(SqlTypes.ARRAY)
    @Column(name = "known_associates")
    private String[] knownAssociates;

    @Column(name = "notes")
    private String notes;

    @Column(name = "created_by")
    private UUID createdBy;

    @Column(name = "created_at", nullable = false, updatable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();

    @Column(name = "updated_at", nullable = false)
    private OffsetDateTime updatedAt = OffsetDateTime.now();
}
