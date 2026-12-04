package rw.gov.ims.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Run work only once the surrounding transaction has actually committed.
 *
 * <p>This exists because of a specific and repeatable failure. Several services
 * resolve a person against the register — creating the {@code suspects} row when they
 * are unknown — and then raise an alert naming that person. The alert is written by
 * {@link AlertRaiser} with {@code REQUIRES_NEW}, which is a genuinely separate physical
 * transaction, and a separate transaction <em>cannot see</em> a row the caller has not
 * committed yet. So {@code alerts.suspect_id} pointed at a person who did not exist as
 * far as that connection was concerned, and Postgres refused the insert on
 * {@code alerts_suspect_id_fkey}.
 *
 * <p>The catch inside {@code AlertRaiser} did not save it. Catching the exception
 * happens <em>inside</em> the method; the failed inner transaction is already marked
 * rollback-only, and Spring throws {@code UnexpectedRollbackException} when it tries to
 * commit that transaction at the proxy boundary — after the catch has run. The whole
 * operation then rolled back and the caller got a 500, which is how recording a
 * desertion returned "Internal server error" while writing nothing at all.
 *
 * <p>Deferring to after-commit fixes both halves. The suspect is durable by the time
 * the alert is written, so the foreign key resolves; and because the work runs after
 * the transaction has ended, a failure in it can no longer poison anything. It is also
 * the correct ordering on its own terms: an alert announcing a record that then rolled
 * back would be an alert about something that never happened.
 *
 * <p>With no transaction in progress the work runs immediately, so a caller outside a
 * transactional context behaves the same way.
 */
public final class AfterCommit {

    private static final Logger log = LoggerFactory.getLogger(AfterCommit.class);

    private AfterCommit() {
    }

    /**
     * @param what short label used only in the log line if the work throws
     */
    public static void run(String what, Runnable work) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            execute(what, work);
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                execute(what, work);
            }
        });
    }

    private static void execute(String what, Runnable work) {
        try {
            work.run();
        } catch (RuntimeException e) {
            // The committed operation stands. This is deliberately swallowed: the work
            // deferred here is always a notification about something that has already
            // happened, and failing to announce a durable record must not be reported to
            // the caller as a failure to create it.
            log.warn("[after-commit] {} failed: {}", what, e.getMessage());
        }
    }
}
