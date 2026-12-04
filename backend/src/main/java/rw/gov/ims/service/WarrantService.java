package rw.gov.ims.service;

import org.springframework.data.domain.Page;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.Pagination;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.domain.Warrant;
import rw.gov.ims.dto.warrant.CreateWarrantRequest;
import rw.gov.ims.dto.warrant.WarrantResponse;
import rw.gov.ims.repository.SuspectRepository;
import rw.gov.ims.repository.WarrantRepository;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.Rbac;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Issuing, amending and revoking warrants.
 *
 * <p>A warrant is never deleted — revoking clears {@code active} and stamps
 * {@code executed_at}, so the register keeps its history.
 */
@Service
public class WarrantService {

    /** The only columns a PATCH may touch. */
    private static final Set<String> UPDATABLE = Set.of(
            "charges", "warrant_type", "issued_by_court", "case_reference",
            "expires_at", "active", "executed_at", "notes");

    private final WarrantRepository warrants;
    private final SuspectRepository suspects;
    private final AuditService audit;

    public WarrantService(WarrantRepository warrants, SuspectRepository suspects, AuditService audit) {
        this.warrants = warrants;
        this.suspects = suspects;
        this.audit = audit;
    }

    public record WarrantPage(List<WarrantResponse> warrants,
                              long total,
                              int page,
                              @com.fasterxml.jackson.annotation.JsonProperty("page_size") int pageSize) {
    }

    /** The nested-route envelope — an unpaged list for one subject. */
    public record WarrantList(List<WarrantResponse> warrants) {
    }

    // ------------------------------------------------------------------
    // Read
    // ------------------------------------------------------------------

    @Transactional(readOnly = true)
    public WarrantPage list(AuthPayload user, Boolean active, String priority,
                            UUID suspectId, Pagination pagination) {

        // A warrant names its subject, so listing warrants over a classified registry
        // record disclosed that record. The filter is applied in SQL and the count
        // query carries the same predicate — narrowing the rows but not the total
        // would tell an under-cleared caller how many files they cannot see.
        Page<Warrant> page = warrants.search(active, blankToNull(priority), suspectId,
                clearanceFilter(user), pagination.toPageable());

        // The subjects are loaded in one query keyed by id rather than one per row —
        // a register of 200 warrants would otherwise be 200 extra round trips.
        Map<UUID, Suspect> byId = loadSubjects(page.getContent());

        List<WarrantResponse> rows = page.getContent().stream()
                .map(w -> WarrantResponse.from(w, summaryOf(byId.get(w.getSuspectId()), false)))
                .toList();

        return new WarrantPage(rows, page.getTotalElements(), pagination.page(), pagination.pageSize());
    }

    @Transactional(readOnly = true)
    public WarrantResponse get(AuthPayload user, UUID id, RequestContext ctx) {
        Warrant warrant = warrants.findById(id)
                .orElseThrow(() -> ApiException.notFound("Warrant not found"));

        Suspect subject = suspects.findById(warrant.getSuspectId()).orElse(null);

        // 404, not 403: a distinct "forbidden" here would confirm that a warrant with
        // this id exists, which is the fact being protected. Denial must be
        // indistinguishable from absence.
        if (subject != null && !mayRead(user, subject)) {
            audit.event("WARRANT_READ_DENIED", "DENY")
                    .actor(user).target("warrant", id)
                    .classification(subject.getClearanceLevel())
                    .after(Map.of("reason", "Subject classified above the caller's clearance"))
                    .context(ctx).save();
            throw ApiException.notFound("Warrant not found");
        }

        audit.event("WARRANT_READ", "READ")
                .actor(user).target("warrant", id).context(ctx).save();

        return WarrantResponse.from(warrant, summaryOf(subject, true));
    }

    /**
     * Every warrant issued against one subject, newest first.
     *
     * <p>Filtered by the subject's classification like every other warrant read. This
     * previously took no caller at all, which is what made it a leak: the 360° profile
     * fetched it for anyone who could reach the endpoint.
     */
    @Transactional(readOnly = true)
    public WarrantList forSuspect(AuthPayload user, UUID suspectId) {
        List<WarrantResponse> rows = warrants.findForSubject(suspectId, clearanceFilter(user))
                .stream()
                .map(WarrantResponse::from)
                .toList();
        return new WarrantList(rows);
    }

    /**
     * The classifications this caller may read, comma-joined; null when they may reach
     * above their own clearance.
     *
     * <p>Joined rather than bound as an array: {@code stringtype=unspecified} does not
     * extend to arrays, and a {@code String[]} against {@code clearance_level[]} fails
     * outright.
     */
    private String clearanceFilter(AuthPayload user) {
        if (user.can("suspects:classify")) {
            return null;
        }
        return String.join(",", Rbac.allowedClearances(user.clearance()));
    }

    private boolean mayRead(AuthPayload user, Suspect subject) {
        return user.can("suspects:classify")
                || Rbac.allowedClearances(user.clearance()).contains(subject.getClearanceLevel());
    }

    // ------------------------------------------------------------------
    // Write
    // ------------------------------------------------------------------

    /**
     * Issue a warrant through the collection route.
     *
     * <p>Defaults ARREST / HIGH, and requires the subject and the charges in the body.
     */
    @Transactional
    public WarrantResponse create(AuthPayload user, CreateWarrantRequest request, RequestContext ctx) {
        if (request.suspectId() == null || isBlank(request.charges())) {
            throw ApiException.badRequest("suspect_id and charges are required");
        }
        return issue(user, request.suspectId(), request,
                orDefault(request.warrantType(), "ARREST"),
                orDefault(request.priority(), "HIGH"),
                "WARRANT_CREATED", ctx);
    }

    /**
     * Issue a warrant through the nested route on a subject.
     *
     * <p>Deliberately not the same contract as the collection route: the subject comes
     * from the path, {@code warrant_type} is required rather than defaulted, and an
     * unspecified priority is MEDIUM rather than HIGH. The two routes are used by
     * different screens and the defaults are the ones each screen relies on.
     */
    @Transactional
    public WarrantResponse createForSuspect(AuthPayload user, UUID suspectId,
                                            CreateWarrantRequest request, RequestContext ctx) {
        if (isBlank(request.warrantType()) || isBlank(request.charges())) {
            throw ApiException.badRequest("warrant_type and charges are required");
        }
        return issue(user, suspectId, request,
                request.warrantType(),
                orDefault(request.priority(), "MEDIUM"),
                "WARRANT_ISSUED", ctx);
    }

    private WarrantResponse issue(AuthPayload user, UUID suspectId, CreateWarrantRequest request,
                                  String warrantType, String priority, String eventType,
                                  RequestContext ctx) {
        if (!suspects.existsById(suspectId)) {
            throw ApiException.notFound("Suspect not found");
        }

        Warrant warrant = new Warrant();
        warrant.setSuspectId(suspectId);
        warrant.setWarrantType(warrantType);
        warrant.setCharges(request.charges());
        // From the token, never the body — a warrant must be attributable to the
        // institution that actually issued it.
        warrant.setIssuedBy(user.institution());
        warrant.setIssuedByCourt(blankToNull(request.issuedByCourt()));
        warrant.setCaseReference(blankToNull(request.caseReference()));
        warrant.setExpiresAt(request.expiresAt());
        warrant.setPriority(priority);
        warrant.setNotes(blankToNull(request.notes()));
        warrant.setActive(true);
        warrant.setIssuedAt(OffsetDateTime.now());
        warrant.setCreatedAt(OffsetDateTime.now());

        Warrant saved = warrants.save(warrant);
        WarrantResponse response = WarrantResponse.from(saved);

        // Issuing a warrant is among the most consequential actions an officer can
        // take here, so it is always attributable.
        audit.event(eventType, "CREATE")
                .actor(user).target("warrant", saved.getId())
                .after(response).context(ctx).save();

        return response;
    }

    @Transactional
    public WarrantResponse update(AuthPayload user, UUID id, Map<String, Object> body, RequestContext ctx) {
        Warrant warrant = warrants.findById(id)
                .orElseThrow(() -> ApiException.notFound("Warrant not found"));

        boolean touched = UPDATABLE.stream().anyMatch(body::containsKey);
        if (!touched) {
            throw ApiException.badRequest("No valid fields to update");
        }

        WarrantResponse before = WarrantResponse.from(warrant);

        if (body.containsKey("charges")) {
            warrant.setCharges(asString(body.get("charges")));
        }
        if (body.containsKey("warrant_type")) {
            warrant.setWarrantType(asString(body.get("warrant_type")));
        }
        if (body.containsKey("issued_by_court")) {
            warrant.setIssuedByCourt(asString(body.get("issued_by_court")));
        }
        if (body.containsKey("case_reference")) {
            warrant.setCaseReference(asString(body.get("case_reference")));
        }
        if (body.containsKey("expires_at")) {
            warrant.setExpiresAt(parseTimestamp(asString(body.get("expires_at"))));
        }
        if (body.containsKey("executed_at")) {
            warrant.setExecutedAt(parseTimestamp(asString(body.get("executed_at"))));
        }
        if (body.containsKey("notes")) {
            warrant.setNotes(asString(body.get("notes")));
        }
        if (body.containsKey("active")) {
            warrant.setActive(asBoolean(body.get("active")));
        }

        Warrant saved = warrants.save(warrant);
        WarrantResponse response = WarrantResponse.from(saved);

        audit.event("WARRANT_UPDATED", "UPDATE")
                .actor(user).target("warrant", id)
                .before(before).after(response).context(ctx).save();

        return response;
    }

    /** Revoke: clears {@code active} and stamps {@code executed_at}. Nothing is removed. */
    @Transactional
    public Map<String, Object> revoke(AuthPayload user, UUID id, RequestContext ctx) {
        Warrant warrant = warrants.findById(id)
                .orElseThrow(() -> ApiException.notFound("Warrant not found"));

        WarrantResponse before = WarrantResponse.from(warrant);
        warrant.setActive(false);
        warrant.setExecutedAt(OffsetDateTime.now());
        Warrant saved = warrants.save(warrant);

        audit.event("WARRANT_REVOKED", "DELETE")
                .actor(user).target("warrant", id)
                .before(before).after(WarrantResponse.from(saved))
                .context(ctx).save();

        return Map.of("revoked", true, "id", id);
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    private Map<UUID, Suspect> loadSubjects(List<Warrant> rows) {
        List<UUID> ids = rows.stream().map(Warrant::getSuspectId).distinct().toList();
        if (ids.isEmpty()) {
            return Map.of();
        }
        return suspects.findAllById(ids).stream()
                .collect(Collectors.toMap(Suspect::getId, Function.identity(), (a, b) -> a));
    }

    private static WarrantResponse.SuspectSummary summaryOf(Suspect subject, boolean detailed) {
        if (subject == null) {
            return null;
        }
        return detailed
                ? WarrantResponse.SuspectSummary.full(subject)
                : WarrantResponse.SuspectSummary.brief(subject);
    }

    private static boolean asBoolean(Object value) {
        if (value instanceof Boolean b) {
            return b;
        }
        return Boolean.parseBoolean(String.valueOf(value));
    }

    private static OffsetDateTime parseTimestamp(String raw) {
        if (raw == null || raw.isBlank() || "null".equals(raw)) {
            return null;
        }
        try {
            return OffsetDateTime.parse(raw.trim());
        } catch (RuntimeException e) {
            throw ApiException.badRequest("Malformed timestamp: " + raw);
        }
    }

    private static String asString(Object value) {
        return value == null ? null : String.valueOf(value);
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }

    private static String orDefault(String value, String fallback) {
        return isBlank(value) ? fallback : value;
    }

    private static String blankToNull(String value) {
        return isBlank(value) ? null : value;
    }
}
