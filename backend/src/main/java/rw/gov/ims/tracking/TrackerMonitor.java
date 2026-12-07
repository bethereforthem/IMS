package rw.gov.ims.tracking;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import rw.gov.ims.service.AlertRaiser;
import rw.gov.ims.service.SiemSignal;
import rw.gov.ims.tracking.TrackingRepository.Silent;

import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Background checks on the tracker fleet.
 *
 * <ul>
 *   <li><b>Offline trackers</b> (proposal: SIEM rule). A device that stops reporting
 *       for three intervals without saying it was switched off is a SIEM event:
 *       HIGH, plus an alert to the operation's institutions, when it is on an active
 *       operation (an officer may be in trouble or the device was removed); MEDIUM
 *       otherwise. Reported once per silence; the device's next packet clears it.</li>
 *   <li><b>Retention</b>: positions older than {@code ims.tracking.retention-days}
 *       are deleted nightly (Law N° 058/2021: kept only as long as necessary).</li>
 * </ul>
 */
@Component
public class TrackerMonitor {

    private static final Logger log = LoggerFactory.getLogger(TrackerMonitor.class);

    private final TrackingRepository repo;
    private final SiemSignal siem;
    private final AlertRaiser alerts;
    private final int retentionDays;

    public TrackerMonitor(TrackingRepository repo, SiemSignal siem, AlertRaiser alerts,
                          @Value("${ims.tracking.retention-days:365}") int retentionDays) {
        this.repo = repo;
        this.siem = siem;
        this.alerts = alerts;
        this.retentionDays = retentionDays;
    }

    @Scheduled(initialDelayString = "PT90S", fixedDelayString = "PT60S")
    public void checkSilentTrackers() {
        List<Silent> silent;
        try {
            silent = repo.newlySilent();
        } catch (RuntimeException e) {
            log.debug("[tracking] offline check skipped: {}", e.toString());
            return;
        }
        for (Silent s : silent) {
            repo.markOffline(s.id());
            boolean onOperation = !s.activeOperations().isEmpty();
            String name = s.label() == null ? s.deviceCode() : s.label() + " (" + s.deviceCode() + ")";
            String description = "Tracker " + name + " of " + s.institution() + " stopped reporting; last packet "
                    + s.lastSeenAt() + (onOperation ? ", while on operation " + String.join(", ", s.activeOperations()) : "")
                    + ".";
            siem.raise("TRACKER_OFFLINE", onOperation ? "HIGH" : "MEDIUM", null, s.institution(), description,
                    Map.of("device_code", s.deviceCode(), "last_seen_at", String.valueOf(s.lastSeenAt()),
                            "active_operations", s.activeOperations()));
            if (onOperation) {
                Set<String> targets = new LinkedHashSet<>();
                targets.add(s.institution());
                targets.addAll(repo.activeOperationInstitutions(s.id()));
                alerts.raiseTargeted(null, null, "HIGH", "GPS_TRACKER", "TRACKER OFFLINE — " + name, description,
                        List.copyOf(targets), true, null, OffsetDateTime.now());
            }
        }
    }

    @Scheduled(cron = "${ims.tracking.retention-cron:0 15 3 * * *}")
    public void purgeOldPositions() {
        if (retentionDays <= 0) {
            return;
        }
        Instant cutoff = Instant.now().minus(Duration.ofDays(retentionDays));
        int total = 0;
        int n;
        do {
            n = repo.purgePositionsBefore(cutoff, 5000);
            total += n;
        } while (n == 5000);
        if (total > 0) {
            log.info("[tracking] retention: deleted {} positions older than {} days", total, retentionDays);
        }
    }
}
