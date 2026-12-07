package rw.gov.ims.tracking;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.JsonNode;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/** Request and response shapes for field trackers. Snake-case on the wire, like every other endpoint. */
public final class TrackingModels {

    private TrackingModels() {
    }

    /** A tracker and its last known state. Never carries the secret or its hash. */
    public record Device(
            UUID id,
            @JsonProperty("device_code") String deviceCode,
            String label,
            String kind,
            String institution,
            @JsonProperty("assigned_officer_id") UUID assignedOfficerId,
            @JsonProperty("assigned_officer_name") String assignedOfficerName,
            @JsonProperty("assigned_officer_badge") String assignedOfficerBadge,
            @JsonProperty("vehicle_plate") String vehiclePlate,
            String status,
            String firmware,
            @JsonProperty("last_seen_at") OffsetDateTime lastSeenAt,
            @JsonProperty("last_fix_at") OffsetDateTime lastFixAt,
            @JsonProperty("last_lat") Double lastLat,
            @JsonProperty("last_lng") Double lastLng,
            @JsonProperty("last_speed_kmh") Float lastSpeedKmh,
            @JsonProperty("last_heading") Float lastHeading,
            @JsonProperty("last_battery_pct") Short lastBatteryPct,
            @JsonProperty("last_rssi") Short lastRssi,
            @JsonProperty("last_satellites") Short lastSatellites,
            @JsonProperty("report_interval_s") Integer reportIntervalS,
            @JsonProperty("offline_since") OffsetDateTime offlineSince,
            @JsonProperty("powered_off") boolean poweredOff,
            @JsonProperty("created_at") OffsetDateTime createdAt,
            /* Codes of the ACTIVE operations this tracker is committed to. */
            @JsonProperty("active_operations") List<String> activeOperations) {
    }

    /** Returned once at registration or secret rotation: the server keeps only a hash. */
    public record Provisioned(Device device, String secret, Broker broker) {
    }

    /** Where a device connects. */
    public record Broker(
            boolean running,
            String host,
            @JsonProperty("tls_port") Integer tlsPort,
            @JsonProperty("connected_devices") int connectedDevices,
            /* The broker certificate's SHA-256 fingerprint, for pinning on the device. */
            @JsonProperty("certificate_sha256") String certificateSha256) {
    }

    public record Position(
            @JsonProperty("recorded_at") OffsetDateTime recordedAt,
            double lat,
            double lng,
            @JsonProperty("speed_kmh") Float speedKmh,
            Float heading,
            @JsonProperty("battery_pct") Short batteryPct,
            @JsonProperty("officer_id") UUID officerId,
            boolean buffered) {
    }

    public record Track(Device device, List<Position> positions, boolean truncated) {
    }

    public record SosAlert(
            UUID id,
            @JsonProperty("device_id") UUID deviceId,
            @JsonProperty("device_code") String deviceCode,
            @JsonProperty("device_label") String deviceLabel,
            @JsonProperty("device_kind") String deviceKind,
            String institution,
            @JsonProperty("officer_id") UUID officerId,
            @JsonProperty("officer_name") String officerName,
            @JsonProperty("officer_badge") String officerBadge,
            @JsonProperty("vehicle_plate") String vehiclePlate,
            Double lat,
            Double lng,
            @JsonProperty("battery_pct") Short batteryPct,
            @JsonProperty("triggered_at") OffsetDateTime triggeredAt,
            @JsonProperty("received_at") OffsetDateTime receivedAt,
            String status,
            JsonNode nearby,
            @JsonProperty("acknowledged_by_name") String acknowledgedByName,
            @JsonProperty("acknowledged_at") OffsetDateTime acknowledgedAt,
            @JsonProperty("resolved_by_name") String resolvedByName,
            @JsonProperty("resolved_at") OffsetDateTime resolvedAt,
            String resolution) {
    }

    /** The live picture: every tracker the caller may see, and the SOS alerts still open. */
    public record Live(List<Device> devices, List<SosAlert> sos,
                       @JsonProperty("server_time") OffsetDateTime serverTime) {
    }

    /** A tracker on an operation, with its geofence state. */
    public record OperationTracker(Device device,
                                   @JsonProperty("outside_aoi") boolean outsideAoi,
                                   @JsonProperty("assigned_at") OffsetDateTime assignedAt,
                                   @JsonProperty("assigned_by_name") String assignedByName) {
    }

    public record OperationTrackers(List<OperationTracker> trackers,
                                    /* Devices the caller may add: their institution's, active, not yet on it. */
                                    List<Device> assignable,
                                    @JsonProperty("can_assign") boolean canAssign) {
    }

    public record Officer(UUID id, @JsonProperty("full_name") String fullName,
                          @JsonProperty("badge_number") String badgeNumber, String role) {
    }

    // ------------------------------------------------------------------
    // Requests
    // ------------------------------------------------------------------

    public record RegisterRequest(
            @JsonProperty("device_code") String deviceCode,
            String label,
            String kind,
            @JsonProperty("assigned_officer_id") UUID assignedOfficerId,
            @JsonProperty("vehicle_plate") String vehiclePlate) {
    }

    /** Fields present change; {@code clear_officer} unassigns. */
    public record UpdateRequest(
            String label,
            String kind,
            @JsonProperty("assigned_officer_id") UUID assignedOfficerId,
            @JsonProperty("clear_officer") Boolean clearOfficer,
            @JsonProperty("vehicle_plate") String vehiclePlate,
            String status) {
    }

    public record ResolveRequest(String resolution) {
    }

    public record AssignRequest(@JsonProperty("device_id") UUID deviceId) {
    }
}
