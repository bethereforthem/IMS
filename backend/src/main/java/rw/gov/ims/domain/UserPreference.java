package rw.gov.ims.domain;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * One operator's UI preferences, keyed by their user id.
 *
 * <p>The primary key <em>is</em> {@code user_id} — there is no surrogate id and no
 * generator, because a user has exactly one preferences row. That is what makes the
 * upsert in {@code PreferenceService} safe without an explicit conflict clause.
 *
 * <p>{@code settings} is deliberately open JSONB so a future preference needs no
 * migration. {@code theme} is constrained in the database to light/dark/system.
 */
@Entity
@Table(name = "user_preferences")
@Getter
@Setter
public class UserPreference {

    @Id
    @Column(name = "user_id", updatable = false, nullable = false)
    private UUID userId;

    @Column(name = "theme", nullable = false)
    private String theme = "dark";

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "settings", nullable = false)
    private JsonNode settings;

    @Column(name = "updated_at", nullable = false)
    private OffsetDateTime updatedAt = OffsetDateTime.now();
}
