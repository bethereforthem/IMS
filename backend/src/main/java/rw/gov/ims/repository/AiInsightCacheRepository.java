package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import rw.gov.ims.domain.AiInsightCache;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

public interface AiInsightCacheRepository extends JpaRepository<AiInsightCache, UUID> {

    List<AiInsightCache> findByRunIdAndExpiresAtGreaterThan(UUID runId, OffsetDateTime now);

    /**
     * Upsert on the natural key {@code (run_id, institution, insight_type, title)}.
     *
     * <p>Native because JPA has no upsert and the accuracy insight is rewritten every
     * time feedback arrives — a plain insert would violate the unique constraint on the
     * second submission and take the caller's transaction down with it.
     */
    @Modifying
    @Query(value = """
            insert into ai_insight_cache (run_id, institution, insight_type, title, content, priority, expires_at)
            values (:runId, :institution, :insightType, :title, :content, :priority, :expiresAt)
            on conflict (run_id, institution, insight_type, title)
            do update set content = excluded.content,
                          priority = excluded.priority,
                          expires_at = excluded.expires_at
            """, nativeQuery = true)
    void upsert(@Param("runId") UUID runId,
                @Param("institution") String institution,
                @Param("insightType") String insightType,
                @Param("title") String title,
                @Param("content") String content,
                @Param("priority") String priority,
                @Param("expiresAt") OffsetDateTime expiresAt);
}
