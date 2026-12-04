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

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * An officer of RNP, RDF, RIB, RCS or NISS who left service without authority
 * (mandate 2a-2e).
 *
 * <p>Trained, often armed, and therefore a national-security subject — which is
 * why the record is centrally held rather than staying inside the institution
 * that lost them.
 *
 * <p>{@code institution} is the institution deserted FROM, and is also the write
 * scope: an institution may record only its own desertions. That rule is not
 * expressible as a column constraint and must be enforced in the service layer.
 *
 * <p>Table created by {@code database/national_register_migration.sql}, which is
 * applied by hand in the Supabase SQL editor.
 *
 * <p>Enum columns are mapped as {@code String}: the JDBC URL carries
 * {@code stringtype=unspecified}, so Postgres resolves the target enum type
 * itself. {@code status} is the {@code desertion_status} enum: DESERTED,
 * RETURNED, APPREHENDED, DECEASED, CLEARED.
 */
@Entity
@Table(name = "service_desertions")
@Getter
@Setter
public class ServiceDesertion {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "suspect_id", nullable = false)
    private UUID suspectId;

    /** institution_type — the institution deserted from. */
    @Column(name = "institution", nullable = false)
    private String institution;

    @Column(name = "service_number")
    private String serviceNumber;

    /**
     * Named {@code service_rank}, not {@code rank}: RANK() is a window function
     * and an unquoted {@code rank} column is a standing ambiguity in native
     * queries.
     */
    @Column(name = "service_rank")
    private String serviceRank;

    @Column(name = "unit")
    private String unit;

    @Column(name = "duty_station")
    private String dutyStation;

    @Column(name = "province")
    private String province;

    @Column(name = "district")
    private String district;

    @Column(name = "sector")
    private String sector;

    @Column(name = "last_seen_on_duty")
    private LocalDate lastSeenOnDuty;

    @Column(name = "declared_deserted_at", nullable = false)
    private LocalDate declaredDesertedAt = LocalDate.now();

    /**
     * The highest-signal field on the record. A firearm still outstanding is
     * what makes this a public-safety matter rather than a personnel one, so it
     * is an indexed boolean rather than a line buried in {@link #equipmentTaken}.
     */
    @Column(name = "weapon_taken", nullable = false)
    private boolean weaponTaken = false;

    @Column(name = "weapon_description")
    private String weaponDescription;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "equipment_taken", nullable = false)
    private JsonNode equipmentTaken;

    @Column(name = "circumstances")
    private String circumstances;

    /** desertion_status enum. */
    @Column(name = "status", nullable = false)
    private String status = "DESERTED";

    @Column(name = "resolution_notes")
    private String resolutionNotes;

    @Column(name = "resolved_at")
    private OffsetDateTime resolvedAt;

    @Column(name = "resolved_by")
    private UUID resolvedBy;

    /** CONFIDENTIAL at minimum; NISS records may be TOP_SECRET. */
    @Column(name = "clearance_level", nullable = false)
    private String clearanceLevel = "CONFIDENTIAL";

    @Column(name = "recorded_by")
    private UUID recordedBy;

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();

    @Column(name = "updated_at", nullable = false)
    private OffsetDateTime updatedAt = OffsetDateTime.now();
}
