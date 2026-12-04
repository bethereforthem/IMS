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
 * A recorded journey by a person of interest (mandate 2a).
 *
 * <p>This is the movement layer — the half of the system goal concerned with
 * knowing <em>when they are going</em>, not merely where they have been.
 *
 * <p>Origin and destination are <em>recorded</em>, not sensed. Sensed movement
 * belongs to {@link LocationRecord} and the edge camera layer; conflating the
 * two would let an officer's typed claim masquerade as a detection.
 *
 * <p>Table created by {@code database/national_register_migration.sql}.
 * {@code status} is the {@code transit_status} enum: PLANNED, IN_TRANSIT,
 * ARRIVED, ABORTED.
 */
@Entity
@Table(name = "transit_records")
@Getter
@Setter
public class TransitRecord {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "suspect_id", nullable = false)
    private UUID suspectId;

    /** institution_type — the recording institution, RNP in practice. */
    @Column(name = "institution", nullable = false)
    private String institution;

    @Column(name = "origin_province")
    private String originProvince;

    @Column(name = "origin_district")
    private String originDistrict;

    @Column(name = "origin_sector")
    private String originSector;

    @Column(name = "origin_description")
    private String originDescription;

    @Column(name = "origin_lat")
    private Double originLat;

    @Column(name = "origin_lng")
    private Double originLng;

    @Column(name = "destination_province")
    private String destinationProvince;

    @Column(name = "destination_district")
    private String destinationDistrict;

    @Column(name = "destination_sector")
    private String destinationSector;

    @Column(name = "destination_description")
    private String destinationDescription;

    @Column(name = "destination_lat")
    private Double destinationLat;

    @Column(name = "destination_lng")
    private Double destinationLng;

    /** ROAD | RAIL | AIR | WATER | FOOT — free text until the vocabulary settles. */
    @Column(name = "mode_of_travel")
    private String modeOfTravel;

    @Column(name = "carrier_name")
    private String carrierName;

    @Column(name = "vehicle_plate")
    private String vehiclePlate;

    @Column(name = "departure_at", nullable = false)
    private OffsetDateTime departureAt = OffsetDateTime.now();

    @Column(name = "expected_arrival_at")
    private OffsetDateTime expectedArrivalAt;

    @Column(name = "actual_arrival_at")
    private OffsetDateTime actualArrivalAt;

    @Column(name = "purpose")
    private String purpose;

    @Column(name = "escorting_officer_id")
    private UUID escortingOfficerId;

    /** 1-5, the same scale as {@code suspects.threat_level} so the two compare. */
    @Column(name = "risk_assessment")
    private Integer riskAssessment;

    @Column(name = "risk_notes")
    private String riskNotes;

    /**
     * Set when the register check at creation found an adverse record. Stored
     * rather than re-derived, so a report covering last quarter does not shift
     * with today's register state.
     */
    @Column(name = "adverse_record_found", nullable = false)
    private boolean adverseRecordFound = false;

    /** transit_status enum. */
    @Column(name = "status", nullable = false)
    private String status = "PLANNED";

    @Column(name = "clearance_level", nullable = false)
    private String clearanceLevel = "CONFIDENTIAL";

    @Column(name = "recorded_by")
    private UUID recordedBy;

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();

    @Column(name = "updated_at", nullable = false)
    private OffsetDateTime updatedAt = OffsetDateTime.now();
}
