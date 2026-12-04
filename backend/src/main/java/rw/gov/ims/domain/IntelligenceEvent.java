package rw.gov.ims.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.UuidGenerator;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * An intelligence event — a sighting, scan, or officer report.
 *
 * <p>{@code officer_id} is exposed to the clients as {@code reporting_officer_id}; the
 * mapping lives in the response DTO rather than here, since the column name is what the
 * database and every existing query use.
 *
 * <p>Location is populated <em>only</em> when {@code criminal_record_found} is true.
 * That is a deliberate privacy property of the design, not an omission: a scan that
 * matches nobody must not leave a record of where an innocent person was.
 *
 * <p>{@code notes} carries JSON for officer reports — the full civil profile a village
 * leader submits lives in there under {@code person_profile}, because the table has no
 * columns for any of it. The intelligence layer mines this blob for phones and
 * addresses.
 */
@Entity
@Table(name = "intelligence_events")
@Getter
@Setter
public class IntelligenceEvent {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "source_tag", nullable = false)
    private String sourceTag;

    @Column(name = "source_device_id")
    private String sourceDeviceId;

    @Column(name = "officer_id")
    private UUID officerId;

    @Column(name = "institution")
    private String institution;

    @Column(name = "suspect_id")
    private UUID suspectId;

    @Column(name = "location_lat")
    private BigDecimal locationLat;

    @Column(name = "location_lng")
    private BigDecimal locationLng;

    @Column(name = "location_description")
    private String locationDescription;

    @Column(name = "classification", nullable = false)
    private String classification = "UNCLASSIFIED";

    @Column(name = "criminal_record_found", nullable = false)
    private boolean criminalRecordFound = false;

    @Column(name = "alert_generated", nullable = false)
    private boolean alertGenerated = false;

    /** AI confidence, 0.000–1.000. */
    @Column(name = "confidence")
    private BigDecimal confidence;

    /** Denormalised from source_device_id for CCTV_NODE events. */
    @Column(name = "camera_node_id")
    private String cameraNodeId;

    @Column(name = "notes")
    private String notes;

    @Column(name = "event_timestamp", nullable = false)
    private OffsetDateTime eventTimestamp = OffsetDateTime.now();

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();
}
