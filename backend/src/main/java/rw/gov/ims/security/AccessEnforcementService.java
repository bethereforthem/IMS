package rw.gov.ims.security;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.config.ImsProperties;
import rw.gov.ims.domain.SystemControl;
import rw.gov.ims.domain.UserSession;
import rw.gov.ims.repository.SystemControlRepository;
import rw.gov.ims.repository.UserSessionRepository;

import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Runtime enforcement of session revocation and the System Controls switches.
 *
 * <p>Both were write-only for a long time. A JWT was accepted purely on its signature
 * and expiry, so "terminate session", the revocation a password reset performs, and
 * Emergency Lockdown's "revoke all non-NISS sessions" each changed a database column
 * and nothing else — the holder kept working for the full 8-hour token lifetime.
 * Likewise Lock System / Lock Institution / Disable Service were read back only to
 * render the System Health page; nothing consulted them on a real request.
 *
 * <p>Both checks run for every authenticated request, so results are cached briefly:
 * the cost is roughly one round-trip per session per TTL rather than one per request.
 *
 * <p>Every lookup failure <em>fails open</em>. An unreachable database must not lock
 * every operator out of the system mid-incident; the JWT's own expiry still bounds
 * the exposure.
 */
@Service
public class AccessEnforcementService {

    private static final Logger log = LoggerFactory.getLogger(AccessEnforcementService.class);

    /** Which service switch governs which API prefix. Anything unlisted is always permitted. */
    private static final List<ServiceRoutes> SERVICE_ROUTE_PREFIXES = List.of(
            // The `agent_tracking` and `sos` switches were removed with the subsystem
            // in P08. Any surviving rows in service_controls now govern nothing —
            // database/deprecate_agent_tracking.sql deletes them, because a switch on
            // an admin page that silently does nothing is worse than no switch.
            new ServiceRoutes("intelligence", List.of("/api/v1/intelligence")),
            new ServiceRoutes("interpol", List.of("/api/v1/interpol", "/api/v1/partners")));

    /**
     * Administering the controls must never be gated by the controls themselves, or a
     * bad switch could not be undone.
     */
    private static final List<String> ALWAYS_ALLOWED_PREFIXES =
            List.of("/api/v1/admin", "/api/v1/auth", "/api/v1/policies");

    private final UserSessionRepository sessionRepository;
    private final SystemControlRepository controlRepository;
    private final ObjectMapper objectMapper;
    private final ImsProperties properties;

    private final Map<UUID, SessionState> sessionCache = new ConcurrentHashMap<>();
    private final AtomicReference<ControlsState> controlsCache = new AtomicReference<>();

    public AccessEnforcementService(UserSessionRepository sessionRepository,
                                    SystemControlRepository controlRepository,
                                    ObjectMapper objectMapper,
                                    ImsProperties properties) {
        this.sessionRepository = sessionRepository;
        this.controlRepository = controlRepository;
        this.objectMapper = objectMapper;
        this.properties = properties;
    }

    public record AccessDenial(String message, int status) {
    }

    private record ServiceRoutes(String service, List<String> prefixes) {
    }

    private record SessionState(boolean revoked, boolean missing, long checkedAt) {
    }

    private record ControlsState(boolean systemLocked,
                                 Set<String> lockedInstitutions,
                                 Set<String> disabledServices,
                                 long checkedAt) {
    }

    // ------------------------------------------------------------------
    // Cache invalidation — called by every write path that flips these
    // ------------------------------------------------------------------

    /** Drop a session from the cache so a revocation applies on the next request. */
    public void invalidateSession(UUID sessionId) {
        if (sessionId != null) {
            sessionCache.remove(sessionId);
        }
    }

    /** Drop every cached session, for bulk revocations. */
    public void invalidateAllSessions() {
        sessionCache.clear();
    }

    /** Drop the controls cache so a toggle applies on the next request. */
    public void invalidateControls() {
        controlsCache.set(null);
    }

    // ------------------------------------------------------------------
    // Reads
    // ------------------------------------------------------------------

    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    protected SessionState readSessionState(UUID sessionId) {
        SessionState cached = sessionCache.get(sessionId);
        long ttl = properties.getSecurity().getSessionCacheTtl().toMillis();
        if (cached != null && System.currentTimeMillis() - cached.checkedAt() < ttl) {
            return cached;
        }

        SessionState state;
        try {
            Optional<UserSession> found = sessionRepository.findById(sessionId);
            state = new SessionState(
                    found.map(UserSession::isRevoked).orElse(false),
                    // No row can mean a legitimately pruned history, so it is not treated
                    // as a revocation — the JWT's own expiry still bounds it.
                    found.isEmpty(),
                    System.currentTimeMillis());
        } catch (RuntimeException e) {
            log.error("[access-enforcement] session lookup failed: {}", e.getMessage());
            return new SessionState(false, true, System.currentTimeMillis());
        }

        sessionCache.put(sessionId, state);

        // Keep the map from growing without bound on a long-lived server.
        if (sessionCache.size() > 5000) {
            long cutoff = System.currentTimeMillis() - ttl;
            sessionCache.entrySet().removeIf(e -> e.getValue().checkedAt() < cutoff);
        }
        return state;
    }

    @Transactional(propagation = Propagation.SUPPORTS, readOnly = true)
    protected ControlsState readControlsState() {
        ControlsState cached = controlsCache.get();
        long ttl = properties.getSecurity().getControlsCacheTtl().toMillis();
        if (cached != null && System.currentTimeMillis() - cached.checkedAt() < ttl) {
            return cached;
        }

        ControlsState empty = new ControlsState(false, Set.of(), Set.of(), System.currentTimeMillis());

        List<SystemControl> rows;
        try {
            rows = controlRepository.findAll();
        } catch (RuntimeException e) {
            log.error("[access-enforcement] controls lookup failed: {}", e.getMessage());
            return empty;   // fail open rather than lock the estate out on a read error
        }

        Map<String, Object> state = new HashMap<>();
        for (SystemControl row : rows) {
            state.put(row.getKey(), parseJsonLoose(row.getValue()));
        }

        ControlsState fresh = new ControlsState(
                isTrue(state.get("system_locked")),
                new HashSet<>(parseMap(state.get("institution_lockdowns")).keySet()),
                new HashSet<>(parseList(state.get("disabled_services"))),
                System.currentTimeMillis());
        controlsCache.set(fresh);
        return fresh;
    }

    // ------------------------------------------------------------------
    // Decisions
    // ------------------------------------------------------------------

    /**
     * Whether this account may sign in at all.
     *
     * <p>{@link #checkAccess} only guards requests that already carry a token, and the
     * login route does not carry one — so without this gate a locked institution could
     * still authenticate and pick up a session.
     *
     * <p>Exempt roles are always allowed through, otherwise an institution-wide lock
     * could shut the administrators out of their own console.
     */
    public AccessDenial checkLoginAllowed(String role, String institution) {
        if (Rbac.LOCKDOWN_EXEMPT_ROLES.contains(role)) {
            return null;
        }

        ControlsState controls = readControlsState();

        if (controls.systemLocked()) {
            return new AccessDenial(
                    "The system is currently locked by an administrator. Sign-in is unavailable.", 403);
        }
        if (controls.lockedInstitutions().contains(institution)) {
            return new AccessDenial(
                    "Sign-in for " + institution + " is currently locked by an administrator.", 403);
        }
        return null;
    }

    /** Decide whether this request may proceed. Returns {@code null} to allow. */
    public AccessDenial checkAccess(AuthPayload user, String path) {
        boolean exempt = ALWAYS_ALLOWED_PREFIXES.stream().anyMatch(path::startsWith);

        // 1. Session revocation — the check that makes every "terminate session"
        //    control in the portal actually mean something.
        if (user.sessionId() != null) {
            SessionState session = readSessionState(user.sessionId());
            if (session.revoked()) {
                return new AccessDenial("Session has been revoked. Please sign in again.", 401);
            }
        }

        if (exempt) {
            return null;
        }

        ControlsState controls = readControlsState();
        boolean lockdownExempt = user.isLockdownExempt();

        // 2. Whole-system lock
        if (controls.systemLocked() && !lockdownExempt) {
            return new AccessDenial("System is locked by an administrator.", 503);
        }

        // 3. Per-institution lock
        if (controls.lockedInstitutions().contains(user.institution()) && !lockdownExempt) {
            return new AccessDenial(
                    "Access for " + user.institution() + " is currently locked by an administrator.", 503);
        }

        // 4. Per-service switch
        String service = serviceForPath(path);
        if (service != null && controls.disabledServices().contains(service)) {
            return new AccessDenial(
                    "The " + service.replace('_', ' ') + " service is currently disabled by an administrator.",
                    503);
        }

        return null;
    }

    private static String serviceForPath(String path) {
        for (ServiceRoutes entry : SERVICE_ROUTE_PREFIXES) {
            if (entry.prefixes().stream().anyMatch(path::startsWith)) {
                return entry.service();
            }
        }
        return null;
    }

    // ------------------------------------------------------------------
    // Loose JSON parsing — control values are text and have been written both
    // as JSON and as bare strings over the life of the table.
    // ------------------------------------------------------------------

    private Object parseJsonLoose(String raw) {
        if (raw == null) {
            return null;
        }
        try {
            return objectMapper.readValue(raw, Object.class);
        } catch (Exception e) {
            return raw;
        }
    }

    private static boolean isTrue(Object raw) {
        return Boolean.TRUE.equals(raw) || "true".equals(raw);
    }

    @SuppressWarnings("unchecked")
    private List<String> parseList(Object raw) {
        if (raw instanceof List<?> list) {
            return list.stream().map(String::valueOf).toList();
        }
        if (raw instanceof String s) {
            try {
                return objectMapper.readValue(s, new TypeReference<List<String>>() {
                });
            } catch (Exception e) {
                return List.of();
            }
        }
        return List.of();
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> parseMap(Object raw) {
        if (raw instanceof Map<?, ?> map) {
            return (Map<String, Object>) map;
        }
        if (raw instanceof String s) {
            try {
                return objectMapper.readValue(s, new TypeReference<Map<String, Object>>() {
                });
            } catch (Exception e) {
                return Map.of();
            }
        }
        return Map.of();
    }
}
