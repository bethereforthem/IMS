package rw.gov.ims.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.domain.SiemEvent;
import rw.gov.ims.repository.SiemEventRepository;

import java.time.OffsetDateTime;
import java.util.Map;
import java.util.UUID;

/**
 * Files a SIEM detection from inside a request, without being able to fail it.
 *
 * <p>A separate bean from {@link SiemService} for the same two reasons {@link AlertRaiser}
 * and {@code AuditWriter} are separate beans.
 *
 * <p>The first is the proxy: {@code @Transactional} is applied by one, so a call between
 * two methods of the same bean bypasses it and {@link Propagation#REQUIRES_NEW} is
 * silently inert. {@code SiemService.create} is the operator-facing write and joins its
 * caller's transaction, which is right for a manually filed event and wrong for a
 * detection fired in the middle of somebody else's request.
 *
 * <p>The second is Postgres: once any statement fails inside a transaction the whole
 * transaction is poisoned and every later statement returns "current transaction is
 * aborted". A try/catch around the insert would hide the failure without undoing it, so
 * the request would then fail somewhere unrelated. Running in a transaction of its own
 * is what contains it — which matters most here, because the request being watched is a
 * checkpoint check and losing it to a failed detection would be exactly backwards.
 */
@Service
public class SiemSignal {

    private static final Logger log = LoggerFactory.getLogger(SiemSignal.class);
    private static final String CRITICAL = "CRITICAL";

    private final SiemEventRepository events;
    private final AlertRaiser alerts;
    private final ObjectMapper objectMapper;

    public SiemSignal(SiemEventRepository events, AlertRaiser alerts, ObjectMapper objectMapper) {
        this.events = events;
        this.alerts = alerts;
        this.objectMapper = objectMapper;
    }

    /**
     * Record a detection. Never throws.
     *
     * @return the new event's id, or {@code null} if it could not be recorded
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public UUID raise(String ruleName, String severity, UUID actorId, String actorInstitution,
                      String description, Map<String, Object> rawData) {
        try {
            SiemEvent row = new SiemEvent();
            row.setRuleName(ruleName);
            row.setSeverity(severity);
            row.setActorId(actorId);
            row.setActorInstitution(actorInstitution);
            row.setDescription(description);
            row.setRawData(rawData == null ? null : objectMapper.valueToTree(rawData));
            row.setAutoActioned(false);
            row.setReviewed(false);
            UUID id = events.save(row).getId();

            if (CRITICAL.equalsIgnoreCase(severity)) {
                alerts.raiseBroadcast(null, null, CRITICAL, "SYSTEM_ALERT",
                        "SIEM: " + ruleName, description, true, null, OffsetDateTime.now());
            }
            return id;
        } catch (RuntimeException e) {
            log.warn("[siem] could not record {}: {}", ruleName, e.toString());
            return null;
        }
    }
}
