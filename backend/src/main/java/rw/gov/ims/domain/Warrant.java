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
 * A warrant issued against a person in the registry.
 *
 * <p>{@code warrant_type} is plain TEXT (ARREST | SEARCH | EXTRADITION by convention,
 * not by constraint), while {@code issued_by} is the {@code institution_type} enum and
 * {@code priority} the {@code alert_priority} enum — both need the datasource's
 * {@code stringtype=unspecified} to accept a bound String.
 *
 * <p>There is no {@code updated_at} column on this table. A warrant is revoked by
 * clearing {@code active} and stamping {@code executed_at}, never deleted.
 */
@Entity
@Table(name = "warrants")
@Getter
@Setter
public class Warrant {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "suspect_id", nullable = false)
    private UUID suspectId;

    @Column(name = "warrant_type", nullable = false)
    private String warrantType = "ARREST";

    @Column(name = "issued_by", nullable = false)
    private String issuedBy;

    @Column(name = "issued_by_court")
    private String issuedByCourt;

    @Column(name = "case_reference")
    private String caseReference;

    @Column(name = "charges", nullable = false)
    private String charges;

    @Column(name = "issued_at", nullable = false)
    private OffsetDateTime issuedAt = OffsetDateTime.now();

    @Column(name = "expires_at")
    private OffsetDateTime expiresAt;

    @Column(name = "active", nullable = false)
    private boolean active = true;

    @Column(name = "executed_at")
    private OffsetDateTime executedAt;

    @Column(name = "priority", nullable = false)
    private String priority = "HIGH";

    @Column(name = "notes")
    private String notes;

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();
}
