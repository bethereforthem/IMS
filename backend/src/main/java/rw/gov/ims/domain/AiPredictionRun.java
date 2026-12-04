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

/** One analysis pass, grouping the predictions and insights it produced. */
@Entity
@Table(name = "ai_prediction_runs")
@Getter
@Setter
public class AiPredictionRun {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "triggered_by")
    private UUID triggeredBy;

    @Column(name = "triggered_by_badge")
    private String triggeredByBadge;

    @Column(name = "institution")
    private String institution;

    @Column(name = "total_incidents_analyzed", nullable = false)
    private Integer totalIncidentsAnalyzed = 0;

    @Column(name = "time_window_days", nullable = false)
    private Integer timeWindowDays = 90;

    @Column(name = "model_version", nullable = false)
    private String modelVersion = "v1.0";

    @Column(name = "claude_model")
    private String claudeModel;

    /** RUNNING | COMPLETED | FAILED. */
    @Column(name = "status", nullable = false)
    private String status = "RUNNING";

    @Column(name = "error_message")
    private String errorMessage;

    @Column(name = "created_at", nullable = false, updatable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();

    @Column(name = "completed_at")
    private OffsetDateTime completedAt;
}
