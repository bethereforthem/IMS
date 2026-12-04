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
 * A recorded sighting position.
 *
 * <p>Classified TOP_SECRET by default: a location trail is the most invasive record the
 * system holds, and {@code retention_expires_at} exists so it is purged rather than
 * kept indefinitely.
 *
 * <p>There is no institution column. The owning institution lives on the parent
 * {@code intelligence_events} row, which is why institution-scoped reads resolve event
 * ids first rather than filtering here.
 */
@Entity
@Table(name = "location_records")
@Getter
@Setter
public class LocationRecord {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "intelligence_event_id", nullable = false)
    private UUID intelligenceEventId;

    @Column(name = "suspect_id", nullable = false)
    private UUID suspectId;

    @Column(name = "location_lat", nullable = false)
    private BigDecimal locationLat;

    @Column(name = "location_lng", nullable = false)
    private BigDecimal locationLng;

    @Column(name = "accuracy_m")
    private Integer accuracyM;

    @Column(name = "source_tag", nullable = false)
    private String sourceTag;

    @Column(name = "detecting_officer_id")
    private UUID detectingOfficerId;

    /** Camera node identifier for CCTV_NODE detections, e.g. {@code GTN-BORDER-04}. */
    @Column(name = "detecting_node_id")
    private String detectingNodeId;

    @Column(name = "classification", nullable = false)
    private String classification = "TOP_SECRET";

    @Column(name = "detection_timestamp", nullable = false)
    private OffsetDateTime detectionTimestamp;

    /** Auto-purge date — five years by default. */
    @Column(name = "retention_expires_at", nullable = false)
    private OffsetDateTime retentionExpiresAt;

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();
}
