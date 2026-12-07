package rw.gov.ims.tracking;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;
import rw.gov.ims.tracking.TrackerPacket.Fix;
import rw.gov.ims.tracking.TrackingModels.Device;
import rw.gov.ims.tracking.TrackingModels.Officer;
import rw.gov.ims.tracking.TrackingModels.OperationTracker;
import rw.gov.ims.tracking.TrackingModels.Position;
import rw.gov.ims.tracking.TrackingModels.SosAlert;

import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** Plain JDBC over the tracker tables (20261208_gps_trackers.sql). */
@Repository
public class TrackingRepository {

    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    public TrackingRepository(JdbcTemplate jdbc, ObjectMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    // ------------------------------------------------------------------
    // Devices
    // ------------------------------------------------------------------

    private static final String DEVICE_SELECT = """
            SELECT d.id, d.device_code, d.label, d.kind, d.institution::text AS institution,
                   d.assigned_officer_id, u.full_name AS officer_name, u.badge_number AS officer_badge,
                   d.vehicle_plate, d.status, d.firmware, d.last_seen_at, d.last_fix_at, d.last_lat, d.last_lng,
                   d.last_speed_kmh, d.last_heading, d.last_battery_pct, d.last_rssi, d.last_satellites,
                   d.report_interval_s, d.offline_since, d.powered_off, d.created_at,
                   ARRAY(SELECT o.code_name FROM public.operation_trackers ot
                           JOIN public.operations o ON o.id = ot.operation_id
                          WHERE ot.device_id = d.id AND o.status = 'ACTIVE' ORDER BY o.code_name) AS active_ops
              FROM public.tracker_devices d
              LEFT JOIN public.users u ON u.id = d.assigned_officer_id
            """;

    private final RowMapper<Device> deviceMapper = (rs, i) -> new Device(
            uuid(rs, "id"), rs.getString("device_code"), rs.getString("label"), rs.getString("kind"),
            rs.getString("institution"), uuid(rs, "assigned_officer_id"), rs.getString("officer_name"),
            rs.getString("officer_badge"), rs.getString("vehicle_plate"), rs.getString("status"),
            rs.getString("firmware"), ts(rs, "last_seen_at"), ts(rs, "last_fix_at"), dbl(rs, "last_lat"),
            dbl(rs, "last_lng"), flt(rs, "last_speed_kmh"), flt(rs, "last_heading"), shrt(rs, "last_battery_pct"),
            shrt(rs, "last_rssi"), shrt(rs, "last_satellites"), intg(rs, "report_interval_s"),
            ts(rs, "offline_since"), rs.getBoolean("powered_off"), ts(rs, "created_at"),
            strings(rs.getArray("active_ops")));

    /** Devices of the given institutions, or of all when null. */
    public List<Device> devices(List<String> institutions) {
        if (institutions == null) {
            return jdbc.query(DEVICE_SELECT + " ORDER BY d.institution, d.device_code", deviceMapper);
        }
        if (institutions.isEmpty()) {
            return List.of();
        }
        return jdbc.query(DEVICE_SELECT + " WHERE d.institution::text = ANY (?::text[]) ORDER BY d.device_code",
                deviceMapper, "{" + String.join(",", institutions) + "}");
    }

    public Optional<Device> device(UUID id) {
        return jdbc.query(DEVICE_SELECT + " WHERE d.id = ?", deviceMapper, id).stream().findFirst();
    }

    public Optional<Device> deviceByCode(String code) {
        return jdbc.query(DEVICE_SELECT + " WHERE d.device_code = ?", deviceMapper, code).stream().findFirst();
    }

    /** Only the authenticator reads the secret hash, and only for an active device. */
    public Optional<String> activeSecretHash(String code) {
        return jdbc.query("SELECT secret_hash FROM public.tracker_devices WHERE device_code = ? AND status = 'ACTIVE'",
                (rs, i) -> rs.getString(1), code).stream().findFirst();
    }

    public boolean codeExists(String code) {
        Integer n = jdbc.queryForObject("SELECT count(*) FROM public.tracker_devices WHERE device_code = ?",
                Integer.class, code);
        return n != null && n > 0;
    }

    public void insertDevice(UUID id, String code, String label, String kind, String institution, UUID officerId,
                             String plate, String secretHash, UUID createdBy) {
        jdbc.update("""
                INSERT INTO public.tracker_devices (id, device_code, label, kind, institution, assigned_officer_id,
                    vehicle_plate, secret_hash, created_by)
                VALUES (?, ?, ?, ?, ?::institution_type, ?, ?, ?, ?)
                """, id, code, label, kind, institution, officerId, plate, secretHash, createdBy);
    }

    public void updateDevice(UUID id, String label, String kind, UUID officerId, String plate, String status) {
        jdbc.update("""
                UPDATE public.tracker_devices SET label = ?, kind = ?, assigned_officer_id = ?, vehicle_plate = ?,
                       status = ?, updated_at = NOW()
                 WHERE id = ?
                """, label, kind, officerId, plate, status, id);
    }

    public void setSecretHash(UUID id, String hash) {
        jdbc.update("UPDATE public.tracker_devices SET secret_hash = ?, updated_at = NOW() WHERE id = ?", hash, id);
    }

    /** The device reported in: it is online and not switched off. */
    public void touch(UUID id, Integer intervalS, Short battery, Short rssi, String firmware, boolean poweringOff) {
        jdbc.update("""
                UPDATE public.tracker_devices
                   SET last_seen_at = NOW(), offline_since = NULL, powered_off = ?,
                       report_interval_s = COALESCE(?, report_interval_s),
                       last_battery_pct = COALESCE(?, last_battery_pct), last_rssi = COALESCE(?, last_rssi),
                       firmware = COALESCE(?, firmware)
                 WHERE id = ?
                """, poweringOff, intervalS, battery, rssi, firmware, id);
    }

    /** Move the device's last fix forward, never backward (buffered fixes arrive late). */
    public void advanceLastFix(UUID id, Fix f) {
        jdbc.update("""
                UPDATE public.tracker_devices
                   SET last_fix_at = ?, last_lat = ?, last_lng = ?, last_speed_kmh = ?, last_heading = ?,
                       last_satellites = ?, last_battery_pct = COALESCE(?, last_battery_pct),
                       last_rssi = COALESCE(?, last_rssi)
                 WHERE id = ? AND (last_fix_at IS NULL OR last_fix_at < ?)
                """, at(f.recordedAt()), f.lat(), f.lng(), f.speedKmh(), f.heading(), f.satellites(),
                f.batteryPct(), f.rssi(), id, at(f.recordedAt()));
    }

    public void insertPositions(UUID deviceId, UUID officerId, List<Fix> fixes) {
        jdbc.batchUpdate("""
                INSERT INTO public.tracker_positions (device_id, officer_id, recorded_at, lat, lng, speed_kmh, heading,
                    satellites, hdop, battery_pct, rssi, buffered)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, fixes, 200, (ps, f) -> {
            ps.setObject(1, deviceId);
            ps.setObject(2, officerId);
            ps.setTimestamp(3, Timestamp.from(f.recordedAt()));
            ps.setDouble(4, f.lat());
            ps.setDouble(5, f.lng());
            ps.setObject(6, f.speedKmh());
            ps.setObject(7, f.heading());
            ps.setObject(8, f.satellites());
            ps.setObject(9, f.hdop());
            ps.setObject(10, f.batteryPct());
            ps.setObject(11, f.rssi());
            ps.setBoolean(12, f.buffered());
        });
    }

    public List<Position> track(UUID deviceId, Instant from, Instant to, int limit) {
        return jdbc.query("""
                SELECT recorded_at, lat, lng, speed_kmh, heading, battery_pct, officer_id, buffered
                  FROM public.tracker_positions
                 WHERE device_id = ? AND recorded_at BETWEEN ? AND ?
                 ORDER BY recorded_at LIMIT ?
                """, (rs, i) -> new Position(ts(rs, "recorded_at"), rs.getDouble("lat"), rs.getDouble("lng"),
                flt(rs, "speed_kmh"), flt(rs, "heading"), shrt(rs, "battery_pct"), uuid(rs, "officer_id"),
                rs.getBoolean("buffered")), deviceId, at(from), at(to), limit);
    }

    // ------------------------------------------------------------------
    // Operations and geofences
    // ------------------------------------------------------------------

    /** Is this device on an ACTIVE operation, or does it have an SOS open? Then it reports fast. */
    public boolean onDuty(UUID deviceId) {
        Boolean b = jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM public.operation_trackers ot JOIN public.operations o ON o.id = ot.operation_id
                                WHERE ot.device_id = ? AND o.status = 'ACTIVE')
                    OR EXISTS (SELECT 1 FROM public.tracker_sos s WHERE s.device_id = ? AND s.status <> 'RESOLVED')
                """, Boolean.class, deviceId, deviceId);
        return Boolean.TRUE.equals(b);
    }

    /** The geofence state of a device on each ACTIVE operation that has an area of interest. */
    public record Fence(UUID operationId, String codeName, String leadInstitution, List<String> partners,
                        boolean wasOutside, double distanceM) {
    }

    public List<Fence> fences(UUID deviceId, double lat, double lng) {
        return jdbc.query("""
                SELECT o.id, o.code_name, o.lead_institution::text AS lead, o.participating_institutions::text[] AS partners,
                       ot.outside_aoi,
                       ST_Distance(o.aoi::geography, ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography) AS dist
                  FROM public.operation_trackers ot JOIN public.operations o ON o.id = ot.operation_id
                 WHERE ot.device_id = ? AND o.status = 'ACTIVE' AND o.aoi IS NOT NULL
                """, (rs, i) -> new Fence(uuid(rs, "id"), rs.getString("code_name"), rs.getString("lead"),
                strings(rs.getArray("partners")), rs.getBoolean("outside_aoi"), rs.getDouble("dist")),
                lng, lat, deviceId);
    }

    public void setOutside(UUID operationId, UUID deviceId, boolean outside, boolean alerted) {
        jdbc.update("""
                UPDATE public.operation_trackers SET outside_aoi = ?,
                       last_geofence_alert_at = CASE WHEN ? THEN NOW() ELSE last_geofence_alert_at END
                 WHERE operation_id = ? AND device_id = ?
                """, outside, alerted, operationId, deviceId);
    }

    /** Institutions of the ACTIVE operations a device is on: who must hear about its SOS. */
    public List<String> activeOperationInstitutions(UUID deviceId) {
        return jdbc.query("""
                SELECT DISTINCT unnest(array_append(o.participating_institutions::text[], o.lead_institution::text))
                  FROM public.operation_trackers ot JOIN public.operations o ON o.id = ot.operation_id
                 WHERE ot.device_id = ? AND o.status = 'ACTIVE'
                """, (rs, i) -> rs.getString(1), deviceId);
    }

    public List<OperationTracker> operationTrackers(UUID operationId) {
        return jdbc.query(DEVICE_SELECT.replace("FROM public.tracker_devices d", """
                       , ot.outside_aoi, ot.assigned_at, ab.full_name AS assigned_by_name
                  FROM public.operation_trackers ot
                  JOIN public.tracker_devices d ON d.id = ot.device_id
                  LEFT JOIN public.users ab ON ab.id = ot.assigned_by""") + " WHERE ot.operation_id = ? ORDER BY d.device_code",
                (rs, i) -> new OperationTracker(deviceMapper.mapRow(rs, i), rs.getBoolean("outside_aoi"),
                        ts(rs, "assigned_at"), rs.getString("assigned_by_name")), operationId);
    }

    public void assign(UUID operationId, UUID deviceId, UUID by) {
        jdbc.update("""
                INSERT INTO public.operation_trackers (operation_id, device_id, assigned_by) VALUES (?, ?, ?)
                ON CONFLICT (operation_id, device_id) DO NOTHING
                """, operationId, deviceId, by);
    }

    public int unassign(UUID operationId, UUID deviceId) {
        return jdbc.update("DELETE FROM public.operation_trackers WHERE operation_id = ? AND device_id = ?",
                operationId, deviceId);
    }

    // ------------------------------------------------------------------
    // SOS
    // ------------------------------------------------------------------

    private static final String SOS_SELECT = """
            SELECT s.id, s.device_id, d.device_code, d.label, d.kind, d.institution::text AS institution,
                   s.officer_id, u.full_name AS officer_name, u.badge_number AS officer_badge, d.vehicle_plate,
                   s.lat, s.lng, s.battery_pct, s.triggered_at, s.received_at, s.status, s.nearby::text AS nearby,
                   ak.full_name AS ack_name, s.acknowledged_at, rv.full_name AS res_name, s.resolved_at, s.resolution
              FROM public.tracker_sos s
              JOIN public.tracker_devices d ON d.id = s.device_id
              LEFT JOIN public.users u ON u.id = s.officer_id
              LEFT JOIN public.users ak ON ak.id = s.acknowledged_by
              LEFT JOIN public.users rv ON rv.id = s.resolved_by
            """;

    private final RowMapper<SosAlert> sosMapper = (rs, i) -> new SosAlert(uuid(rs, "id"), uuid(rs, "device_id"),
            rs.getString("device_code"), rs.getString("label"), rs.getString("kind"), rs.getString("institution"),
            uuid(rs, "officer_id"), rs.getString("officer_name"), rs.getString("officer_badge"),
            rs.getString("vehicle_plate"), dbl(rs, "lat"), dbl(rs, "lng"), shrt(rs, "battery_pct"),
            ts(rs, "triggered_at"), ts(rs, "received_at"), rs.getString("status"), node(rs.getString("nearby")),
            rs.getString("ack_name"), ts(rs, "acknowledged_at"), rs.getString("res_name"), ts(rs, "resolved_at"),
            rs.getString("resolution"));

    /**
     * Record an SOS press. Returns the new id, or empty when this press was already
     * recorded (the device repeats it until acknowledged).
     */
    public Optional<UUID> insertSos(UUID deviceId, UUID officerId, String ref, Double lat, Double lng, Short battery,
                                    Instant triggeredAt) {
        UUID id = UUID.randomUUID();
        int n = jdbc.update("""
                INSERT INTO public.tracker_sos (id, device_id, officer_id, device_ref, lat, lng, battery_pct, triggered_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (device_id, device_ref) DO NOTHING
                """, id, deviceId, officerId, ref, lat, lng, battery, at(triggeredAt));
        return n == 1 ? Optional.of(id) : Optional.empty();
    }

    public void setSosAlert(UUID sosId, UUID alertId, JsonNode nearby) {
        jdbc.update("UPDATE public.tracker_sos SET alert_id = ?, nearby = ?::jsonb WHERE id = ?",
                alertId, nearby == null ? null : nearby.toString(), sosId);
    }

    public Optional<SosAlert> sos(UUID id) {
        return jdbc.query(SOS_SELECT + " WHERE s.id = ?", sosMapper, id).stream().findFirst();
    }

    public List<SosAlert> sosList(List<String> institutions, boolean openOnly, int limit) {
        String where = openOnly ? " WHERE s.status <> 'RESOLVED'" : " WHERE TRUE";
        if (institutions != null) {
            if (institutions.isEmpty()) {
                return List.of();
            }
            return jdbc.query(SOS_SELECT + where + " AND d.institution::text = ANY (?::text[]) ORDER BY s.triggered_at DESC LIMIT ?",
                    sosMapper, "{" + String.join(",", institutions) + "}", limit);
        }
        return jdbc.query(SOS_SELECT + where + " ORDER BY s.triggered_at DESC LIMIT ?", sosMapper, limit);
    }

    /** Open SOS alerts on devices committed to an ACTIVE operation the institution is in. */
    public List<SosAlert> sosOnSharedOperations(String institution) {
        return jdbc.query(SOS_SELECT + """
                 WHERE s.status <> 'RESOLVED' AND EXISTS (
                     SELECT 1 FROM public.operation_trackers ot JOIN public.operations o ON o.id = ot.operation_id
                      WHERE ot.device_id = s.device_id AND o.status = 'ACTIVE'
                        AND (o.lead_institution::text = ? OR ? = ANY (o.participating_institutions::text[])))
                 ORDER BY s.triggered_at DESC
                """, sosMapper, institution, institution);
    }

    public int acknowledgeSos(UUID id, UUID by) {
        return jdbc.update("""
                UPDATE public.tracker_sos SET status = 'ACKNOWLEDGED', acknowledged_by = ?, acknowledged_at = NOW()
                 WHERE id = ? AND status = 'OPEN'
                """, by, id);
    }

    public int resolveSos(UUID id, UUID by, String resolution) {
        return jdbc.update("""
                UPDATE public.tracker_sos SET status = 'RESOLVED', resolved_by = ?, resolved_at = NOW(), resolution = ?,
                       acknowledged_by = COALESCE(acknowledged_by, ?), acknowledged_at = COALESCE(acknowledged_at, NOW())
                 WHERE id = ? AND status <> 'RESOLVED'
                """, by, resolution, by, id);
    }

    public record Nearby(String deviceCode, String label, String kind, String institution, String officerName,
                         double distanceM) {
    }

    /** Other active trackers with a recent fix within {@code radiusM}: the units an SOS goes to. */
    public List<Nearby> nearby(UUID excludeDeviceId, double lat, double lng, double radiusM, int limit) {
        return jdbc.query("""
                SELECT d.device_code, d.label, d.kind, d.institution::text AS institution, u.full_name,
                       ST_Distance(ST_SetSRID(ST_MakePoint(d.last_lng, d.last_lat), 4326)::geography,
                                   ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography) AS dist
                  FROM public.tracker_devices d LEFT JOIN public.users u ON u.id = d.assigned_officer_id
                 WHERE d.id <> ? AND d.status = 'ACTIVE' AND d.offline_since IS NULL AND NOT d.powered_off
                   AND d.last_fix_at > NOW() - INTERVAL '10 minutes'
                   AND ST_DWithin(ST_SetSRID(ST_MakePoint(d.last_lng, d.last_lat), 4326)::geography,
                                  ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography, ?)
                 ORDER BY dist LIMIT ?
                """, (rs, i) -> new Nearby(rs.getString("device_code"), rs.getString("label"), rs.getString("kind"),
                rs.getString("institution"), rs.getString("full_name"), rs.getDouble("dist")),
                lng, lat, excludeDeviceId, lng, lat, radiusM, limit);
    }

    // ------------------------------------------------------------------
    // Health and retention
    // ------------------------------------------------------------------

    public record Silent(UUID id, String deviceCode, String label, String institution, OffsetDateTime lastSeenAt,
                         List<String> activeOperations) {
    }

    /**
     * Active devices that stopped reporting without saying they were switched off:
     * silent for three intervals, and never less than two minutes.
     */
    public List<Silent> newlySilent() {
        return jdbc.query("""
                SELECT d.id, d.device_code, d.label, d.institution::text AS institution, d.last_seen_at,
                       ARRAY(SELECT o.code_name FROM public.operation_trackers ot JOIN public.operations o
                               ON o.id = ot.operation_id WHERE ot.device_id = d.id AND o.status = 'ACTIVE') AS ops
                  FROM public.tracker_devices d
                 WHERE d.status = 'ACTIVE' AND d.offline_since IS NULL AND NOT d.powered_off
                   AND d.last_seen_at IS NOT NULL
                   AND d.last_seen_at < NOW() - make_interval(secs => GREATEST(120, 3 * COALESCE(d.report_interval_s, 300)))
                """, (rs, i) -> new Silent(uuid(rs, "id"), rs.getString("device_code"), rs.getString("label"),
                rs.getString("institution"), ts(rs, "last_seen_at"), strings(rs.getArray("ops"))));
    }

    public void markOffline(UUID id) {
        jdbc.update("UPDATE public.tracker_devices SET offline_since = NOW() WHERE id = ? AND offline_since IS NULL", id);
    }

    public int purgePositionsBefore(Instant cutoff, int batch) {
        return jdbc.update("""
                DELETE FROM public.tracker_positions WHERE id IN (
                    SELECT id FROM public.tracker_positions WHERE recorded_at < ? LIMIT ?)
                """, at(cutoff), batch);
    }

    // ------------------------------------------------------------------
    // People
    // ------------------------------------------------------------------

    /** Active officers of one institution, for assigning a tracker. */
    public List<Officer> officers(String institution, String query, int limit) {
        String q = "%" + (query == null ? "" : query.trim()).replace("\\", "\\\\").replace("%", "\\%")
                .replace("_", "\\_") + "%";
        return jdbc.query("""
                SELECT id, full_name, badge_number, role::text AS role FROM public.users
                 WHERE active AND NOT COALESCE(locked, FALSE) AND institution::text = ?
                   AND (full_name ILIKE ? OR badge_number ILIKE ?)
                 ORDER BY full_name LIMIT ?
                """, (rs, i) -> new Officer(uuid(rs, "id"), rs.getString("full_name"), rs.getString("badge_number"),
                rs.getString("role")), institution, q, q, limit);
    }

    public Optional<String> officerInstitution(UUID userId) {
        return jdbc.query("SELECT institution::text FROM public.users WHERE id = ? AND active",
                (rs, i) -> rs.getString(1), userId).stream().findFirst();
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    private static OffsetDateTime at(Instant i) {
        return i == null ? null : OffsetDateTime.ofInstant(i, java.time.ZoneOffset.UTC);
    }

    private static UUID uuid(ResultSet rs, String col) throws SQLException {
        return rs.getObject(col, UUID.class);
    }

    private static OffsetDateTime ts(ResultSet rs, String col) throws SQLException {
        return rs.getObject(col, OffsetDateTime.class);
    }

    private static Double dbl(ResultSet rs, String col) throws SQLException {
        double v = rs.getDouble(col);
        return rs.wasNull() ? null : v;
    }

    private static Float flt(ResultSet rs, String col) throws SQLException {
        float v = rs.getFloat(col);
        return rs.wasNull() ? null : v;
    }

    private static Short shrt(ResultSet rs, String col) throws SQLException {
        short v = rs.getShort(col);
        return rs.wasNull() ? null : v;
    }

    private static Integer intg(ResultSet rs, String col) throws SQLException {
        int v = rs.getInt(col);
        return rs.wasNull() ? null : v;
    }

    private static List<String> strings(Array array) throws SQLException {
        if (array == null) {
            return List.of();
        }
        return Arrays.stream((Object[]) array.getArray()).map(String::valueOf).toList();
    }

    private JsonNode node(String text) {
        if (text == null) {
            return null;
        }
        try {
            return json.readTree(text);
        } catch (JsonProcessingException e) {
            return null;
        }
    }
}
