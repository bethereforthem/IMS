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
 * One predicted crime hotspot zone.
 *
 * <p>{@code rank} 1 is the highest priority. The array columns are plain
 * {@code text[]} / {@code integer[]} rather than enum arrays, so the ordinary Hibernate
 * array mapping applies — the {@code stringtype=unspecified} caveat that bites enum
 * arrays elsewhere in this codebase does not apply here.
 */
@Entity
@Table(name = "ai_predictions")
@Getter
@Setter
public class AiPrediction {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "run_id", nullable = false)
    private UUID runId;

    @Column(name = "rank", nullable = false)
    private Integer rank = 1;

    @Column(name = "center_lat", nullable = false)
    private BigDecimal centerLat;

    @Column(name = "center_lng", nullable = false)
    private BigDecimal centerLng;

    @Column(name = "radius_km", nullable = false)
    private BigDecimal radiusKm;

    @Column(name = "district")
    private String district;

    @Column(name = "province")
    private String province;

    @Column(name = "confidence_score", nullable = false)
    private Integer confidenceScore;

    /** LOW | MEDIUM | HIGH | CRITICAL. */
    @Column(name = "risk_level", nullable = false)
    private String riskLevel;

    @Column(name = "dominant_categories", nullable = false)
    private String[] dominantCategories = new String[0];

    @Column(name = "peak_hours", nullable = false)
    private Integer[] peakHours = new Integer[0];

    @Column(name = "peak_days", nullable = false)
    private String[] peakDays = new String[0];

    /** INCREASING | STABLE | DECREASING. */
    @Column(name = "trend_direction", nullable = false)
    private String trendDirection = "STABLE";

    @Column(name = "incident_count_90d", nullable = false)
    private Integer incidentCount90d = 0;

    @Column(name = "incident_count_30d", nullable = false)
    private Integer incidentCount30d = 0;

    @Column(name = "incident_count_7d", nullable = false)
    private Integer incidentCount7d = 0;

    @Column(name = "severity_score", nullable = false)
    private BigDecimal severityScore = BigDecimal.ZERO;

    @Column(name = "explanation", nullable = false)
    private String explanation;

    @Column(name = "patrol_recommendation")
    private String patrolRecommendation;

    @Column(name = "preventive_actions", nullable = false)
    private String[] preventiveActions = new String[0];

    @Column(name = "data_points_used", nullable = false)
    private Integer dataPointsUsed = 0;

    @Column(name = "institution")
    private String institution;

    @Column(name = "valid_until", nullable = false)
    private OffsetDateTime validUntil;

    @Column(name = "created_at", nullable = false, updatable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();
}
