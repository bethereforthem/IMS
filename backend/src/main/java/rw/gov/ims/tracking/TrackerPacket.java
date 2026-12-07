package rw.gov.ims.tracking;

import com.fasterxml.jackson.databind.JsonNode;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The wire protocol between a SENTINEL field tracker and the platform, and the
 * validation of everything a device sends. Pure functions: no I/O, so every rule
 * is unit-tested.
 *
 * <h2>Topics</h2>
 * <pre>
 *   device → platform   sentinel/trk/{code}/pos     one position, or {"batch":[...]} of buffered ones
 *                       sentinel/trk/{code}/sos     SOS button pressed (repeated until acknowledged)
 *                       sentinel/trk/{code}/status  heartbeat: battery, signal, firmware, power-off
 *   platform → device   sentinel/trk/{code}/ack     {"sos":"ref"} SOS received; later {"sos":"ref","state":"ACKNOWLEDGED"}
 *                       sentinel/trk/{code}/cmd     {"interval":30} reporting interval in seconds
 * </pre>
 *
 * <h2>Position fields</h2>
 * {@code ts} UTC epoch seconds from the GPS fix, {@code lat}/{@code lng} degrees,
 * {@code spd} km/h, {@code hdg} degrees, {@code sat} satellites, {@code hdop},
 * {@code bat} battery %, {@code rssi} dBm, {@code buf} 1 when the fix was stored
 * while out of coverage, {@code int} the interval the device is currently using.
 * The firmware in {@code firmware/sentinel-tracker} is the reference sender.
 */
public final class TrackerPacket {

    private TrackerPacket() {
    }

    public static final String PREFIX = "sentinel/trk/";
    public static final Pattern DEVICE_CODE = Pattern.compile("^TRK-[A-Z0-9]{4,12}$");
    private static final Pattern TOPIC = Pattern.compile("^sentinel/trk/(TRK-[A-Z0-9]{4,12})/(pos|sos|status|ack|cmd)$");

    /** Buffered fixes older than this are dropped: they are no longer operationally useful. */
    static final Duration MAX_BUFFER_AGE = Duration.ofDays(7);
    /** A device clock this far ahead of the server is wrong. */
    static final Duration MAX_CLOCK_AHEAD = Duration.ofMinutes(2);
    static final int MAX_BATCH = 120;

    public enum Kind { POS, SOS, STATUS, ACK, CMD }

    public record Address(String deviceCode, Kind kind) {
    }

    /** Parse a topic; empty for anything outside the tracker namespace. */
    public static Optional<Address> parseTopic(String topic) {
        if (topic == null) {
            return Optional.empty();
        }
        Matcher m = TOPIC.matcher(topic);
        if (!m.matches()) {
            return Optional.empty();
        }
        return Optional.of(new Address(m.group(1), Kind.valueOf(m.group(2).toUpperCase())));
    }

    public static String topic(String deviceCode, Kind kind) {
        return PREFIX + deviceCode + "/" + kind.name().toLowerCase();
    }

    /** May this device publish to this topic? Only its own uplink topics. */
    public static boolean canPublish(String topic, String deviceCode) {
        return parseTopic(topic)
                .filter(a -> a.deviceCode().equals(deviceCode))
                .map(a -> a.kind() == Kind.POS || a.kind() == Kind.SOS || a.kind() == Kind.STATUS)
                .orElse(false);
    }

    /** May this device subscribe to this topic? Only its own downlink topics, never a wildcard. */
    public static boolean canSubscribe(String topic, String deviceCode) {
        return parseTopic(topic)
                .filter(a -> a.deviceCode().equals(deviceCode))
                .map(a -> a.kind() == Kind.ACK || a.kind() == Kind.CMD)
                .orElse(false);
    }

    // ------------------------------------------------------------------
    // Positions
    // ------------------------------------------------------------------

    public record Fix(Instant recordedAt, double lat, double lng, Float speedKmh, Float heading,
                      Short satellites, Float hdop, Short batteryPct, Short rssi, boolean buffered) {
    }

    /** What a position message carried: the valid fixes, how many were dropped, and the device's interval. */
    public record Positions(List<Fix> fixes, int rejected, Integer intervalS) {
    }

    public static Positions positions(JsonNode body, Instant now) {
        List<JsonNode> items = new ArrayList<>();
        if (body != null && body.has("batch") && body.get("batch").isArray()) {
            body.get("batch").forEach(items::add);
        } else if (body != null && body.isArray()) {
            body.forEach(items::add);
        } else if (body != null && body.isObject()) {
            items.add(body);
        }
        List<Fix> fixes = new ArrayList<>();
        int rejected = Math.max(0, items.size() - MAX_BATCH);
        Integer interval = null;
        for (JsonNode n : items.subList(0, Math.min(items.size(), MAX_BATCH))) {
            Optional<Fix> f = fix(n, now);
            if (f.isPresent()) {
                fixes.add(f.get());
            } else {
                rejected++;
            }
            if (interval == null) {
                interval = intOrNull(n, "int", 5, 3600);
            }
        }
        return new Positions(fixes, rejected, interval);
    }

    static Optional<Fix> fix(JsonNode n, Instant now) {
        if (n == null || !n.isObject()) {
            return Optional.empty();
        }
        Double lat = num(n, "lat");
        Double lng = num(n, "lng");
        if (!validCoordinate(lat, lng)) {
            return Optional.empty();
        }
        boolean buffered = n.path("buf").asInt(0) == 1 || n.path("buf").asBoolean(false);
        Instant at = timestamp(n, now);
        if (at == null) {
            // A live fix with a broken clock still says where the officer is now;
            // a buffered one without a usable time says nothing useful.
            if (buffered) {
                return Optional.empty();
            }
            at = now;
        }
        return Optional.of(new Fix(at, lat, lng,
                floatOrNull(n, "spd", 0, 400), floatOrNull(n, "hdg", 0, 360),
                shortOrNull(n, "sat", 0, 64), floatOrNull(n, "hdop", 0, 100),
                shortOrNull(n, "bat", 0, 100), shortOrNull(n, "rssi", -150, 0), buffered));
    }

    /** A real fix: in range, finite, and not the 0,0 a GPS module reports before it has one. */
    static boolean validCoordinate(Double lat, Double lng) {
        if (lat == null || lng == null || !Double.isFinite(lat) || !Double.isFinite(lng)) {
            return false;
        }
        if (Math.abs(lat) > 90 || Math.abs(lng) > 180) {
            return false;
        }
        return !(Math.abs(lat) < 1e-6 && Math.abs(lng) < 1e-6);
    }

    /** The fix time if it is plausible, else null. */
    static Instant timestamp(JsonNode n, Instant now) {
        if (!n.has("ts") || !n.get("ts").canConvertToLong()) {
            return null;
        }
        long ts = n.get("ts").asLong();
        if (ts <= 0) {
            return null;
        }
        Instant at = Instant.ofEpochSecond(ts);
        if (at.isAfter(now.plus(MAX_CLOCK_AHEAD)) || at.isBefore(now.minus(MAX_BUFFER_AGE))) {
            return null;
        }
        return at;
    }

    // ------------------------------------------------------------------
    // SOS and status
    // ------------------------------------------------------------------

    public record Sos(String ref, Instant triggeredAt, Double lat, Double lng, Short batteryPct) {
    }

    private static final Pattern REF = Pattern.compile("^[A-Za-z0-9_-]{1,40}$");

    /** An SOS is always accepted, position or not: it must never be lost to validation. */
    public static Sos sos(JsonNode n, Instant now) {
        String ref = n == null ? null : n.path("ref").asText(null);
        if (ref == null || !REF.matcher(ref).matches()) {
            // Without a reference repeats cannot be de-duplicated; key on the second instead.
            ref = "t" + now.getEpochSecond();
        }
        Instant at = n == null ? null : timestamp(n, now);
        Double lat = n == null ? null : num(n, "lat");
        Double lng = n == null ? null : num(n, "lng");
        if (!validCoordinate(lat, lng)) {
            lat = null;
            lng = null;
        }
        return new Sos(ref, at == null ? now : at, lat, lng, n == null ? null : shortOrNull(n, "bat", 0, 100));
    }

    public record Status(Short batteryPct, Short rssi, String firmware, Integer intervalS, boolean poweringOff) {
    }

    private static final Pattern FIRMWARE = Pattern.compile("^[A-Za-z0-9._+-]{1,32}$");

    public static Status status(JsonNode n) {
        if (n == null || !n.isObject()) {
            return new Status(null, null, null, null, false);
        }
        String fw = n.path("fw").asText(null);
        return new Status(shortOrNull(n, "bat", 0, 100), shortOrNull(n, "rssi", -150, 0),
                fw != null && FIRMWARE.matcher(fw).matches() ? fw : null,
                intOrNull(n, "int", 5, 3600), "off".equalsIgnoreCase(n.path("pwr").asText("")));
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    private static Double num(JsonNode n, String field) {
        JsonNode v = n.get(field);
        return v != null && v.isNumber() ? v.asDouble() : null;
    }

    private static Float floatOrNull(JsonNode n, String field, double min, double max) {
        Double v = num(n, field);
        return v == null || !Double.isFinite(v) || v < min || v > max ? null : v.floatValue();
    }

    private static Short shortOrNull(JsonNode n, String field, int min, int max) {
        Double v = num(n, field);
        return v == null || !Double.isFinite(v) || v < min || v > max ? null : (short) Math.round(v);
    }

    private static Integer intOrNull(JsonNode n, String field, int min, int max) {
        Double v = num(n, field);
        return v == null || !Double.isFinite(v) || v < min || v > max ? null : (int) Math.round(v);
    }
}
