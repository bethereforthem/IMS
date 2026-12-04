package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import rw.gov.ims.domain.AiPredictionRun;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface AiPredictionRunRepository extends JpaRepository<AiPredictionRun, UUID> {

    Optional<AiPredictionRun> findFirstByInstitutionAndStatusOrderByCompletedAtDesc(
            String institution, String status);

    Optional<AiPredictionRun> findFirstByInstitutionAndStatusOrderByCreatedAtDesc(
            String institution, String status);

    /**
     * The most recent completed run inside the cache window.
     *
     * <p>Native rather than derived because {@code completed_at} is nullable on a run
     * that never finished, and a derived query would order those nulls into the answer.
     */
    @Query(value = """
            select * from ai_prediction_runs
            where institution = :institution
              and status = 'COMPLETED'
              and completed_at is not null
              and completed_at >= :since
            order by completed_at desc
            limit 1
            """, nativeQuery = true)
    List<AiPredictionRun> findRecentCompleted(@Param("institution") String institution,
                                              @Param("since") OffsetDateTime since);
}
