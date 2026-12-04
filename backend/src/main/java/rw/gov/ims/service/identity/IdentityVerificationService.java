package rw.gov.ims.service.identity;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.Rbac;
import rw.gov.ims.service.ClearanceCheckService;
import rw.gov.ims.util.Hashing;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * How the system establishes who a person is — five methods, one entry point.
 *
 * <p>Mandate verification clause: "scan his ID or passport, or verify his ID manually,
 * scan face, or search by name or telephone".
 *
 * <ol>
 *   <li>{@code ID_SCAN} — camera + OCR on the device; the digits are hashed there and
 *       only the digest arrives here.</li>
 *   <li>{@code PASSPORT_SCAN} — MRZ parsed on the device; the passport number is stored
 *       in the clear by the existing schema and arrives as text.</li>
 *   <li>{@code MANUAL_ID} — typed digits. The universal fallback: no camera, no
 *       peripheral, works on every platform, and is the method every other one degrades
 *       to.</li>
 *   <li>{@code FACE_SCAN} — an embedding extracted on the device, scored server-side.
 *       Returns candidates for a human to confirm. Never an identification.</li>
 *   <li>{@code NAME_SEARCH} / {@code PHONE_SEARCH} — exact match only.</li>
 * </ol>
 *
 * <h2>Resolution is not reimplemented here</h2>
 * <p>Four of the five methods end in "find this person in the register", and that
 * question already has one answer: {@link ClearanceCheckService#resolve}, with P10's
 * anti-enumeration rules — exact match, one identifier per call, no prefix, no
 * wildcard, no candidate list, list-not-single-row so duplicate National ID hashes
 * cannot read as "no match". Writing a second resolver here would be a second set of
 * those rules to keep in step, and the one that drifted would be the one an attacker
 * used.
 *
 * <h2>The plaintext National ID never reaches this class</h2>
 * <p>{@link #verify} takes {@code national_id} and hashes it as its first act, before
 * anything is logged, stored or put in an error message. OCR output is hashed on the
 * device that produced it and arrives as {@code national_id_hash} — an OCR dump for a
 * national ID is a plaintext ID in free text, and no redaction of an unstructured
 * field can be trusted to have caught every copy.
 *
 * <h2>Every attempt is logged</h2>
 * <p>{@link VerificationLog}, with method, outcome, confidence, actor and GPS —
 * including the misses, which are the shape of somebody probing the register and are
 * invisible if only hits are recorded.
 */
@Service
public class IdentityVerificationService {

    /** Sixteen digits is a Rwandan National ID; the resolver's floor is eight. */
    private static final int MIN_ID_DIGITS = 8;
    private static final int MIN_PHONE_DIGITS = 9;
    private static final int MIN_NAME_LENGTH = 3;

    private final ClearanceCheckService clearance;
    private final FaceMatchService faces;
    private final VerificationLog verifications;
    private final NidaDirectory nida;
    private final rw.gov.ims.service.AuditService audit;

    public IdentityVerificationService(ClearanceCheckService clearance,
                                       FaceMatchService faces,
                                       VerificationLog verifications,
                                       NidaDirectory nida,
                                       rw.gov.ims.service.AuditService audit) {
        this.clearance = clearance;
        this.faces = faces;
        this.verifications = verifications;
        this.nida = nida;
        this.audit = audit;
    }

    // ------------------------------------------------------------------
    // The entry point
    // ------------------------------------------------------------------

    /**
     * Establish who this person is, by whichever method the caller has available.
     *
     * <p>Returns the resolved subject, or candidates, or nothing — never a partial
     * identification. A caller must be able to tell those three apart without
     * inspecting the shape of the response, which is why {@code outcome} is always
     * present and explicit.
     */
    @Transactional
    public Map<String, Object> verify(AuthPayload user, Map<String, Object> body,
                                      RequestContext ctx) {
        String requested = trimToNull(asString(body.get("method")));
        if (requested == null) {
            throw ApiException.badRequest(
                    "method is required: one of " + java.util.Arrays.toString(VerificationLog.Method.values()));
        }
        VerificationLog.Method method;
        try {
            method = VerificationLog.Method.valueOf(requested.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException e) {
            throw ApiException.badRequest("Unknown method: " + requested);
        }

        String deviceType = trimToNull(asString(body.get("device_type")));

        return switch (method) {
            case FACE_SCAN -> faceScan(user, body, deviceType, ctx);
            case ID_SCAN, MANUAL_ID -> byNationalId(user, body, method, deviceType, ctx);
            case PASSPORT_SCAN -> byPassport(user, body, deviceType, ctx);
            case NAME_SEARCH -> byExact(user, body, "full_name", method, deviceType, ctx);
            case PHONE_SEARCH -> byExact(user, body, "phone", method, deviceType, ctx);
        };
    }

    // ------------------------------------------------------------------
    // Deterministic methods
    // ------------------------------------------------------------------

    /**
     * ID card scan and manual entry — the same lookup, different provenance.
     *
     * <p>A scan may send {@code national_id_hash} directly, having hashed on the
     * device; manual entry sends {@code national_id} and it is hashed here, first
     * thing. Both are accepted for both methods, because a scan that failed OCR
     * degrades to the officer typing the number and it is still the same encounter.
     */
    private Map<String, Object> byNationalId(AuthPayload user, Map<String, Object> body,
                                             VerificationLog.Method method, String deviceType,
                                             RequestContext ctx) {
        String hash = normaliseHash(asString(body.get("national_id_hash")));
        if (hash == null) {
            String digits = digits(asString(body.get("national_id")));
            if (digits.length() < MIN_ID_DIGITS) {
                // The number is not echoed back. An error message is a log line
                // somewhere, and this one would carry the identifier into it.
                throw ApiException.badRequest(
                        "A National ID must be at least " + MIN_ID_DIGITS + " digits");
            }
            hash = Hashing.sha256Hex(digits);
        }

        // Asked, but never conflated with the criminal-record answer: NIDA says the
        // number is real, not that the person is wanted.
        Optional<Boolean> nidaMatch = nida.exists(hash);

        ClearanceCheckService.Lookup lookup = clearance.resolveByNationalIdHash(hash);

        return finish(user, method, lookup, hash, nidaMatch.orElse(null), null, null,
                deviceType, ctx);
    }

    private Map<String, Object> byPassport(AuthPayload user, Map<String, Object> body,
                                           String deviceType, RequestContext ctx) {
        String passport = trimToNull(asString(body.get("passport")));
        if (passport == null) {
            throw ApiException.badRequest("passport is required for a passport scan");
        }
        ClearanceCheckService.Lookup lookup = clearance.resolve(Map.of("passport", passport));
        return finish(user, VerificationLog.Method.PASSPORT_SCAN, lookup, null, null, null, null,
                deviceType, ctx);
    }

    /**
     * Name and telephone.
     *
     * <p>Exact only, with the length floors P10 set. This is the method most obviously
     * shaped like a search box, and the one that must least behave like one.
     */
    private Map<String, Object> byExact(AuthPayload user, Map<String, Object> body, String field,
                                        VerificationLog.Method method, String deviceType,
                                        RequestContext ctx) {
        String value = trimToNull(asString(body.get(field)));
        if (value == null) {
            throw ApiException.badRequest(field + " is required for a " + method + " verification");
        }
        if ("full_name".equals(field) && value.length() < MIN_NAME_LENGTH) {
            throw ApiException.badRequest(
                    "A name must be at least " + MIN_NAME_LENGTH + " characters");
        }
        if ("phone".equals(field) && digits(value).length() < MIN_PHONE_DIGITS) {
            throw ApiException.badRequest(
                    "A telephone number must be at least " + MIN_PHONE_DIGITS + " digits");
        }
        ClearanceCheckService.Lookup lookup = clearance.resolve(Map.of(field, value));
        return finish(user, method, lookup, null, null, null, null, deviceType, ctx);
    }

    // ------------------------------------------------------------------
    // Face
    // ------------------------------------------------------------------

    /**
     * Face scan — advisory, always.
     *
     * <p>The response says {@code identified: false} and {@code requires_human_confirmation:
     * true} whatever the score, and the outcome recorded is {@code CANDIDATES}, not
     * {@code RESOLVED}. It becomes a resolution only when an officer calls
     * {@link #confirm}.
     *
     * <p>Nothing here raises an alert or writes a sighting, even against a candidate
     * whose registry status is WANTED. A CRITICAL alert naming a person is an
     * operational act taken against them, and a similarity score is not grounds for
     * one — the confirmation is, and the clearance check run against the confirmed
     * subject is what raises it.
     */
    private Map<String, Object> faceScan(AuthPayload user, Map<String, Object> body,
                                         String deviceType, RequestContext ctx) {
        if (!user.can("person_media:read")) {
            // Matching against stored faces is a read of the biometric corpus.
            verifications.record(user, VerificationLog.Method.FACE_SCAN,
                    VerificationLog.Outcome.REFUSED, null, null, null, false, null, null,
                    deviceType, ctx);
            throw ApiException.forbidden("Your role cannot match against stored photographs");
        }

        float[] probe = embedding(body.get("embedding"));
        FaceMatchService.Result result = faces.match(user, probe);

        UUID logId = verifications.record(user, VerificationLog.Method.FACE_SCAN,
                result.anyProposed()
                        ? VerificationLog.Outcome.CANDIDATES
                        : VerificationLog.Outcome.NO_MATCH,
                null, null, null,
                // NOT a criminal-record find. Nobody has been identified yet, so nothing
                // about a citizen may be retained on the strength of it.
                false,
                result.anyProposed() ? result.candidates().get(0).similarity() : null,
                result.candidates().size(), deviceType, ctx);

        audit.event("IDENTITY_FACE_MATCH", "READ")
                .actor(user)
                .after(Map.of(
                        "candidates", String.valueOf(result.candidates().size()),
                        "corpus_size", String.valueOf(result.corpusSize()),
                        "threshold", String.valueOf(result.threshold()),
                        "model", result.model()))
                .context(ctx).save();

        Map<String, Object> out = new LinkedHashMap<>(faces.describe(result));
        out.put("method", VerificationLog.Method.FACE_SCAN.name());
        out.put("outcome", result.anyProposed()
                ? VerificationLog.Outcome.CANDIDATES.name()
                : VerificationLog.Outcome.NO_MATCH.name());
        out.put("verification_id", logId);
        out.put("subject", null);
        return out;
    }

    /**
     * An officer confirms that a proposed candidate is the person in front of them.
     *
     * <p>This is the step that turns a probabilistic suggestion into a fact the system
     * may act on. It is a named officer's assertion, recorded against the attempt that
     * proposed it, and it is deliberately a separate call: a confirmation that could be
     * sent in the same request as the match would be sent by a client that had decided
     * on the officer's behalf.
     */
    @Transactional
    public Map<String, Object> confirm(AuthPayload user, Map<String, Object> body,
                                       RequestContext ctx) {
        UUID verificationId = uuid(body.get("verification_id"), "verification_id");
        UUID suspectId = uuid(body.get("subject_id"), "subject_id");

        Suspect subject = clearance.resolve(Map.of("subject_id", suspectId.toString()))
                .matches().stream().findFirst()
                .orElseThrow(() -> ApiException.notFound("No such registry record"));

        if (!Rbac.allowedClearances(user.clearance()).contains(
                subject.getClearanceLevel() == null ? "UNCLASSIFIED" : subject.getClearanceLevel())) {
            audit.event("IDENTITY_CONFIRM_DENIED", "DENY")
                    .actor(user).target("suspect", suspectId)
                    .classification(subject.getClearanceLevel())
                    .context(ctx).save();
            throw ApiException.forbidden("Insufficient clearance for this record");
        }

        boolean recorded = verifications.confirm(user, verificationId, suspectId);

        audit.event("IDENTITY_CONFIRMED", "UPDATE")
                .actor(user).target("suspect", suspectId)
                .classification(subject.getClearanceLevel())
                .after(Map.of(
                        "verification_id", String.valueOf(verificationId),
                        "log_updated", String.valueOf(recorded),
                        "basis", "HUMAN_CONFIRMATION"))
                .context(ctx).save();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("confirmed", true);
        out.put("verification_id", verificationId);
        out.put("subject_id", suspectId);
        out.put("confirmed_by", user.badgeNumber());
        out.put("logged", recorded);
        return out;
    }

    // ------------------------------------------------------------------
    // Shared tail
    // ------------------------------------------------------------------

    /**
     * Log the attempt and shape the answer, identically for all four deterministic
     * methods.
     *
     * <p>What comes back is the subject's identity, not their record. "Who is this" and
     * "is this person clear" are separate questions with separate permissions and
     * separate audit trails, and answering both here would make every identity lookup
     * a criminal-record disclosure.
     */
    private Map<String, Object> finish(AuthPayload user, VerificationLog.Method method,
                                       ClearanceCheckService.Lookup lookup, String nationalIdHash,
                                       Boolean nidaMatch, Double confidence, Integer candidates,
                                       String deviceType, RequestContext ctx) {
        List<Suspect> matches = lookup.matches();
        boolean found = !matches.isEmpty();

        VerificationLog.Outcome outcome = !found
                ? VerificationLog.Outcome.NO_MATCH
                : matches.size() > 1
                    ? VerificationLog.Outcome.AMBIGUOUS
                    : VerificationLog.Outcome.RESOLVED;

        Suspect subject = found ? matches.get(0) : null;
        boolean visible = subject != null && Rbac.allowedClearances(user.clearance())
                .contains(subject.getClearanceLevel() == null
                        ? "UNCLASSIFIED" : subject.getClearanceLevel());

        UUID logId = verifications.record(user, method, outcome, nationalIdHash,
                subject == null ? null : subject.getId(), nidaMatch,
                found, confidence, candidates, deviceType, ctx);

        audit.event("IDENTITY_VERIFIED", "READ")
                .actor(user)
                .target("suspect", subject == null ? null : subject.getId())
                .classification(subject == null ? null : subject.getClearanceLevel())
                .after(Map.of(
                        "method", method.name(),
                        "outcome", outcome.name(),
                        "match_count", String.valueOf(matches.size()),
                        "nida", nidaMatch == null ? "NOT_CHECKED" : String.valueOf(nidaMatch)))
                .context(ctx).save();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("method", method.name());
        out.put("outcome", outcome.name());
        out.put("found", found);
        out.put("verification_id", logId);
        out.put("match_count", matches.size());
        // Present and always false for the deterministic methods, so a client can read
        // one field across all five rather than inferring the contract per method.
        out.put("identified", found && outcome == VerificationLog.Outcome.RESOLVED);
        out.put("requires_human_confirmation", outcome == VerificationLog.Outcome.AMBIGUOUS);
        out.put("candidates", List.of());
        // NIDA is reported as three states, not two. "Not checked" must not render as
        // "not verified" — one is an absent integration and the other is a failed check.
        out.put("nida_checked", nida.live());
        out.put("nida_match", nidaMatch);
        out.put("subject", visible ? identity(subject) : null);
        // Distinguishes "nobody" from "somebody you may not see". The clearance check is
        // where a caller learns that a withheld record exists; here they learn only that
        // this lookup cannot name them.
        out.put("withheld", found && !visible);
        return out;
    }

    /**
     * Who the person is. Never their record, and never a National ID.
     *
     * <p>The register holds only a digest, and the masked form is the most any surface
     * in this system displays.
     */
    private Map<String, Object> identity(Suspect s) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", s.getId());
        m.put("ims_reference", s.getImsReference());
        m.put("full_name", s.getFullName());
        m.put("date_of_birth", s.getDateOfBirth());
        m.put("gender", s.getGender());
        m.put("nationality", s.getNationality());
        m.put("passport_number", s.getPassportNumber());
        m.put("national_id", s.getNationalIdHash() == null ? null : "••••••••");
        return m;
    }

    // ------------------------------------------------------------------
    // Parsing
    // ------------------------------------------------------------------

    /**
     * A probe embedding from the request.
     *
     * <p>Accepted as an array of numbers. It is the only biometric datum that travels
     * <em>towards</em> the server; none ever travels back.
     */
    private static float[] embedding(Object raw) {
        if (!(raw instanceof List<?> list) || list.isEmpty()) {
            throw ApiException.badRequest(
                    "embedding must be an array of numbers, extracted on the device");
        }
        float[] out = new float[list.size()];
        for (int i = 0; i < list.size(); i++) {
            Object v = list.get(i);
            if (!(v instanceof Number n)) {
                throw ApiException.badRequest("embedding[" + i + "] is not a number");
            }
            float f = n.floatValue();
            if (Float.isNaN(f) || Float.isInfinite(f)) {
                // A NaN propagates through the dot product and sorts unpredictably —
                // it can land above the threshold and propose a stranger.
                throw ApiException.badRequest("embedding[" + i + "] is not finite");
            }
            out[i] = f;
        }
        return out;
    }

    /** A 64-character lower-case hex digest, or null. Anything else is refused. */
    private static String normaliseHash(String raw) {
        String v = trimToNull(raw);
        if (v == null) {
            return null;
        }
        String lower = v.toLowerCase(Locale.ROOT);
        if (!lower.matches("[0-9a-f]{64}")) {
            throw ApiException.badRequest(
                    "national_id_hash must be a SHA-256 hex digest — send national_id "
                            + "instead if you have the digits");
        }
        return lower;
    }

    private static UUID uuid(Object raw, String field) {
        String v = trimToNull(asString(raw));
        if (v == null) {
            throw ApiException.badRequest(field + " is required");
        }
        try {
            return UUID.fromString(v);
        } catch (IllegalArgumentException e) {
            throw ApiException.badRequest(field + " must be a UUID");
        }
    }

    private static String digits(String raw) {
        return raw == null ? "" : raw.replaceAll("\\D", "");
    }

    private static String asString(Object v) {
        return v == null ? null : String.valueOf(v);
    }

    private static String trimToNull(String v) {
        if (v == null) {
            return null;
        }
        String t = v.trim();
        return t.isEmpty() || "null".equals(t) ? null : t;
    }
}
