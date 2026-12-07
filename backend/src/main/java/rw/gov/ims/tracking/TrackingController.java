package rw.gov.ims.tracking;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.tracking.TrackingModels.AssignRequest;
import rw.gov.ims.tracking.TrackingModels.Broker;
import rw.gov.ims.tracking.TrackingModels.Device;
import rw.gov.ims.tracking.TrackingModels.Live;
import rw.gov.ims.tracking.TrackingModels.Officer;
import rw.gov.ims.tracking.TrackingModels.OperationTrackers;
import rw.gov.ims.tracking.TrackingModels.Provisioned;
import rw.gov.ims.tracking.TrackingModels.RegisterRequest;
import rw.gov.ims.tracking.TrackingModels.ResolveRequest;
import rw.gov.ims.tracking.TrackingModels.SosAlert;
import rw.gov.ims.tracking.TrackingModels.Track;
import rw.gov.ims.tracking.TrackingModels.UpdateRequest;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * GPS field trackers: the live map, devices, track history, SOS, and trackers on
 * operations. Devices themselves never call this API; they publish over MQTT/TLS
 * to {@link MqttBroker}.
 */
@RestController
@RequestMapping("/api/v1")
@Tag(name = "Field trackers", description = "ESP32 GPS trackers on officers and patrol vehicles: live positions, SOS, geofences.")
public class TrackingController {

    private final TrackingService service;

    public TrackingController(TrackingService service) {
        this.service = service;
    }

    @GetMapping("/tracking/live")
    @PreAuthorize("hasAuthority('tracking:read')")
    @Operation(summary = "Live picture",
            description = "Every tracker the caller may see with its last fix, and open SOS alerts. Poll every few "
                    + "seconds; pass `open=true` on the first call of a session so the view is audited once.")
    public Live live(@AuthenticationPrincipal AuthPayload user, @RequestParam(defaultValue = "false") boolean open) {
        return service.live(user, open);
    }

    @GetMapping("/tracking/devices/{id}/track")
    @PreAuthorize("hasAuthority('tracking:read')")
    @Operation(summary = "Track history", description = "Positions in a window of at most 7 days (default: last 12 h). Audited.")
    public Track track(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id,
                       @RequestParam(required = false) Instant from, @RequestParam(required = false) Instant to) {
        return service.track(user, id, from, to);
    }

    @PostMapping("/tracking/devices")
    @PreAuthorize("hasAuthority('tracking:manage')")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Register a tracker",
            description = "Returns the device secret ONCE, with the broker details to flash into the firmware.")
    public Provisioned register(@AuthenticationPrincipal AuthPayload user, @RequestBody RegisterRequest request) {
        return service.register(user, request);
    }

    @PatchMapping("/tracking/devices/{id}")
    @PreAuthorize("hasAuthority('tracking:manage')")
    @Operation(summary = "Change a tracker", description = "Label, kind, officer, plate, or ACTIVE/DISABLED.")
    public Device update(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id,
                         @RequestBody UpdateRequest request) {
        return service.update(user, id, request);
    }

    @PostMapping("/tracking/devices/{id}/secret")
    @PreAuthorize("hasAuthority('tracking:manage')")
    @Operation(summary = "Issue a new device secret", description = "Returned once; the old secret stops working.")
    public Provisioned rotate(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id) {
        return service.rotateSecret(user, id);
    }

    @GetMapping("/tracking/officers")
    @PreAuthorize("hasAuthority('tracking:manage')")
    @Operation(summary = "Officers a tracker can be issued to", description = "Your institution's active officers.")
    public List<Officer> officers(@AuthenticationPrincipal AuthPayload user,
                                  @RequestParam(name = "q", required = false) String query) {
        return service.officers(user, query);
    }

    @GetMapping("/tracking/broker")
    @PreAuthorize("hasAuthority('tracking:read')")
    @Operation(summary = "Broker status", description = "Whether the MQTT/TLS broker is up, and how many devices are connected.")
    public Broker broker(@AuthenticationPrincipal AuthPayload user) {
        return service.brokerInfo(user);
    }

    @GetMapping("/tracking/sos")
    @PreAuthorize("hasAuthority('tracking:read')")
    @Operation(summary = "SOS history", description = "The last 200 SOS alerts, newest first.")
    public List<SosAlert> sosHistory(@AuthenticationPrincipal AuthPayload user) {
        return service.sosHistory(user);
    }

    @PostMapping("/tracking/sos/{id}/acknowledge")
    @PreAuthorize("hasAuthority('tracking:sos')")
    @Operation(summary = "Acknowledge an SOS", description = "The tracker is told, so the officer knows help is coming.")
    public SosAlert acknowledge(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id) {
        return service.acknowledge(user, id);
    }

    @PostMapping("/tracking/sos/{id}/resolve")
    @PreAuthorize("hasAuthority('tracking:sos')")
    @Operation(summary = "Resolve an SOS", description = "`resolution` says what happened. Required.")
    public SosAlert resolve(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id,
                            @RequestBody ResolveRequest request) {
        return service.resolve(user, id, request.resolution());
    }

    @GetMapping("/operations/{id}/trackers")
    @PreAuthorize("hasAuthority('ops:read')")
    @Operation(summary = "Trackers on an operation",
            description = "Live positions and geofence state, for everyone who can see the operation.")
    public OperationTrackers operationTrackers(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id) {
        return service.operationTrackers(user, id);
    }

    @PostMapping("/operations/{id}/trackers")
    @PreAuthorize("hasAuthority('ops:plan')")
    @Operation(summary = "Commit a tracker to an operation", description = "Your institution's trackers only.")
    public OperationTrackers assign(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id,
                                    @RequestBody AssignRequest request) {
        return service.assign(user, id, request);
    }

    @DeleteMapping("/operations/{id}/trackers/{deviceId}")
    @PreAuthorize("hasAuthority('ops:plan')")
    @Operation(summary = "Take a tracker off an operation")
    public OperationTrackers unassign(@AuthenticationPrincipal AuthPayload user, @PathVariable UUID id,
                                      @PathVariable UUID deviceId) {
        return service.unassign(user, id, deviceId);
    }
}
