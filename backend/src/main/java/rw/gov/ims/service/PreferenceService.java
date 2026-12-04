package rw.gov.ims.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.stereotype.Service;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.security.AuthPayload;

import java.time.OffsetDateTime;
import java.util.Set;

/**
 * The signed-in operator's own UI preferences.
 *
 * <p>Every operation is keyed by the caller's token, never by anything in the request
 * body, so one account cannot read or write another's row. There is deliberately no
 * permission check: a user reading their own colour scheme needs no grant, and gating it
 * would lock the theme for exactly the roles that hold the fewest.
 *
 * <p>{@code user_preferences} is created by an optional migration
 * ({@code database/user_preferences_migration.sql}) which is <em>not</em> applied to the
 * live database at time of writing. Without it the theme is still durable in per-user
 * browser storage, it just does not follow the operator between machines. A missing
 * table is therefore reported as {@code persisted=false} on an otherwise successful
 * response rather than as a failure — an unapplied optional migration must not make the
 * dashboards look broken.
 *
 * <p>This class holds no transaction of its own; see {@link PreferenceStore} for why the
 * boundary has to be one call further in.
 */
@Service
public class PreferenceService {

    private static final Logger log = LoggerFactory.getLogger(PreferenceService.class);

    private static final Set<String> THEMES = Set.of("light", "dark", "system");

    private final PreferenceStore store;
    private final ObjectMapper objectMapper;

    PreferenceService(PreferenceStore store, ObjectMapper objectMapper) {
        this.store = store;
        this.objectMapper = objectMapper;
    }

    public record Preferences(String theme,
                              JsonNode settings,
                              OffsetDateTime updated_at,
                              boolean persisted) {
    }

    public Preferences get(AuthPayload user) {
        try {
            return store.find(user.userId())
                    .map(p -> new Preferences(
                            p.getTheme(),
                            p.getSettings() != null ? p.getSettings() : objectMapper.createObjectNode(),
                            p.getUpdatedAt(),
                            true))
                    .orElseGet(() -> new Preferences(null, objectMapper.createObjectNode(), null, true));
        } catch (DataAccessException e) {
            log.debug("[preferences] user_preferences unavailable: {}", e.getMessage());
            return new Preferences(null, objectMapper.createObjectNode(), null, false);
        }
    }

    public record Saved(String theme, boolean persisted) {
    }

    public Saved setTheme(AuthPayload user, String theme) {
        if (theme == null || !THEMES.contains(theme)) {
            throw ApiException.badRequest("theme must be one of: light, dark, system");
        }
        try {
            store.upsertTheme(user.userId(), theme);
            return new Saved(theme, true);
        } catch (DataAccessException e) {
            // Accepted, but only client-side storage is holding it.
            log.debug("[preferences] not persisting theme, table unavailable: {}", e.getMessage());
            return new Saved(theme, false);
        }
    }
}
