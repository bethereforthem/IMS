package rw.gov.ims.tracking;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.service.AlertRaiser;
import rw.gov.ims.tracking.TrackerPacket.Fix;
import rw.gov.ims.tracking.TrackerPacket.Kind;
import rw.gov.ims.tracking.TrackerPacket.Positions;
import rw.gov.ims.tracking.TrackingModels.Device;
import rw.gov.ims.tracking.TrackingRepository.Fence;
import rw.gov.ims.tracking.TrackingRepository.Nearby;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/**
 * Turns what a tracker publishes into records and alerts.
 *
 * <ul>
 *   <li><b>Positions</b> are stored with the officer who carried the device at the
 *       time, and move the device's last known fix forward.</li>
 *   <li><b>Geofence</b>: a device on an ACTIVE operation that moves further than the
 *       tolerance outside the operation's area of interest raises one alert on the
 *       way out (not one per fix), and clears when it comes back.</li>
 *   <li><b>SOS</b> raises a CRITICAL alert to the device's institution, the
 *       institutions of any operation it is on, and those of the nearest units. The
 *       device repeats an SOS until it is received; repeats are de-duplicated.</li>
 *   <li>The device is told to report every {@code ops} seconds while on an active
 *       operation or an open SOS, and every {@code standby} seconds otherwise.</li>
 * </ul>
 * Replies for the device are returned, not sent, so this class has no dependency
 * on the broker and is testable without one.
 */
@Service
public class TrackerIngestService {

    private static final Logger log = LoggerFactory.getLogger(TrackerIngestService.class);

    /** A message for a device. */
    public record Outbound(String topic, String payload) {
    }

    private final TrackingRepository repo;
    private final AlertRaiser alerts;
    private final ObjectMapper json;
    private final int opsIntervalS;
    private final int standbyIntervalS;
    private final double geofenceToleranceM;
    private final double sosRadiusM;

    public TrackerIngestService(TrackingRepository repo, AlertRaiser alerts, ObjectMapper json,
                                @Value("${ims.tracking.interval.operations-s:30}") int opsIntervalS,
                                @Value("${ims.tracking.interval.standby-s:300}") int standbyIntervalS,
                                @Value("${ims.tracking.geofence-tolerance-m:50}") double geofenceToleranceM,
                                @Value("${ims.tracking.sos-radius-m:3000}") double sosRadiusM) {
        this.repo = repo;
        this.alerts = alerts;
        this.json = json;
        this.opsIntervalS = opsIntervalS;
        this.standbyIntervalS = standbyIntervalS;
        this.geofenceToleranceM = geofenceToleranceM;
        this.sosRadiusM = sosRadiusM;
    }

    // ------------------------------------------------------------------
    // Positions
    // ------------------------------------------------------------------

    @Transactional
    public List<Outbound> onPosition(String code, JsonNode body) {
        Device device = activeDevice(code).orElse(null);
        if (device == null) {
            return List.of();
        }
        Instant now = Instant.now();
        Positions p = TrackerPacket.positions(body, now);
        if (p.rejected() > 0) {
            log.debug("[tracking] {} sent {} unusable fixes", code, p.rejected());
        }
        repo.touch(device.id(), p.intervalS(), null, null, null, false);
        if (p.fixes().isEmpty()) {
            return intervalCommand(device, p.intervalS());
        }
        repo.insertPositions(device.id(), device.assignedOfficerId(), p.fixes());
        Fix latest = p.fixes().stream().max(Comparator.comparing(Fix::recordedAt)).orElseThrow();
        repo.advanceLastFix(device.id(), latest);
        checkGeofences(device, latest);
        return intervalCommand(device, p.intervalS());
    }

    /** Alert on the way out of an operation's area, clear on the way back in. */
    private void checkGeofences(Device device, Fix fix) {
        for (Fence f : repo.fences(device.id(), fix.lat(), fix.lng())) {
            boolean outside = f.distanceM() > geofenceToleranceM;
            if (outside && !f.wasOutside()) {
                repo.setOutside(f.operationId(), device.id(), true, true);
                alerts.raiseTargeted(null, null, "HIGH", "GPS_TRACKER",
                        "GEOFENCE — " + who(device) + " left the area of " + f.codeName(),
                        who(device) + " (" + device.deviceCode() + ") is " + Math.round(f.distanceM())
                                + " m outside the area of interest of operation " + f.codeName() + " at "
                                + coords(fix.lat(), fix.lng()) + ".",
                        institutions(device.institution(), f.leadInstitution(), f.partners(), List.of()),
                        true, null, OffsetDateTime.now());
            } else if (!outside && f.wasOutside() && f.distanceM() == 0) {
                repo.setOutside(f.operationId(), device.id(), false, false);
            }
        }
    }

    // ------------------------------------------------------------------
    // SOS
    // ------------------------------------------------------------------

    @Transactional
    public List<Outbound> onSos(String code, JsonNode body) {
        Device device = activeDevice(code).orElse(null);
        if (device == null) {
            return List.of();
        }
        Instant now = Instant.now();
        TrackerPacket.Sos sos = TrackerPacket.sos(body, now);
        repo.touch(device.id(), null, sos.batteryPct(), null, null, false);

        // An SOS without its own fix uses the device's last one: a stale position
        // beats none when someone is asking for help.
        Double lat = sos.lat() != null ? sos.lat() : device.lastLat();
        Double lng = sos.lng() != null ? sos.lng() : device.lastLng();
        if (sos.lat() != null) {
            Fix fix = new Fix(sos.triggeredAt(), sos.lat(), sos.lng(), null, null, null, null, sos.batteryPct(),
                    null, false);
            repo.insertPositions(device.id(), device.assignedOfficerId(), List.of(fix));
            repo.advanceLastFix(device.id(), fix);
        }

        Optional<UUID> created = repo.insertSos(device.id(), device.assignedOfficerId(), sos.ref(), lat, lng,
                sos.batteryPct(), sos.triggeredAt());
        if (created.isPresent()) {
            raiseSosAlert(created.get(), device, lat, lng, sos);
        }
        List<Outbound> out = new ArrayList<>();
        // Received: the device stops repeating. Acknowledgement by a commander comes later.
        out.add(new Outbound(TrackerPacket.topic(code, Kind.ACK), "{\"sos\":\"" + sos.ref() + "\",\"state\":\"RECEIVED\"}"));
        out.add(new Outbound(TrackerPacket.topic(code, Kind.CMD), "{\"interval\":" + opsIntervalS + "}"));
        return out;
    }

    private void raiseSosAlert(UUID sosId, Device device, Double lat, Double lng, TrackerPacket.Sos sos) {
        List<Nearby> nearby = lat == null ? List.of() : repo.nearby(device.id(), lat, lng, sosRadiusM, 5);
        ArrayNode nearbyJson = json.createArrayNode();
        StringBuilder units = new StringBuilder();
        for (Nearby n : nearby) {
            nearbyJson.addObject().put("device_code", n.deviceCode()).put("label", n.label()).put("kind", n.kind())
                    .put("institution", n.institution()).put("officer_name", n.officerName())
                    .put("distance_m", Math.round(n.distanceM()));
            units.append(units.isEmpty() ? "" : "; ").append(nz(n.label(), n.deviceCode()))
                    .append(" (").append(n.institution()).append(", ").append(Math.round(n.distanceM())).append(" m)");
        }
        String where = lat == null ? "position unknown" : coords(lat, lng);
        String message = "SOS pressed on " + device.deviceCode() + " — " + who(device) + ", " + device.institution()
                + ". Location: " + where + (sos.batteryPct() == null ? "" : ". Battery " + sos.batteryPct() + "%")
                + ". " + (nearby.isEmpty() ? "No other unit within " + Math.round(sosRadiusM / 1000) + " km."
                : "Nearest units: " + units + ".");
        List<String> targets = institutions(device.institution(), null,
                repo.activeOperationInstitutions(device.id()), nearby.stream().map(Nearby::institution).toList());
        UUID alertId = alerts.raiseTargeted(null, null, "CRITICAL", "GPS_TRACKER",
                "SOS — " + who(device), message, targets, true, null, OffsetDateTime.now());
        repo.setSosAlert(sosId, alertId, nearbyJson);
        log.warn("[tracking] SOS from {} ({}) at {}", device.deviceCode(), who(device), where);
    }

    // ------------------------------------------------------------------
    // Status
    // ------------------------------------------------------------------

    @Transactional
    public List<Outbound> onStatus(String code, JsonNode body) {
        Device device = activeDevice(code).orElse(null);
        if (device == null) {
            return List.of();
        }
        TrackerPacket.Status s = TrackerPacket.status(body);
        repo.touch(device.id(), s.intervalS(), s.batteryPct(), s.rssi(), s.firmware(), s.poweringOff());
        return s.poweringOff() ? List.of() : intervalCommand(device, s.intervalS());
    }

    // ------------------------------------------------------------------
    // Internals
    // ------------------------------------------------------------------

    private Optional<Device> activeDevice(String code) {
        return repo.deviceByCode(code).filter(d -> "ACTIVE".equals(d.status()));
    }

    /** Tell the device its interval only when it is using the wrong one. */
    private List<Outbound> intervalCommand(Device device, Integer reported) {
        int wanted = desiredInterval(device.id());
        if (reported != null && reported == wanted) {
            return List.of();
        }
        return List.of(new Outbound(TrackerPacket.topic(device.deviceCode(), Kind.CMD), "{\"interval\":" + wanted + "}"));
    }

    public int desiredInterval(UUID deviceId) {
        return repo.onDuty(deviceId) ? opsIntervalS : standbyIntervalS;
    }

    static List<String> institutions(String device, String lead, List<String> more, List<String> nearby) {
        Set<String> out = new LinkedHashSet<>();
        out.add(device);
        if (lead != null) {
            out.add(lead);
        }
        out.addAll(more);
        out.addAll(nearby);
        out.remove(null);
        return List.copyOf(out);
    }

    private static String who(Device d) {
        if (d.assignedOfficerName() != null) {
            return d.assignedOfficerName() + (d.assignedOfficerBadge() == null ? "" : " (" + d.assignedOfficerBadge() + ")");
        }
        if (d.vehiclePlate() != null) {
            return "vehicle " + d.vehiclePlate();
        }
        return nz(d.label(), d.deviceCode());
    }

    private static String coords(double lat, double lng) {
        return String.format(Locale.ROOT, "%.5f, %.5f", lat, lng);
    }

    private static String nz(String a, String b) {
        return a == null || a.isBlank() ? b : a;
    }
}
