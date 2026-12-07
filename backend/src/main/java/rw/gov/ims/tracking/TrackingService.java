package rw.gov.ims.tracking;

import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.operations.OperationAccess;
import rw.gov.ims.operations.OperationAccess.OpView;
import rw.gov.ims.operations.OperationRepository;
import rw.gov.ims.operations.OperationService;
import rw.gov.ims.operations.OpsModels.Operation;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.AuditService;
import rw.gov.ims.tracking.TrackerIngestService.Outbound;
import rw.gov.ims.tracking.TrackerPacket.Kind;
import rw.gov.ims.tracking.TrackingModels.AssignRequest;
import rw.gov.ims.tracking.TrackingModels.Device;
import rw.gov.ims.tracking.TrackingModels.Live;
import rw.gov.ims.tracking.TrackingModels.Officer;
import rw.gov.ims.tracking.TrackingModels.OperationTrackers;
import rw.gov.ims.tracking.TrackingModels.Provisioned;
import rw.gov.ims.tracking.TrackingModels.RegisterRequest;
import rw.gov.ims.tracking.TrackingModels.SosAlert;
import rw.gov.ims.tracking.TrackingModels.Track;
import rw.gov.ims.tracking.TrackingModels.UpdateRequest;

import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Base64;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/**
 * Field trackers for the dashboard: the live picture, device registration and
 * assignment, track history, SOS handling, and trackers on operations. Every
 * change and every track-history read is audited under {@code TRACKER_*}.
 */
@Service
public class TrackingService {

    private static final char[] CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789".toCharArray();
    private static final Set<String> KINDS = Set.of("OFFICER", "VEHICLE");
    private static final Duration MAX_TRACK_WINDOW = Duration.ofDays(7);
    private static final int MAX_TRACK_POINTS = 5000;

    private final TrackingRepository repo;
    private final MqttBroker broker;
    private final TrackerIngestService ingest;
    private final OperationRepository operations;
    private final OperationService operationService;
    private final AuditService audit;
    private final PasswordEncoder encoder;
    private final SecureRandom random = new SecureRandom();

    public TrackingService(TrackingRepository repo, MqttBroker broker, TrackerIngestService ingest,
                           OperationRepository operations, OperationService operationService, AuditService audit,
                           PasswordEncoder encoder) {
        this.repo = repo;
        this.broker = broker;
        this.ingest = ingest;
        this.operations = operations;
        this.operationService = operationService;
        this.audit = audit;
        this.encoder = encoder;
    }

    // ------------------------------------------------------------------
    // The live picture
    // ------------------------------------------------------------------

    /** Null means every institution. */
    private static List<String> visibleInstitutions(AuthPayload user) {
        if (user.can(TrackingAccess.READ_ALL)) {
            return null;
        }
        if (user.can(TrackingAccess.READ) && user.institution() != null) {
            return List.of(user.institution());
        }
        throw ApiException.forbidden("Your role cannot see field trackers.");
    }

    public Live live(AuthPayload user, boolean opening) {
        List<String> scope = visibleInstitutions(user);
        List<Device> devices = repo.devices(scope);
        // SOS alerts the caller can see: their own institution's, and any on an active
        // operation their institution is in.
        Map<UUID, SosAlert> sos = new LinkedHashMap<>();
        repo.sosList(scope, true, 100).forEach(s -> sos.put(s.id(), s));
        if (scope != null && user.institution() != null) {
            repo.sosOnSharedOperations(user.institution()).forEach(s -> sos.putIfAbsent(s.id(), s));
        }
        if (opening) {
            audit.event("TRACKER_LIVE_VIEW", "READ").actor(user)
                    .after(Map.of("devices", devices.size(), "scope", scope == null ? "ALL" : String.join(",", scope)))
                    .currentContext().saveAsync();
        }
        return new Live(devices, List.copyOf(sos.values()), OffsetDateTime.now());
    }

    public List<SosAlert> sosHistory(AuthPayload user) {
        return repo.sosList(visibleInstitutions(user), false, 200);
    }

    public Track track(AuthPayload user, UUID id, Instant from, Instant to) {
        Device d = visibleDevice(user, id);
        Instant end = to == null ? Instant.now() : to;
        Instant start = from == null ? end.minus(Duration.ofHours(12)) : from;
        if (!start.isBefore(end)) {
            throw ApiException.badRequest("The start of the window must be before its end.");
        }
        if (Duration.between(start, end).compareTo(MAX_TRACK_WINDOW) > 0) {
            throw ApiException.badRequest("A track covers at most 7 days.");
        }
        var positions = repo.track(id, start, end, MAX_TRACK_POINTS + 1);
        boolean truncated = positions.size() > MAX_TRACK_POINTS;
        audit.event("TRACKER_TRACK_VIEW", "READ").actor(user).target("tracker_device", id)
                .after(Map.of("from", start.toString(), "to", end.toString(), "points", positions.size()))
                .currentContext().saveAsync();
        return new Track(d, truncated ? positions.subList(0, MAX_TRACK_POINTS) : positions, truncated);
    }

    // ------------------------------------------------------------------
    // Devices
    // ------------------------------------------------------------------

    @Transactional
    public Provisioned register(AuthPayload user, RegisterRequest req) {
        if (!user.can(TrackingAccess.MANAGE) || user.institution() == null) {
            throw ApiException.forbidden("Your role cannot register trackers.");
        }
        String code = req.deviceCode() == null || req.deviceCode().isBlank() ? newCode()
                : req.deviceCode().trim().toUpperCase();
        if (!TrackerPacket.DEVICE_CODE.matcher(code).matches()) {
            throw ApiException.badRequest("A device code looks like TRK-0001: 'TRK-' then 4 to 12 letters or digits.");
        }
        if (repo.codeExists(code)) {
            throw ApiException.badRequest("Device code " + code + " is already registered.");
        }
        String kind = kind(req.kind());
        UUID officer = officerOf(user.institution(), req.assignedOfficerId());
        String secret = newSecret();
        UUID id = UUID.randomUUID();
        repo.insertDevice(id, code, trimTo(req.label(), 80), kind, user.institution(), officer,
                plate(req.vehiclePlate()), encoder.encode(secret), user.userId());
        Device d = repo.device(id).orElseThrow();
        // The secret is not audited: the audit log is readable by more people than the device.
        audit.event("TRACKER_REGISTER", "CREATE").actor(user).target("tracker_device", id).after(d)
                .currentContext().save();
        return new Provisioned(d, secret, broker.info());
    }

    @Transactional
    public Device update(AuthPayload user, UUID id, UpdateRequest req) {
        Device before = managedDevice(user, id);
        String kind = req.kind() == null ? before.kind() : kind(req.kind());
        UUID officer = Boolean.TRUE.equals(req.clearOfficer()) ? null
                : req.assignedOfficerId() == null ? before.assignedOfficerId()
                : officerOf(before.institution(), req.assignedOfficerId());
        String status = req.status() == null ? before.status() : req.status().trim().toUpperCase();
        if (!"ACTIVE".equals(status) && !"DISABLED".equals(status)) {
            throw ApiException.badRequest("Status must be ACTIVE or DISABLED.");
        }
        repo.updateDevice(id, req.label() == null ? before.label() : trimTo(req.label(), 80), kind, officer,
                req.vehiclePlate() == null ? before.vehiclePlate() : plate(req.vehiclePlate()), status);
        Device after = repo.device(id).orElseThrow();
        audit.event("DISABLED".equals(status) && !"DISABLED".equals(before.status()) ? "TRACKER_DISABLE" : "TRACKER_UPDATE",
                "UPDATE").actor(user).target("tracker_device", id).before(before).after(after).currentContext().save();
        return after;
    }

    /** New secret; the old one stops working at the device's next connection. */
    @Transactional
    public Provisioned rotateSecret(AuthPayload user, UUID id) {
        Device d = managedDevice(user, id);
        String secret = newSecret();
        repo.setSecretHash(id, encoder.encode(secret));
        audit.event("TRACKER_SECRET_ROTATE", "UPDATE").actor(user).target("tracker_device", id)
                .currentContext().save();
        return new Provisioned(d, secret, broker.info());
    }

    public List<Officer> officers(AuthPayload user, String query) {
        if (!user.can(TrackingAccess.MANAGE) || user.institution() == null) {
            throw ApiException.forbidden("Your role cannot assign trackers.");
        }
        return repo.officers(user.institution(), query, 20);
    }

    public TrackingModels.Broker brokerInfo(AuthPayload user) {
        visibleInstitutions(user);
        return broker.info();
    }

    // ------------------------------------------------------------------
    // SOS
    // ------------------------------------------------------------------

    @Transactional
    public SosAlert acknowledge(AuthPayload user, UUID sosId) {
        SosAlert s = handleableSos(user, sosId);
        if (repo.acknowledgeSos(sosId, user.userId()) == 0) {
            throw new ApiException("This SOS has already been acknowledged.", 409);
        }
        audit.event("TRACKER_SOS_ACK", "UPDATE").actor(user).target("tracker_sos", sosId)
                .after(Map.of("device", s.deviceCode())).currentContext().save();
        // Tell the officer help is coming: the tracker shows it on its LEDs.
        broker.send(List.of(new Outbound(TrackerPacket.topic(s.deviceCode(), Kind.ACK),
                "{\"sos\":\"ack\",\"state\":\"ACKNOWLEDGED\"}")));
        return repo.sos(sosId).orElseThrow();
    }

    @Transactional
    public SosAlert resolve(AuthPayload user, UUID sosId, String resolution) {
        SosAlert s = handleableSos(user, sosId);
        String r = trimTo(resolution, 1000);
        if (r == null || r.length() < 3) {
            throw ApiException.badRequest("Say how the SOS was resolved.");
        }
        if (repo.resolveSos(sosId, user.userId(), r) == 0) {
            throw new ApiException("This SOS is already resolved.", 409);
        }
        audit.event("TRACKER_SOS_RESOLVE", "UPDATE").actor(user).target("tracker_sos", sosId)
                .after(Map.of("device", s.deviceCode(), "resolution", r)).justification(r).currentContext().save();
        broker.send(List.of(new Outbound(TrackerPacket.topic(s.deviceCode(), Kind.ACK),
                "{\"sos\":\"ack\",\"state\":\"RESOLVED\"}")));
        return repo.sos(sosId).orElseThrow();
    }

    private SosAlert handleableSos(AuthPayload user, UUID sosId) {
        SosAlert s = repo.sos(sosId).orElseThrow(() -> ApiException.notFound("No such SOS."));
        boolean shares = user.institution() != null
                && repo.activeOperationInstitutions(s.deviceId()).contains(user.institution());
        if (!TrackingAccess.canHandleSos(user, s.institution(), shares)) {
            throw ApiException.notFound("No such SOS.");
        }
        return s;
    }

    // ------------------------------------------------------------------
    // Trackers on an operation
    // ------------------------------------------------------------------

    private record OpCtx(Operation op, OpView view) {
    }

    private OpCtx visibleOperation(AuthPayload user, UUID opId) {
        Operation op = operations.find(opId).orElseThrow(() -> ApiException.notFound("No such operation"));
        OpView view = operationService.view(op);
        if (!OperationAccess.canSee(user, view)) {
            throw ApiException.notFound("No such operation");
        }
        return new OpCtx(op, view);
    }

    /** Commit your own institution's trackers to an operation you can edit and take part in. */
    private static boolean canAssign(AuthPayload user, OpView view) {
        return OperationAccess.canEditContent(user, view) && OperationAccess.isMember(user, view)
                && user.can(TrackingAccess.READ);
    }

    public OperationTrackers operationTrackers(AuthPayload user, UUID opId) {
        OpCtx c = visibleOperation(user, opId);
        var trackers = repo.operationTrackers(opId);
        boolean can = canAssign(user, c.view());
        List<Device> assignable = List.of();
        if (can) {
            Set<UUID> on = new HashSet<>();
            trackers.forEach(t -> on.add(t.device().id()));
            assignable = repo.devices(List.of(user.institution())).stream()
                    .filter(d -> "ACTIVE".equals(d.status()) && !on.contains(d.id())).toList();
        }
        return new OperationTrackers(trackers, assignable, can);
    }

    @Transactional
    public OperationTrackers assign(AuthPayload user, UUID opId, AssignRequest req) {
        OpCtx c = visibleOperation(user, opId);
        if (!canAssign(user, c.view())) {
            throw ApiException.forbidden("You cannot commit trackers to this operation.");
        }
        Device d = repo.device(req.deviceId()).orElseThrow(() -> ApiException.notFound("No such tracker."));
        if (!d.institution().equals(user.institution())) {
            throw ApiException.forbidden("You can only commit your own institution's trackers.");
        }
        if (!"ACTIVE".equals(d.status())) {
            throw ApiException.badRequest("That tracker is disabled.");
        }
        repo.assign(opId, d.id(), user.userId());
        audit.event("OPS_TRACKER_ASSIGN", "UPDATE").actor(user).target("operation", opId)
                .after(Map.of("device_id", d.id(), "device_code", d.deviceCode()))
                .classification(c.op().classification()).currentContext().save();
        pushInterval(d);
        return operationTrackers(user, opId);
    }

    @Transactional
    public OperationTrackers unassign(AuthPayload user, UUID opId, UUID deviceId) {
        OpCtx c = visibleOperation(user, opId);
        Device d = repo.device(deviceId).orElseThrow(() -> ApiException.notFound("No such tracker."));
        boolean own = Objects.equals(d.institution(), user.institution());
        if (!canAssign(user, c.view()) || !(own || OperationAccess.isLead(user, c.view()))) {
            throw ApiException.forbidden("You cannot remove this tracker from the operation.");
        }
        if (repo.unassign(opId, deviceId) == 0) {
            throw ApiException.notFound("That tracker is not on this operation.");
        }
        audit.event("OPS_TRACKER_UNASSIGN", "UPDATE").actor(user).target("operation", opId)
                .before(Map.of("device_id", d.id(), "device_code", d.deviceCode()))
                .classification(c.op().classification()).currentContext().save();
        pushInterval(d);
        return operationTrackers(user, opId);
    }

    /** Tell the device its new reporting interval now rather than at its next fix. */
    private void pushInterval(Device d) {
        broker.send(List.of(new Outbound(TrackerPacket.topic(d.deviceCode(), Kind.CMD),
                "{\"interval\":" + ingest.desiredInterval(d.id()) + "}")));
    }

    // ------------------------------------------------------------------
    // Internals
    // ------------------------------------------------------------------

    private Device visibleDevice(AuthPayload user, UUID id) {
        Device d = repo.device(id).orElseThrow(() -> ApiException.notFound("No such tracker."));
        if (!TrackingAccess.canSeeDevice(user, d.institution())) {
            throw ApiException.notFound("No such tracker.");
        }
        return d;
    }

    private Device managedDevice(AuthPayload user, UUID id) {
        Device d = visibleDevice(user, id);
        if (!TrackingAccess.canManageDevice(user, d.institution())) {
            throw ApiException.forbidden("Only your own institution's trackers can be changed.");
        }
        return d;
    }

    /** The officer must be an active member of the device's institution. */
    private UUID officerOf(String institution, UUID officerId) {
        if (officerId == null) {
            return null;
        }
        String inst = repo.officerInstitution(officerId)
                .orElseThrow(() -> ApiException.badRequest("No such active officer."));
        if (!inst.equals(institution)) {
            throw ApiException.badRequest("A tracker can only be issued to an officer of its own institution.");
        }
        return officerId;
    }

    private static String kind(String kind) {
        String k = kind == null ? "OFFICER" : kind.trim().toUpperCase();
        if (!KINDS.contains(k)) {
            throw ApiException.badRequest("Kind must be OFFICER or VEHICLE.");
        }
        return k;
    }

    private static String plate(String plate) {
        String p = trimTo(plate, 20);
        return p == null ? null : p.toUpperCase();
    }

    private String newCode() {
        for (int attempt = 0; attempt < 20; attempt++) {
            StringBuilder sb = new StringBuilder("TRK-");
            for (int i = 0; i < 6; i++) {
                sb.append(CODE_ALPHABET[random.nextInt(CODE_ALPHABET.length)]);
            }
            if (!repo.codeExists(sb.toString())) {
                return sb.toString();
            }
        }
        throw new IllegalStateException("Could not generate a free device code");
    }

    /** 192 bits, URL-safe, typed into the firmware's config once. */
    private String newSecret() {
        byte[] raw = new byte[24];
        random.nextBytes(raw);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
    }

    private static String trimTo(String value, int max) {
        if (value == null || value.isBlank()) {
            return null;
        }
        String v = value.trim();
        return v.length() > max ? v.substring(0, max) : v;
    }
}
