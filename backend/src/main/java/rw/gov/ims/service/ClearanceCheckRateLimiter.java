package rw.gov.ims.service;

import org.springframework.stereotype.Component;
import rw.gov.ims.security.AuthPayload;

import java.time.Duration;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Per-user throttling for the clearance check, and the enumeration detector behind it.
 *
 * <h2>Why a status-only endpoint needs this most</h2>
 * <p>{@code POST /clearance-check} answers "does the register hold anything against this
 * person?" for every authenticated role in the country, at the lowest permission in the
 * system. Left unthrottled it is a registry oracle: feed it National IDs in sequence and
 * the yes/no answers alone reconstruct who is on the register, without ever returning a
 * name. Exact matching stops a caller <em>searching</em> the register; only a rate limit
 * stops them <em>enumerating</em> it.
 *
 * <h2>Two thresholds, and why the lower one does not block</h2>
 * <ul>
 *   <li><b>{@value #SIEM_THRESHOLD} checks in {@value #WINDOW_MINUTES} minutes</b> files a
 *       SIEM detection and lets the check through. This is the figure the documented
 *       {@code BULK_ENUMERATION} rule already uses. A border officer working a full bus
 *       legitimately crosses it, so blocking here would break the busiest post in the
 *       country to catch nobody.</li>
 *   <li><b>{@value #HARD_LIMIT} checks in the same window</b> returns 429. That is far
 *       beyond any hand-operated rate and is the point at which a script is the only
 *       plausible explanation.</li>
 * </ul>
 *
 * <h2>The miss-ratio detector</h2>
 * <p>Volume alone is a poor signal, because the busiest legitimate caller and the
 * attacker look similar. What separates them is the <em>hit rate</em>: an officer checks
 * people in front of them and most are clear but real, whereas somebody walking an
 * identifier space gets "no such person" almost every time. {@value #MISS_THRESHOLD}
 * unresolved lookups at a miss ratio over {@value #MISS_RATIO} in one window is
 * enumeration, at volumes far below the count threshold.
 *
 * <h2>Scope of this implementation</h2>
 * <p>The window is held in memory, so the limit is per backend instance. With one
 * instance — which is how this system is deployed — that is the true per-user rate. A
 * multi-instance deployment would divide the effective limit by the instance count and
 * needs a shared store (Redis is already a dependency of the estate). Written down here
 * rather than discovered later.
 */
@Component
public class ClearanceCheckRateLimiter {

    static final int WINDOW_MINUTES = 10;
    static final int SIEM_THRESHOLD = 50;
    static final int HARD_LIMIT = 150;
    static final int MISS_THRESHOLD = 25;
    static final double MISS_RATIO = 0.8;

    /**
     * Users tracked at once. A checkpoint estate has hundreds of officers, not
     * hundreds of thousands, and an unbounded map keyed by a value an attacker cannot
     * control is still a slow leak in a process that runs for months.
     */
    private static final int MAX_TRACKED_USERS = 5_000;

    private static final Duration WINDOW = Duration.ofMinutes(WINDOW_MINUTES);

    private final SiemSignal siem;

    public ClearanceCheckRateLimiter(SiemSignal siem) {
        this.siem = siem;
    }

    /** One user's activity inside the rolling window. */
    private static final class Window {
        private final Deque<Long> checks = new ArrayDeque<>();
        private int misses;
        private boolean volumeReported;
        private boolean enumerationReported;
        private long lastSeen;
    }

    private final Map<UUID, Window> windows = new ConcurrentHashMap<>();

    /**
     * @param allowed    false when the caller has exhausted the hard limit
     * @param count      checks made in the current window, this one included
     * @param retryAfter seconds until the oldest check ages out, so a blocked caller
     *                   gets a real number rather than a guess
     */
    public record Decision(boolean allowed, int count, long retryAfter) {
    }

    /**
     * Admit or refuse one check, and file a detection if the pattern warrants it.
     *
     * <p>A refused check is still counted. Not counting it would let a blocked caller
     * hold the door open by continuing to knock — the window would drain to just under
     * the limit and admit one request per expiry, forever.
     */
    public Decision admit(AuthPayload user) {
        if (user == null || user.userId() == null) {
            return new Decision(true, 0, 0);
        }

        long now = System.currentTimeMillis();
        long cutoff = now - WINDOW.toMillis();
        Window w = windows.computeIfAbsent(user.userId(), k -> new Window());

        int count;
        boolean overHard;
        boolean crossedSiem;
        long retryAfter = 0;

        synchronized (w) {
            w.lastSeen = now;
            while (!w.checks.isEmpty() && w.checks.peekFirst() < cutoff) {
                w.checks.pollFirst();
                if (w.misses > 0) {
                    w.misses--;
                }
            }
            if (w.checks.isEmpty()) {
                // A drained window is a fresh one: the reports it already made were
                // about traffic that has now aged out.
                w.volumeReported = false;
                w.enumerationReported = false;
            }
            w.checks.addLast(now);
            count = w.checks.size();
            overHard = count > HARD_LIMIT;
            crossedSiem = count >= SIEM_THRESHOLD && !w.volumeReported;
            if (crossedSiem) {
                w.volumeReported = true;
            }
            if (overHard) {
                Long oldest = w.checks.peekFirst();
                retryAfter = Math.max(1, (oldest + WINDOW.toMillis() - now) / 1000);
            }
        }

        evictStale(cutoff);

        if (crossedSiem) {
            siem.raise("BULK_ENUMERATION", overHard ? "CRITICAL" : "HIGH",
                    user.userId(), user.institution(),
                    user.badgeNumber() + " (" + user.role() + ") made " + count
                            + " clearance checks in " + WINDOW_MINUTES + " minutes.",
                    Map.of("surface", "clearance-check",
                            "checks_in_window", count,
                            "window_minutes", WINDOW_MINUTES,
                            "threshold", SIEM_THRESHOLD));
        }

        if (overHard) {
            siem.raise("CLEARANCE_CHECK_RATE_LIMIT", "CRITICAL",
                    user.userId(), user.institution(),
                    user.badgeNumber() + " (" + user.role() + ") exceeded the clearance-check "
                            + "rate limit of " + HARD_LIMIT + " in " + WINDOW_MINUTES
                            + " minutes and was refused.",
                    Map.of("surface", "clearance-check",
                            "checks_in_window", count,
                            "hard_limit", HARD_LIMIT,
                            "window_minutes", WINDOW_MINUTES));
            return new Decision(false, count, retryAfter);
        }

        return new Decision(true, count, 0);
    }

    /**
     * Record whether a check resolved to anybody, and file a detection when the caller's
     * miss ratio says they are walking an identifier space rather than checking people.
     */
    public void recordOutcome(AuthPayload user, boolean resolved) {
        if (user == null || user.userId() == null || resolved) {
            return;
        }
        Window w = windows.get(user.userId());
        if (w == null) {
            return;
        }

        int misses;
        int count;
        boolean report;
        synchronized (w) {
            w.misses++;
            misses = w.misses;
            count = w.checks.size();
            report = misses >= MISS_THRESHOLD
                    && count > 0
                    && (double) misses / count >= MISS_RATIO
                    && !w.enumerationReported;
            if (report) {
                w.enumerationReported = true;
            }
        }

        if (report) {
            siem.raise("REGISTRY_ENUMERATION", "CRITICAL",
                    user.userId(), user.institution(),
                    user.badgeNumber() + " (" + user.role() + ") ran " + count
                            + " clearance checks in " + WINDOW_MINUTES + " minutes of which "
                            + misses + " matched nobody. A miss rate this high is an "
                            + "identifier space being walked, not people being checked.",
                    Map.of("surface", "clearance-check",
                            "checks_in_window", count,
                            "unresolved", misses,
                            "miss_ratio_threshold", MISS_RATIO));
        }
    }

    /** Current window size for a user, for the verification harness and the audit trail. */
    public int countFor(UUID userId) {
        Window w = windows.get(userId);
        if (w == null) {
            return 0;
        }
        synchronized (w) {
            return w.checks.size();
        }
    }

    /** Forget a user's window. Used by tests; never called on a request path. */
    public void reset(UUID userId) {
        windows.remove(userId);
    }

    /**
     * Drop windows nobody has touched for a full period.
     *
     * <p>Only when the map has actually grown: sweeping a small map on every request
     * would cost more than the leak it prevents.
     */
    private void evictStale(long cutoff) {
        if (windows.size() <= MAX_TRACKED_USERS) {
            return;
        }
        Map<UUID, Window> snapshot = new LinkedHashMap<>(windows);
        for (Map.Entry<UUID, Window> e : snapshot.entrySet()) {
            Window w = e.getValue();
            boolean stale;
            synchronized (w) {
                stale = w.lastSeen < cutoff;
            }
            if (stale) {
                windows.remove(e.getKey(), w);
            }
        }
    }
}
