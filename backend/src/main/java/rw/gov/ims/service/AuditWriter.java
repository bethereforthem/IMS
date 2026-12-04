package rw.gov.ims.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.domain.AuditLog;
import rw.gov.ims.repository.AuditLogRepository;

/**
 * Persists audit rows in a transaction of their own.
 *
 * <p>This is a separate bean rather than a method on {@link AuditService} for a
 * concrete reason: {@code @Transactional} is applied by a proxy, so a call from one
 * method of a bean to another method of the <em>same</em> bean bypasses it entirely.
 * With the write inlined, {@link Propagation#REQUIRES_NEW} would be silently inert and
 * every audit row written during a request that then failed would be rolled back
 * alongside it — losing exactly the records the trail exists to keep, such as
 * {@code AUTH_FAILED} on a rejected sign-in.
 */
@Service
public class AuditWriter {

    private static final Logger log = LoggerFactory.getLogger(AuditWriter.class);

    private final AuditLogRepository repository;

    public AuditWriter(AuditLogRepository repository) {
        this.repository = repository;
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void write(AuditLog row) {
        try {
            repository.save(row);
        } catch (RuntimeException e) {
            // Fire-and-forget: audit failures must never disrupt the request.
            log.warn("[audit] failed to record {} / {}: {}",
                    row.getEventType(), row.getAction(), e.getMessage());
        }
    }

    /** Off the request thread, for high-volume read auditing. */
    @Async
    public void writeAsync(AuditLog row) {
        write(row);
    }
}
