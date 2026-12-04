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
 * A commander's verdict on one prediction — the input to the accuracy metric.
 *
 * <p>{@code UNIQUE (prediction_id, submitted_by)}: one verdict per officer per
 * prediction, so re-submitting updates rather than stacking.
 */
@Entity
@Table(name = "ai_prediction_feedback")
@Getter
@Setter
public class AiPredictionFeedback {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "prediction_id", nullable = false)
    private UUID predictionId;

    @Column(name = "run_id")
    private UUID runId;

    @Column(name = "submitted_by")
    private UUID submittedBy;

    @Column(name = "badge_number")
    private String badgeNumber;

    @Column(name = "institution")
    private String institution;

    @Column(name = "accurate", nullable = false)
    private Boolean accurate;

    @Column(name = "accuracy_rating")
    private Integer accuracyRating;

    @Column(name = "notes")
    private String notes;

    @Column(name = "actual_event_id")
    private UUID actualEventId;

    @Column(name = "created_at", nullable = false, updatable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();
}
