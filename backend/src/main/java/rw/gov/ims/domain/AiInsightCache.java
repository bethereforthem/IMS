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
 * A free-form analytical insight attached to a prediction run.
 *
 * <p>{@code insight_type} carries a CHECK constraint that predates the
 * WHO/WHEN/WHERE/HOW/CRIME_PREDICTIONS types the analysis now produces (see
 * {@code database/migrations/20260807_ai_insight_types.sql}). A single batch insert
 * therefore used to lose <em>every</em> insight whenever one row was rejected, and the
 * error was discarded so the run still reported success with an empty panel. Insights
 * are persisted row by row on the fallback path for exactly that reason.
 */
@Entity
@Table(name = "ai_insight_cache")
@Getter
@Setter
public class AiInsightCache {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "run_id")
    private UUID runId;

    @Column(name = "institution")
    private String institution;

    @Column(name = "insight_type", nullable = false)
    private String insightType;

    @Column(name = "title", nullable = false)
    private String title;

    @Column(name = "content", nullable = false)
    private String content;

    /** LOW | MEDIUM | HIGH | CRITICAL. */
    @Column(name = "priority", nullable = false)
    private String priority = "MEDIUM";

    @Column(name = "created_at", nullable = false, updatable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();

    @Column(name = "expires_at", nullable = false)
    private OffsetDateTime expiresAt;
}
