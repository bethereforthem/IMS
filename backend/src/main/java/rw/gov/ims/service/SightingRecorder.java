package rw.gov.ims.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.domain.IntelligenceEvent;
import rw.gov.ims.repository.IntelligenceEventRepository;

import java.util.UUID;

/**
 * Commits a sighting before anything is allowed to reference it.
 *
 * <h2>The bug this exists to fix</h2>
 * <p>{@code alerts.intelligence_event_id} carries a foreign key to
 * {@code intelligence_events}. {@link AlertRaiser} runs in
 * {@link Propagation#REQUIRES_NEW} — deliberately, so a failed alert cannot take
 * down the operation that raised it — which means it runs on a <em>different</em>
 * connection and cannot see a row the caller's transaction has not committed.
 * So every alert raised against a sighting created in the same request failed with
 * {@code alerts_intelligence_event_id_fkey}.
 *
 * <p>That failure was not contained by {@code AlertRaiser}'s try/catch, and this is
 * the part worth remembering: catching the exception <em>inside</em> a
 * {@code @Transactional} method does not save it. The statement has already poisoned
 * that transaction, so when the proxy commits on the way out it throws
 * {@code UnexpectedRollbackException} — into the caller, past the catch, as a 500.
 * A checkpoint check that found a wanted person therefore returned an error to the
 * officer instead of the answer, and no alert was raised either. The two worst
 * outcomes at once, from a defensive catch that looked like it prevented exactly
 * this.
 *
 * <p>Recording the sighting in its own committed transaction fixes both halves: the
 * alert can see the row, and a sighting that lands is not undone if something later
 * in the request fails. The second property is wanted on its own terms — a wanted
 * person really was seen at that place and time, whatever else went wrong.
 */
@Service
public class SightingRecorder {

    private static final Logger log = LoggerFactory.getLogger(SightingRecorder.class);

    private final IntelligenceEventRepository events;

    public SightingRecorder(IntelligenceEventRepository events) {
        this.events = events;
    }

    /**
     * Persist a sighting and commit it.
     *
     * @return the new event's id, or {@code null} if it could not be recorded —
     *         callers must then raise any alert with a null event reference rather
     *         than a dangling one
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public UUID record(IntelligenceEvent event) {
        try {
            return events.save(event).getId();
        } catch (RuntimeException e) {
            log.warn("[sighting] not recorded: {}", e.toString());
            return null;
        }
    }

    /** Mark a committed sighting as having produced an alert. */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void markAlerted(UUID eventId) {
        if (eventId == null) {
            return;
        }
        try {
            events.findById(eventId).ifPresent(e -> {
                e.setAlertGenerated(true);
                events.save(e);
            });
        } catch (RuntimeException e) {
            log.warn("[sighting] alert_generated not set on {}: {}", eventId, e.toString());
        }
    }
}
