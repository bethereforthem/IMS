package rw.gov.ims.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.domain.Alert;
import rw.gov.ims.repository.AlertRepository;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/**
 * Raises alerts that must not be able to fail the operation that triggered them.
 *
 * <p>A separate bean with {@link Propagation#REQUIRES_NEW} for the same reason
 * {@code AuditWriter} is one, and for a second reason specific to Postgres.
 *
 * <p>The first is the proxy: {@code @Transactional} is applied by one, so a call between
 * two methods of the same bean bypasses it entirely and the propagation setting is
 * silently inert.
 *
 * <p>The second is why a bare try/catch is not enough. Once <em>any</em> statement fails
 * inside a Postgres transaction the whole transaction is poisoned — every subsequent
 * statement returns "current transaction is aborted, commands ignored until end of
 * transaction block". Catching the Java exception hides the failure without undoing it,
 * so the caller carries on and then fails somewhere unrelated, which is exactly how a
 * bad enum value in an alert insert turned into a 500 from the agent roster three calls
 * later. Running the insert in a transaction of its own means its failure is contained.
 */
@Service
public class AlertRaiser {

    private static final Logger log = LoggerFactory.getLogger(AlertRaiser.class);

    private final AlertRepository alerts;

    public AlertRaiser(AlertRepository alerts) {
        this.alerts = alerts;
    }

    /**
     * Insert an alert targeted at specific institutions, in its own transaction.
     *
     * @return the new alert's id, or {@code null} if it could not be raised
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public UUID raiseTargeted(UUID eventId, UUID suspectId, String severity, String sourceTag,
                              String title, String message, List<String> targets,
                              boolean requiresAction, String suspectName, OffsetDateTime at) {
        try {
            UUID id = UUID.randomUUID();
            alerts.insertTargeted(id, eventId, suspectId, severity, sourceTag, title, message,
                    "{" + String.join(",", targets) + "}", false, requiresAction, suspectName, at);
            return id;
        } catch (RuntimeException e) {
            log.warn("[alert] could not raise {} / {}: {}", sourceTag, title, e.getMessage());
            return null;
        }
    }

    /**
     * Insert an estate-wide alert, in its own transaction.
     *
     * <p>Null targeting is the broadcast — how a wanted-person sighting or a community
     * report on a flagged subject reaches every commander regardless of institution.
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public UUID raiseBroadcast(UUID eventId, UUID suspectId, String severity, String sourceTag,
                               String title, String message, boolean requiresAction,
                               String suspectName, OffsetDateTime at) {
        try {
            Alert alert = new Alert();
            alert.setIntelligenceEventId(eventId);
            alert.setSuspectId(suspectId);
            alert.setSeverity(severity);
            alert.setSourceTag(sourceTag);
            alert.setTitle(title);
            alert.setMessage(message);
            alert.setTargetInstitutions(null);
            alert.setRead(false);
            alert.setRequiresAction(requiresAction);
            alert.setSuspectName(suspectName);
            alert.setCreatedAt(at);
            return alerts.save(alert).getId();
        } catch (RuntimeException e) {
            log.warn("[alert] could not broadcast {} / {}: {}", sourceTag, title, e.getMessage());
            return null;
        }
    }
}
