package rw.gov.ims.intel;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;

/**
 * A read-through cache that refuses to make a request wait for a rebuild.
 *
 * <p>The intelligence layer derives its roster and its source index by scanning whole
 * tables. Against the hosted database that scan costs tens of seconds, so under the
 * previous build-on-read policy the request that happened to arrive first after an entry
 * went stale was the request that paid for the rebuild — measured at 114 seconds against
 * a 15-second browser timeout, with every other intelligence request queued behind the
 * same lock. Roughly once a minute one search died that way, which from the operator's
 * side is indistinguishable from search being broken.
 *
 * <p>So staleness never blocks. A stale entry is served exactly as it is and the rebuild
 * runs on a background thread; a request either gets the cached answer immediately or, on
 * the single cold call, waits once. {@link #prime()} exists so that even that one call is
 * normally made by the application at startup rather than by an operator.
 *
 * <p>A failed rebuild keeps the previous copy rather than propagating: a slightly stale
 * relationship set beats a 500 in the middle of an investigation. Failure still counts as
 * an attempt, so a database that is down is retried once per TTL and not once per request.
 */
public final class RefreshingCache<T> {

    private static final Logger log = LoggerFactory.getLogger(RefreshingCache.class);

    private final String name;
    private final long ttlMs;
    private final Supplier<T> builder;
    private final Supplier<T> empty;
    private final Executor refresher;

    /** Null until the first successful build; never reverts to null except on invalidate. */
    private volatile T value;

    /** When the last build *attempt* finished, successful or not — see the class note. */
    private volatile long lastAttemptAt;

    /** Guards against queueing a second background rebuild behind the one already running. */
    private final AtomicBoolean refreshing = new AtomicBoolean();

    /**
     * Serialises every build, background or cold, so a scan already under way is one a
     * cold caller waits for rather than duplicates.
     *
     * <p>The distinction matters at startup, which is exactly when a cold caller exists:
     * {@link #prime()} has a scan running, and a request arriving mid-build would
     * otherwise start a second full scan of the same tables and wait out its whole
     * duration — measured at 86 seconds — instead of the seconds left on the first.
     */
    private final Object buildLock = new Object();

    /**
     * @param name     used in log lines, e.g. {@code source-index}
     * @param ttlMs    how old a copy may get before a background refresh is triggered
     * @param builder  the expensive scan; may throw, and may block for a long time
     * @param empty    what to answer with when the very first build fails
     */
    public RefreshingCache(String name, long ttlMs, Supplier<T> builder, Supplier<T> empty) {
        this.name = name;
        this.ttlMs = ttlMs;
        this.builder = builder;
        this.empty = empty;
        this.refresher = Executors.newSingleThreadExecutor(r -> {
            Thread t = new Thread(r, "intel-cache-" + name);
            // Daemon: a rebuild in flight must never hold up shutdown.
            t.setDaemon(true);
            return t;
        });
    }

    /** The current copy — immediately, unless nothing has ever been built. */
    public T get() {
        T current = value;
        if (current == null) {
            // Blocks until whichever build is in flight finishes — or runs one, if none
            // is. Answering `empty` instead would be a confident "no records" in place of
            // an answer the cache simply does not have yet, which is worse than waiting.
            synchronized (buildLock) {
                if (value == null) {
                    rebuild();
                }
                current = value;
            }
            return current != null ? current : empty.get();
        }
        if (System.currentTimeMillis() - lastAttemptAt >= ttlMs) {
            refreshInBackground();
        }
        return current;
    }

    /** Build the first copy off the request path. Safe to call more than once. */
    public void prime() {
        refreshInBackground();
    }

    /**
     * Drop the cache, so the next read rebuilds before answering.
     *
     * <p>Unlike ordinary staleness this <em>does</em> block the next caller: it is for a
     * write whose effect must be visible now, where serving the old copy would be wrong
     * rather than merely late.
     */
    public void invalidate() {
        // Under the build lock, so the discard cannot land in the middle of a scan that
        // started before the write and would then be published over it as if it were
        // fresh. The next reader rebuilds and genuinely sees the write.
        synchronized (buildLock) {
            value = null;
            lastAttemptAt = 0;
        }
    }

    private void refreshInBackground() {
        if (!refreshing.compareAndSet(false, true)) {
            return;
        }
        try {
            refresher.execute(() -> {
                try {
                    rebuild();
                } finally {
                    refreshing.set(false);
                }
            });
        } catch (RejectedExecutionException e) {
            refreshing.set(false);
        }
    }

    private void rebuild() {
        synchronized (buildLock) {
            long started = System.currentTimeMillis();
            try {
                value = builder.get();
                // Logged at info because this number is the whole reason the cache is
                // shaped this way: when it approaches the TTL, the scan needs narrowing.
                log.info("[intel/{}] rebuilt in {} ms", name, System.currentTimeMillis() - started);
            } catch (RuntimeException e) {
                log.error("[intel/{}] rebuild failed after {} ms; serving the previous copy",
                        name, System.currentTimeMillis() - started, e);
            } finally {
                lastAttemptAt = System.currentTimeMillis();
            }
        }
    }
}
