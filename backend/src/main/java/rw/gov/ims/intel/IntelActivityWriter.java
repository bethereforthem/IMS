package rw.gov.ims.intel;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.repository.IntelActivityLogRepository;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * Persists one activity row in its own transaction.
 *
 * <p>This lives in a separate bean from {@link IntelActivityLogger} for a reason that is
 * easy to get wrong: {@code REQUIRES_NEW} is applied by the Spring proxy, and a call from
 * one method of a bean to another method of the same bean never crosses that proxy. Had
 * the write stayed inside the logger, the annotation would have been silently inert — the
 * insert would have joined the caller's transaction, and a failure here would have marked
 * that transaction rollback-only, failing a request purely because it was observed.
 */
@Component
public class IntelActivityWriter {

    private static final Logger log = LoggerFactory.getLogger(IntelActivityWriter.class);

    private final IntelActivityLogRepository repository;
    private volatile boolean missingTableWarned;

    public IntelActivityWriter(IntelActivityLogRepository repository) {
        this.repository = repository;
    }

    /** One flattened activity row, ready to insert. */
    public record Row(
            String activity,
            UUID actorId,
            String actorBadge,
            String actorName,
            String actorRole,
            String actorInstitution,
            String query,
            String queryKinds,
            String subjectNodeId,
            String filters,
            Integer resultCount,
            Integer restrictedCount,
            Integer depth,
            String ipAddress,
            String deviceInfo,
            Double gpsLat,
            Double gpsLng,
            UUID sessionId) {
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void write(Row row) {
        try {
            repository.insert(row.activity(), row.actorId(), row.actorBadge(), row.actorName(),
                    row.actorRole(), row.actorInstitution(), row.query(), row.queryKinds(),
                    row.subjectNodeId(), row.filters(), row.resultCount(), row.restrictedCount(),
                    row.depth(), row.ipAddress(), row.deviceInfo(), row.gpsLat(), row.gpsLng(),
                    row.sessionId(), OffsetDateTime.now());
        } catch (RuntimeException e) {
            if (MissingTable.is(e)) {
                if (!missingTableWarned) {
                    missingTableWarned = true;
                    log.warn("[intel/activity] intel_activity_log is missing — intelligence "
                            + "activity is NOT being logged. Apply "
                            + "database/intelligence_layer_migration.sql to the local database with psql.");
                }
            } else {
                log.error("[intel/activity] failed to record {} activity", row.activity(), e);
            }
        }
    }
}
