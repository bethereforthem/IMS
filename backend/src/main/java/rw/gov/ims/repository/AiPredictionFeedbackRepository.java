package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import rw.gov.ims.domain.AiPredictionFeedback;

import java.util.UUID;

public interface AiPredictionFeedbackRepository extends JpaRepository<AiPredictionFeedback, UUID> {

    @Query(value = "select count(*) from ai_prediction_feedback where institution = :institution",
            nativeQuery = true)
    long countForInstitution(@Param("institution") String institution);

    @Query(value = """
            select count(*) from ai_prediction_feedback
            where institution = :institution and accurate = true
            """, nativeQuery = true)
    long countAccurateForInstitution(@Param("institution") String institution);

    /**
     * One verdict per officer per prediction — a re-submission replaces the previous
     * answer rather than stacking a second row, matching {@code UNIQUE (prediction_id,
     * submitted_by)}.
     */
    @Modifying
    @Query(value = """
            insert into ai_prediction_feedback
              (prediction_id, run_id, submitted_by, badge_number, institution,
               accurate, accuracy_rating, notes, actual_event_id)
            values (:predictionId, :runId, :submittedBy, :badgeNumber, :institution,
                    :accurate, :accuracyRating, :notes, :actualEventId)
            on conflict (prediction_id, submitted_by)
            do update set accurate = excluded.accurate,
                          accuracy_rating = excluded.accuracy_rating,
                          notes = excluded.notes,
                          actual_event_id = excluded.actual_event_id,
                          run_id = excluded.run_id
            """, nativeQuery = true)
    void upsert(@Param("predictionId") UUID predictionId,
                @Param("runId") UUID runId,
                @Param("submittedBy") UUID submittedBy,
                @Param("badgeNumber") String badgeNumber,
                @Param("institution") String institution,
                @Param("accurate") boolean accurate,
                @Param("accuracyRating") Integer accuracyRating,
                @Param("notes") String notes,
                @Param("actualEventId") UUID actualEventId);
}
