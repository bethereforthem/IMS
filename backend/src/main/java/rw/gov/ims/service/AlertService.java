package rw.gov.ims.service;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.Pagination;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.Alert;
import rw.gov.ims.dto.alert.AlertResponse;
import rw.gov.ims.dto.alert.ShareAlertRequest;
import rw.gov.ims.repository.AlertRepository;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.Rbac;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * The alert console and cross-institution alert sharing.
 */
@Service
public class AlertService {

    /** Which institutions may forward an alert to which targets. */
    private static final Map<String, Set<String>> SHARE_RULES = Map.of(
            "NISS", Set.of("RNP", "RDF"),
            "RDF", Set.of("RNP"));

    /** The console caps a page at 100 however large a `limit` the caller asks for. */
    private static final int MAX_ALERT_PAGE = 100;

    private final AlertRepository alerts;
    private final AuditService audit;

    // AlertRaiser is deliberately NOT injected here any more. The only caller in this
    // service was the SOS path (P08). Raising alerts still happens — from the patrol,
    // desertion, transit and community-threat services — through the same bean.
    public AlertService(AlertRepository alerts, AuditService audit) {
        this.alerts = alerts;
        this.audit = audit;
    }

    /**
     * The console envelope.
     *
     * <p>Only {@code alerts} and {@code total} — this endpoint has never carried
     * {@code page}/{@code page_size}, and adding them would change a shape the
     * consoles already destructure.
     */
    public record AlertPage(List<AlertResponse> alerts, long total) {
    }

    // ------------------------------------------------------------------
    // Read
    // ------------------------------------------------------------------

    @Transactional(readOnly = true)
    public AlertPage list(AuthPayload user, String severity, Boolean isRead,
                          Boolean requiresAction, Pagination pagination) {

        // NISS sees every institution's alerts; everyone else sees their own plus
        // broadcasts. Passing null turns the scope off.
        String scope = "NISS".equals(user.institution()) ? null : user.institution();

        int pageSize = Math.min(MAX_ALERT_PAGE, Math.max(1, pagination.pageSize()));

        // Institution scope is not clearance. An alert names its subject, and NISS's
        // estate-wide alert visibility meant an under-cleared NISS officer read the
        // names of TOP_SECRET registry subjects straight off the feed. Alerts about
        // nobody — intrusion detection, system notices — are unaffected.
        Page<Alert> page = alerts.search(scope, blankToNull(severity), isRead, requiresAction,
                clearanceFilter(user),
                PageRequest.of(pagination.offset() / pageSize, pageSize));

        return new AlertPage(
                page.getContent().stream().map(AlertResponse::from).toList(),
                page.getTotalElements());
    }

    /**
     * The classifications this caller may read, comma-joined; null when they may reach
     * above their own clearance. Joined rather than bound as an array because
     * {@code stringtype=unspecified} does not extend to arrays.
     */
    private String clearanceFilter(AuthPayload user) {
        if (user.can("suspects:classify")) {
            return null;
        }
        return String.join(",", Rbac.allowedClearances(user.clearance()));
    }

    // ------------------------------------------------------------------
    // Acknowledge
    // ------------------------------------------------------------------

    /** Marking an alert read is the record that an officer saw it, so it is audited. */
    @Transactional
    public Map<String, Object> markRead(AuthPayload user, UUID id, RequestContext ctx) {
        int updated = alerts.markRead(id, user.userId(), OffsetDateTime.now());
        if (updated == 0) {
            throw ApiException.notFound("Alert not found");
        }

        audit.event("ALERT_ACKNOWLEDGED", "UPDATE")
                .actor(user).target("alert", id)
                .after(Map.of("is_read", true, "read_by", user.userId()))
                .context(ctx).save();

        return Map.of("message", "Alert marked as read");
    }

    // ------------------------------------------------------------------
    // Share
    // ------------------------------------------------------------------

    /**
     * Forward an alert to another institution.
     *
     * <p>Creates a new alert rather than re-targeting the original: the receiving
     * institution needs its own unread copy, and the issuing institution's record of
     * the original must not change.
     *
     * <p>Always audited with the instructions as the justification — forwarding moves
     * intelligence across an institutional boundary, and without the record there is no
     * way to establish afterwards who released what to whom.
     */
    @Transactional
    public Map<String, Object> share(AuthPayload user, UUID alertId,
                                     ShareAlertRequest request, RequestContext ctx) {
        if (isBlank(request.targetInstitution()) || isBlank(request.instructions())) {
            throw ApiException.badRequest("target_institution and instructions are required");
        }

        Set<String> allowed = SHARE_RULES.getOrDefault(user.institution(), Set.of());
        if (!allowed.contains(request.targetInstitution())) {
            throw ApiException.forbidden(
                    user.institution() + " cannot share alerts to " + request.targetInstitution());
        }

        Alert original = alerts.findById(alertId)
                .orElseThrow(() -> ApiException.notFound("Alert not found"));

        String instructions = request.instructions().trim();

        // Inserted natively: target_institutions is institution_type[], which a JPA
        // save cannot bind — see AlertRepository.insertTargeted. The id is minted here
        // so it can be returned without a follow-up read.
        UUID newId = UUID.randomUUID();
        alerts.insertTargeted(
                newId,
                original.getIntelligenceEventId(),
                original.getSuspectId(),
                original.getSeverity(),
                original.getSourceTag(),
                "[FWD:" + user.institution() + "] " + original.getTitle(),
                original.getMessage()
                        + "\n\n─── Forwarded by " + user.fullName() + " (" + user.institution() + ") ───\n"
                        + instructions,
                pgArray(request.targetInstitution()),
                false,
                true,
                original.getSuspectName(),
                OffsetDateTime.now());

        audit.event("ALERT_SHARED", "CREATE")
                .actor(user).target("alert", alertId)
                .after(Map.of(
                        "shared_alert_id", newId,
                        "target_institution", request.targetInstitution(),
                        "instructions", instructions))
                .justification(instructions)
                .context(ctx).save();

        return Map.of("shared_alert_id", newId, "target", request.targetInstitution());
    }

    // ------------------------------------------------------------------
    // SOS — REMOVED (P08)
    //
    // The officer-rescue subsystem protected officers, not the public, and was
    // outside the prevention-and-tracking mandate. Everything it hung off is gone:
    // the endpoints, the tracking sessions, the availability heartbeat.
    //
    // What deliberately stays: AlertRaiser.raiseBroadcast, which SOS used but did
    // not own — a wanted-person sighting and a community-report escalation both
    // still reach every commander through it.
    // ------------------------------------------------------------------

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    /**
     * Render values as a Postgres array literal, e.g. {@code {RNP}}.
     *
     * <p>Institution names are drawn from a fixed allow-list before reaching here, but
     * the literal is still built by rejecting anything outside {@code [A-Z_]} rather
     * than by quoting — a stray comma or brace would otherwise change the array's shape
     * rather than its contents.
     */
    private static String pgArray(String... values) {
        StringBuilder out = new StringBuilder("{");
        for (int i = 0; i < values.length; i++) {
            String value = values[i];
            if (value == null || !value.matches("[A-Z_]+")) {
                throw ApiException.badRequest("Unrecognised institution: " + value);
            }
            if (i > 0) {
                out.append(',');
            }
            out.append(value);
        }
        return out.append('}').toString();
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }

    private static String blankToNull(String value) {
        return isBlank(value) ? null : value;
    }
}
