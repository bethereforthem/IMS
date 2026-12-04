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

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * A village leader's community insecurity report (mandate 2f).
 *
 * <p>The village leader is the earliest prevention sensor in the country: they
 * see the threat before it is a case. Until P07 their reports lived as a JSON
 * blob in {@code intelligence_events.notes}, which cannot be filtered, counted,
 * reported on, escalated or used as a training signal — so the one channel that
 * sees a problem first was the only channel whose records were not first-class.
 *
 * <p>{@code intelligenceEventId} stays populated rather than being dropped once
 * the structured record exists. The event is what the intel graph, the alert
 * feed and the 360° profile traverse; re-pointing all of that at a second table
 * would give "what happened" two sources of truth. A unique partial index
 * enforces at most one record per event, which is also what makes the backfill
 * safely re-runnable.
 *
 * <p>Table created by {@code database/community_register_migration.sql}, which
 * is applied by hand in the Supabase SQL editor.
 *
 * <p>Enum columns are mapped as {@code String}: the JDBC URL carries
 * {@code stringtype=unspecified}, so Postgres resolves the target enum type
 * itself. {@code status} is the {@code community_threat_status} enum: REPORTED,
 * UNDER_REVIEW, ACTIONED, DISMISSED, ESCALATED_TO_CASE.
 */
@Entity
@Table(name = "community_threat_records")
@Getter
@Setter
public class CommunityThreatRecord {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "suspect_id", nullable = false)
    private UUID suspectId;

    /** The event carrying this report. At most one record per event. */
    @Column(name = "intelligence_event_id")
    private UUID intelligenceEventId;

    @Column(name = "reporter_id")
    private UUID reporterId;

    /** institution_type — VILLAGE_LEADER for the community channel. */
    @Column(name = "institution", nullable = false)
    private String institution = "VILLAGE_LEADER";

    /**
     * THEFT, DRUG_DEALING, GBV, SUSPICIOUS_MOVEMENT and so on. Free text rather
     * than an enum on purpose: adding a category must not require a migration.
     */
    @Column(name = "insecurity_type", nullable = false)
    private String insecurityType;

    @Column(name = "description", nullable = false)
    private String description;

    /** The name the reporter gave, which is not always the registry name. */
    @Column(name = "person_name")
    private String personName;

    /** ••••1234. The plaintext is hashed into the registry and discarded. */
    @Column(name = "masked_national_id")
    private String maskedNationalId;

    /**
     * The 20-field civil profile as submitted. Provenance, not identity — the
     * authoritative copy is written to {@code person_profiles}.
     */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "person_profile", nullable = false)
    private JsonNode personProfile;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "file_urls", nullable = false)
    private JsonNode fileUrls;

    @Column(name = "province")
    private String province;

    @Column(name = "district")
    private String district;

    @Column(name = "sector")
    private String sector;

    @Column(name = "cell")
    private String cell;

    @Column(name = "village")
    private String village;

    @Column(name = "location_lat")
    private BigDecimal locationLat;

    @Column(name = "location_lng")
    private BigDecimal locationLng;

    @Column(name = "location_description")
    private String locationDescription;

    @Column(name = "matched_existing_record", nullable = false)
    private boolean matchedExistingRecord = false;

    @Column(name = "resolution_method")
    private String resolutionMethod;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "identity_fields_filled", nullable = false)
    private JsonNode identityFieldsFilled;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "profile_fields_written", nullable = false)
    private JsonNode profileFieldsWritten;

    /**
     * Set when the reported person already carries a warrant, an open desertion,
     * a non-compliant convocation or a live transit flag. The reasons are stored
     * so the alert that went out can be explained after the fact.
     */
    @Column(name = "escalated", nullable = false)
    private boolean escalated = false;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "escalation_reasons", nullable = false)
    private JsonNode escalationReasons;

    @Column(name = "escalated_at")
    private OffsetDateTime escalatedAt;

    /** community_threat_status enum. */
    @Column(name = "status", nullable = false)
    private String status = "REPORTED";

    @Column(name = "reviewed_by")
    private UUID reviewedBy;

    @Column(name = "reviewed_at")
    private OffsetDateTime reviewedAt;

    @Column(name = "review_notes")
    private String reviewNotes;

    @Column(name = "case_id")
    private UUID caseId;

    /**
     * UNCLASSIFIED by default and by design: a community report must be visible
     * to the RNP and RIB officers who act on it.
     */
    @Column(name = "clearance_level", nullable = false)
    private String clearanceLevel = "UNCLASSIFIED";

    /**
     * The provenance label P13 trains on. A model fed community reports and
     * institutional records mixed together cannot be told which it learned from.
     */
    @Column(name = "signal_source", nullable = false)
    private String signalSource = "COMMUNITY_REPORT";

    @Column(name = "reported_at", nullable = false)
    private OffsetDateTime reportedAt = OffsetDateTime.now();

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();

    @Column(name = "updated_at", nullable = false)
    private OffsetDateTime updatedAt = OffsetDateTime.now();
}
