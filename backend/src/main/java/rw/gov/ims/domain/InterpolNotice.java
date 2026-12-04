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
 * An Interpol notice, synchronised from the international feed.
 *
 * <p>{@code suspect_id} is set only once the notice has been matched to a local
 * registry record; most rows carry null.
 *
 * <p>The live table has no {@code face_embedding} column — the pgvector variant in
 * {@code schema.sql} was never applied — so it is deliberately absent here.
 */
@Entity
@Table(name = "interpol_notices")
@Getter
@Setter
public class InterpolNotice {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "file_number", nullable = false, unique = true)
    private String fileNumber;

    /** RED, YELLOW, BLUE, … — the {@code interpol_notice_color} enum. */
    @Column(name = "notice_color", nullable = false)
    private String noticeColor;

    @Column(name = "subject_name")
    private String subjectName;

    @Column(name = "subject_dob")
    private LocalDate subjectDob;

    @Column(name = "subject_nationality")
    private String subjectNationality;

    @Column(name = "charges")
    private String charges;

    @Column(name = "issuing_country")
    private String issuingCountry;

    @Column(name = "issued_at")
    private LocalDate issuedAt;

    @Column(name = "expires_at")
    private LocalDate expiresAt;

    @Column(name = "suspect_id")
    private UUID suspectId;

    @Column(name = "last_synced_at", nullable = false)
    private OffsetDateTime lastSyncedAt = OffsetDateTime.now();

    @Column(name = "active", nullable = false)
    private boolean active = true;

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();
}
