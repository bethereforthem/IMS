package rw.gov.ims.service.identity;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.security.AuthPayload;

import java.math.BigDecimal;
import java.util.UUID;

/**
 * Writes one row per identity-verification attempt, whatever the method and whatever
 * the outcome.
 *
 * <h2>Every attempt, not every success</h2>
 * <p>A log that only records hits cannot answer the question anybody actually asks of
 * it afterwards — how many people did this officer run, and against what. A run of
 * no-matches is exactly the shape of somebody probing the register, and it is
 * invisible if misses are not written down.
 *
 * <h2>{@code REQUIRES_NEW}, for the reason this codebase keeps meeting</h2>
 * <p>Same rule as {@code AuditWriter}, {@code AlertRaiser} and {@code SightingRecorder}:
 * a separate bean, because {@code @Transactional} is applied by a proxy and a call
 * between two methods of one bean bypasses it entirely. And a separate transaction,
 * because a failed statement poisons the whole Postgres transaction — a verification
 * that could not be logged must not also fail the verification.
 *
 * <h2>The table</h2>
 * <p>{@code nid_verifications}, widened by {@code identity_p11_migration.sql} into the
 * log of all five methods rather than replaced. {@code method} keeps being populated
 * with the closest legacy {@code nid_method} value so anything already reading it
 * still works; {@code verification_method} carries the real one.
 *
 * <p>Degrades to a no-op if the migration has not been applied. The check itself is
 * what matters to the officer standing in front of somebody; losing its log entry is
 * bad and losing the answer is worse.
 */
@Service
public class VerificationLog {

    private static final Logger log = LoggerFactory.getLogger(VerificationLog.class);

    private final JdbcTemplate jdbc;

    public VerificationLog(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** The five methods, plus the legacy value each maps onto. */
    public enum Method {
        ID_SCAN("NID_SCAN"),
        PASSPORT_SCAN("NID_SCAN"),
        MANUAL_ID("NID_MANUAL"),
        FACE_SCAN("NID_MANUAL"),
        NAME_SEARCH("NID_MANUAL"),
        PHONE_SEARCH("NID_MANUAL");

        private final String legacy;

        Method(String legacy) {
            this.legacy = legacy;
        }

        /**
         * The {@code nid_method} enum value this method is recorded as.
         *
         * <p>Only two exist and extending the enum is a migration hazard — {@code ALTER
         * TYPE ... ADD VALUE} cannot be used in the transaction that then writes the new
         * value. A scan is a scan; everything else is recorded as manual, which is what
         * the column meant before there were five methods.
         */
        public String legacy() {
            return legacy;
        }
    }

    public enum Outcome {
        /** Exactly one person, deterministically. */
        RESOLVED,
        /** Nobody. */
        NO_MATCH,
        /** Faces proposed for a human to confirm. Not an identification. */
        CANDIDATES,
        /** More than one person matched an identifier that should name one. */
        AMBIGUOUS,
        /** Refused before any lookup — rate limit, permission, malformed input. */
        REFUSED
    }

    /**
     * Record an attempt.
     *
     * <p>{@code nationalIdHash} is a digest or null. There is no overload taking the
     * digits, deliberately: the plaintext National ID is never stored anywhere in this
     * system, and that includes the row that records somebody checking one — including
     * when the digits came out of OCR, where they are hashed before the extraction
     * result reaches any store, log or error message.
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public UUID record(AuthPayload user,
                       Method method,
                       Outcome outcome,
                       String nationalIdHash,
                       UUID resolvedSuspectId,
                       Boolean nidaMatch,
                       boolean criminalRecordFound,
                       Double confidence,
                       Integer candidateCount,
                       String deviceType,
                       RequestContext ctx) {
        try {
            UUID id = UUID.randomUUID();
            BigDecimal lat = ctx == null ? null : ctx.gpsLat();
            BigDecimal lng = ctx == null ? null : ctx.gpsLng();

            jdbc.update("""
                    insert into nid_verifications
                      (id, method, verification_method, officer_id, national_id_hash,
                       nida_match, ims_criminal_record, suspect_id_linked,
                       location_lat, location_lng, citizen_data_retained,
                       confidence, candidate_count, device_type, actor_institution, outcome)
                    values (?, cast(? as nid_method), ?, ?, ?,
                            ?, ?, ?,
                            ?, ?, ?,
                            ?, ?, ?, ?, ?)
                    """,
                    id, method.legacy(), method.name(), user.userId(), nationalIdHash,
                    nidaMatch, criminalRecordFound, resolvedSuspectId,
                    lat, lng,
                    // Law No. 058/2021 data minimisation, and the column already means
                    // this: nothing about a citizen is retained unless a record was found.
                    criminalRecordFound,
                    confidence, candidateCount, deviceType, user.institution(), outcome.name());
            return id;
        } catch (RuntimeException e) {
            log.warn("[verification-log] not recorded ({} / {}): {}",
                    method, outcome, e.toString());
            return null;
        }
    }

    /**
     * Attach the officer's confirmation to an earlier face-match attempt.
     *
     * <p>This is the row that matters. The similarity score was a suggestion; a named
     * officer saying "that is the person in front of me" is the record, and it is what
     * anything downstream keys on.
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public boolean confirm(AuthPayload user, UUID verificationId, UUID suspectId) {
        try {
            int rows = jdbc.update("""
                    update nid_verifications
                       set suspect_id_linked = ?,
                           confirmed_by = ?,
                           confirmed_at = now(),
                           outcome = 'RESOLVED'
                     where id = ?
                    """, suspectId, user.userId(), verificationId);
            return rows > 0;
        } catch (RuntimeException e) {
            log.warn("[verification-log] confirmation not recorded for {}: {}",
                    verificationId, e.toString());
            return false;
        }
    }

    /** Whether the P11 columns exist yet, for the harness and for degraded-mode reporting. */
    @Transactional(readOnly = true)
    public boolean generalised() {
        try {
            Boolean present = jdbc.queryForObject("""
                    select count(*) = 1 from information_schema.columns
                     where table_name = 'nid_verifications'
                       and column_name = 'verification_method'
                    """, Boolean.class);
            return Boolean.TRUE.equals(present);
        } catch (RuntimeException e) {
            return false;
        }
    }
}
