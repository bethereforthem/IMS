package rw.gov.ims.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.domain.UserPreference;
import rw.gov.ims.repository.UserPreferenceRepository;

import java.time.OffsetDateTime;
import java.util.Optional;
import java.util.UUID;

/**
 * The transactional half of {@link PreferenceService}, kept in its own bean so that a
 * missing {@code user_preferences} table can be caught.
 *
 * <p>Catching the failure inside the transactional method does not work: the exception
 * has already marked the transaction rollback-only, so the commit at method exit throws
 * {@code UnexpectedRollbackException} regardless of the handler. The boundary has to sit
 * inside the caller, which means the transactional work must live behind a separate
 * proxy — a call between two methods of one bean bypasses the proxy entirely.
 *
 * <p>{@link Propagation#REQUIRES_NEW} for the same reason: joining the caller's
 * transaction would doom theirs along with this one.
 */
@Service
class PreferenceStore {

    private final UserPreferenceRepository preferences;
    private final ObjectMapper objectMapper;

    PreferenceStore(UserPreferenceRepository preferences, ObjectMapper objectMapper) {
        this.preferences = preferences;
        this.objectMapper = objectMapper;
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW, readOnly = true)
    Optional<UserPreference> find(UUID userId) {
        return preferences.findById(userId);
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    void upsertTheme(UUID userId, String theme) {
        UserPreference row = preferences.findById(userId).orElseGet(() -> {
            UserPreference fresh = new UserPreference();
            fresh.setUserId(userId);
            return fresh;
        });
        row.setTheme(theme);
        row.setUpdatedAt(OffsetDateTime.now());
        if (row.getSettings() == null) {
            // The column is NOT NULL with a default, but the default only applies to an
            // insert that omits it — Hibernate always lists every column.
            row.setSettings(objectMapper.createObjectNode());
        }
        preferences.save(row);
    }
}
