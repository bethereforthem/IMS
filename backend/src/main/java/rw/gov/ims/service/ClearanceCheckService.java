package rw.gov.ims.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.CommunityThreatRecord;
import rw.gov.ims.domain.CorrectionsRecord;
import rw.gov.ims.domain.IntelligenceEvent;
import rw.gov.ims.domain.PersonProfile;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.domain.TransitRecord;
import rw.gov.ims.repository.CommunityThreatRecordRepository;
import rw.gov.ims.repository.CorrectionsRecordRepository;
import rw.gov.ims.repository.IntelligenceEventRepository;
import rw.gov.ims.repository.PersonProfileRepository;
import rw.gov.ims.repository.SuspectRepository;
import rw.gov.ims.repository.TransitRecordRepository;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.Rbac;
import rw.gov.ims.service.AdverseRecordService.Item;
import rw.gov.ims.util.Hashing;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * "Is this person clear?" — the single answer, for every officer in the country.
 *
 * <p>Mandate clause 7. This is the highest-frequency operation in the system and the one
 * that most directly prevents a wanted person from moving: a village leader at a
 * community gate, a patrol officer at an urban checkpoint, a soldier at a border post
 * and an investigator at a desk all ask the same question, and before P10 they asked it
 * of three different endpoints that could disagree. {@code /patrol/screen},
 * {@code /patrol/check} and {@code /border/verify} now resolve and assess through this
 * class and shape their own legacy responses from its answer, so there is one definition
 * of clear in the estate.
 *
 * <h2>The verdict is computed before disclosure, never from it</h2>
 * <p>{@link AdverseRecordService} applies no clearance filtering by design, and neither
 * does {@link #assess}. A record the caller may not read still means the person is not
 * clear. Only afterwards does {@link #project} decide how much of the finding this
 * particular caller is told. Deciding in the other order — filtering first, then asking
 * whether anything is left — is how an under-cleared officer would be told that a
 * TOP_SECRET wanted man is clear to travel.
 *
 * <h2>Three tiers, chosen by permission, never by the client</h2>
 * <ul>
 *   <li><b>RESULT_ONLY</b> ({@code nid:scan:result_only}) — the verdict, the threat
 *       level and which institution holds the record. No identity, no reasons.</li>
 *   <li><b>STANDARD</b> ({@code nid:scan}) — the above plus what kinds of record exist
 *       and when they were made. No charges, no case content, no identity.</li>
 *   <li><b>FULL</b> ({@code suspects:read} and clearance for the subject) — the 360°
 *       profile.</li>
 * </ul>
 * <p>No request field influences this. A tier asked for in the body would be a tier an
 * attacker can ask for.
 *
 * <h2>The one deliberate existence disclosure</h2>
 * <p>P06 established that a caller below a record's classification must not learn the
 * record exists. This endpoint is the single, deliberate exception: a record above the
 * caller's clearance contributes NOT_CLEAR and sets {@code withheld}, without disclosing
 * its kind, its institution, its date or its content. The alternative is worse in both
 * directions — reporting CLEAR would send a wanted person through a checkpoint, and
 * disclosing the record would declassify it at the lowest permission in the system.
 * Every check carries {@code withheld} into the audit row, so how often the channel
 * fires is itself auditable.
 *
 * <h2>Enumeration</h2>
 * <p>Every lookup is an exact match. No prefix, no wildcard, no fuzzy fallback and no
 * "did you mean" — see {@link #resolve}. Volume is bounded by
 * {@link ClearanceCheckRateLimiter}, which also files the SIEM detection: exact matching
 * stops a caller searching the register, and only the rate limit stops them walking it.
 */
@Service
public class ClearanceCheckService {

    private static final Logger log = LoggerFactory.getLogger(ClearanceCheckService.class);

    // ------------------------------------------------------------------
    // Vocabulary
    // ------------------------------------------------------------------

    public static final String TIER_RESULT_ONLY = "RESULT_ONLY";
    public static final String TIER_STANDARD = "STANDARD";
    public static final String TIER_FULL = "FULL";

    public static final String VERDICT_CLEAR = "CLEAR";
    public static final String VERDICT_NOT_CLEAR = "NOT_CLEAR";
    public static final String VERDICT_PARTIAL = "PARTIAL";

    /** P10-only finding kinds, on top of the six {@link AdverseRecordService} owns. */
    public static final String KIND_CUSTODY = "CUSTODY";
    public static final String KIND_TRANSIT = "TRANSIT";
    public static final String KIND_COMMUNITY_THREAT = "COMMUNITY_THREAT";

    /**
     * Findings that make a person NOT CLEAR — the red verdict, meaning the state wants
     * this person.
     *
     * <p>The six from {@link AdverseRecordService} are here unchanged, because "adverse"
     * must mean the same thing at a checkpoint as it does in the transit register: a
     * person who reads adverse on one screen and clear on another is worse than either
     * answer alone. {@link #KIND_CUSTODY} joins them — somebody who should be in a cell
     * and is standing at a checkpoint instead is the strongest finding this endpoint can
     * make.
     */
    private static final Set<String> STOP_KINDS = Set.of(
            AdverseRecordService.KIND_REGISTRY_STATUS,
            AdverseRecordService.KIND_WARRANT,
            AdverseRecordService.KIND_INTERPOL,
            AdverseRecordService.KIND_WATCHLIST,
            AdverseRecordService.KIND_DESERTION,
            AdverseRecordService.KIND_CONVOCATION,
            KIND_CUSTODY);

    /**
     * Findings that make a person PARTIAL — the amber verdict, meaning note and verify,
     * not detain.
     *
     * <p>A recorded journey and an untriaged community report are both things the
     * officer should know, and neither is a reason to hold somebody: RNP records a
     * transit precisely so that lawful movement is visible, and a community report is an
     * allegation nobody has yet assessed. Colouring either red would flood every
     * checkpoint in the country with stops that end in an apology, and an officer who
     * learns that red usually means nothing stops reading red.
     */
    private static final Set<String> NOTE_KINDS = Set.of(KIND_TRANSIT, KIND_COMMUNITY_THREAT);

    /** Custody states in which the person is supposed to be held, or has fled. */
    private static final Set<String> ACTIVE_CUSTODY =
            Set.of("PRE_TRIAL", "SENTENCED", "TRANSFERRED", "ESCAPED");

    /** Transit states describing a journey under way or about to be. */
    private static final Set<String> OPEN_TRANSIT = Set.of("PLANNED", "IN_TRANSIT");

    /** Community report states nobody has closed out. */
    private static final Set<String> OPEN_COMMUNITY = Set.of("REPORTED", "UNDER_REVIEW", "ESCALATED");

    /** Registry statuses that wake the country up rather than merely being recorded. */
    private static final Set<String> ALERT_STATUSES = Set.of("WANTED", "INTERPOL_FLAGGED");

    /** Below this many digits a value cannot be a National ID. Mirrors P02's resolver. */
    private static final int MIN_ID_DIGITS = 8;

    /** Below this many digits a telephone match would be a fishing expedition. */
    private static final int MIN_PHONE_DIGITS = 9;

    private static final int MIN_NAME_LENGTH = 3;

    /**
     * Distinct people one identifier may resolve to before the answer is treated as
     * inconclusive. Duplicates exist — {@code national_id_hash} carries a NON-unique
     * index — and two people genuinely share a name.
     */
    private static final int MAX_MATCHES = 5;

    private final SuspectRepository suspects;
    private final PersonProfileRepository profiles;
    private final CorrectionsRecordRepository corrections;
    private final TransitRecordRepository transits;
    private final CommunityThreatRecordRepository communityRecords;
    private final IntelligenceEventRepository events;
    private final AdverseRecordService adverse;
    private final SightingRecorder sightings;
    private final AlertRaiser alertRaiser;
    private final AuditService audit;
    private final ClearanceCheckRateLimiter limiter;

    public ClearanceCheckService(SuspectRepository suspects,
                                 PersonProfileRepository profiles,
                                 CorrectionsRecordRepository corrections,
                                 TransitRecordRepository transits,
                                 CommunityThreatRecordRepository communityRecords,
                                 IntelligenceEventRepository events,
                                 AdverseRecordService adverse,
                                 SightingRecorder sightings,
                                 AlertRaiser alertRaiser,
                                 AuditService audit,
                                 ClearanceCheckRateLimiter limiter) {
        this.suspects = suspects;
        this.profiles = profiles;
        this.corrections = corrections;
        this.transits = transits;
        this.communityRecords = communityRecords;
        this.events = events;
        this.adverse = adverse;
        this.sightings = sightings;
        this.alertRaiser = alertRaiser;
        this.audit = audit;
        this.limiter = limiter;
    }

    // ------------------------------------------------------------------
    // Types
    // ------------------------------------------------------------------

    /** How the subject was identified. Recorded on every check. */
    public enum Method {
        NATIONAL_ID, PASSPORT, PHONE, FULL_NAME, SUBJECT_ID
    }

    /**
     * The people an identifier resolved to.
     *
     * @param matches every distinct person matched, never a "best" one — deciding which
     *                of two people the officer means is not this service's call
     */
    public record Lookup(Method method, List<Suspect> matches) {

        public boolean found() {
            return !matches.isEmpty();
        }

        public boolean ambiguous() {
            return matches.size() > 1;
        }
    }

    /**
     * Everything the register holds against one person, before any clearance filtering.
     *
     * @param incomplete a source could not answer, so "nothing found" is not the same as
     *                   "nothing there" and the verdict must not be CLEAR
     */
    public record Assessment(Suspect subject, List<Item> items, boolean incomplete) {

        public List<String> kinds() {
            return items.stream().map(Item::kind).distinct().toList();
        }
    }

    // ------------------------------------------------------------------
    // The endpoint
    // ------------------------------------------------------------------

    /**
     * Run a check and return it at the caller's tier.
     *
     * <p>Order matters here and is not incidental:
     * <ol>
     *   <li>the tier is settled from the caller's permissions before anything is read,
     *       so a role that may not ask at all never reaches the register;</li>
     *   <li>the rate limiter admits or refuses <em>before</em> the lookup, so a refused
     *       caller learns nothing — a limit applied after the query would still answer
     *       one identifier per request through the timing of the refusal;</li>
     *   <li>the check is audited on every path, including refusal and no-match.</li>
     * </ol>
     */
    @Transactional
    public Map<String, Object> check(AuthPayload user, Map<String, Object> body,
                                     RequestContext ctx) {
        String maxTier = maxTierFor(user);
        if (maxTier == null) {
            // Not reachable through the controller, which gates on the same permissions.
            // Kept because the service is also called from the patrol and border paths.
            throw ApiException.forbidden(
                    "Your role cannot run a clearance check");
        }

        ClearanceCheckRateLimiter.Decision decision = limiter.admit(user);
        if (!decision.allowed()) {
            audit.event("CLEARANCE_CHECK_DENIED", "READ")
                    .actor(user)
                    .after(Map.of("reason", "RATE_LIMIT",
                            "checks_in_window", decision.count(),
                            "retry_after_seconds", decision.retryAfter()))
                    .context(ctx).save();
            throw ApiException.tooManyRequests(
                    "Clearance-check rate limit reached. Try again in "
                            + decision.retryAfter() + " seconds.");
        }

        Lookup lookup = resolve(body);
        limiter.recordOutcome(user, lookup.found());

        OffsetDateTime checkedAt = OffsetDateTime.now();

        if (!lookup.found()) {
            // A person the register has never heard of is clear. That is the answer the
            // mandate asks for and it is also the only one that does not disclose the
            // difference between "unknown" and "known but withheld" — both return the
            // same shape, and only the verdict differs.
            audit.event("CLEARANCE_CHECK", "READ")
                    .actor(user)
                    .after(auditState(lookup, null, VERDICT_CLEAR, maxTier,
                            false, false, decision.count()))
                    .context(ctx).save();
            Map<String, Object> out = shell(VERDICT_CLEAR, maxTier, false, checkedAt);
            out.put("subject_status", null);
            out.put("threat_level", null);
            out.put("owning_institution", null);
            out.put("withheld", false);
            return out;
        }

        List<Assessment> assessments = lookup.matches().stream().map(this::assess).toList();

        // The worst answer across every person the identifier matched. An officer holding
        // one document must not be told "clear" because the first of two files with that
        // name happens to be clean.
        Assessment worst = assessments.stream()
                .max(java.util.Comparator.comparingInt(a -> verdictRank(verdictFor(a, false))))
                .orElseThrow();

        String verdict = verdictFor(worst, lookup.ambiguous());
        Map<String, Object> out = project(user, lookup, worst, verdict, maxTier, checkedAt);

        boolean withheld = Boolean.TRUE.equals(out.get("withheld"));
        UUID eventId = null;
        if (VERDICT_NOT_CLEAR.equals(verdict)) {
            eventId = recordSighting(user, worst, lookup, body, ctx);
            raiseIfAlertable(user, worst, eventId, body);
        }

        audit.event("CLEARANCE_CHECK", "READ")
                .actor(user)
                .target("suspect", worst.subject().getId())
                .classification(worst.subject().getClearanceLevel())
                .after(auditState(lookup, worst, verdict, (String) out.get("tier"),
                        withheld, eventId != null, decision.count()))
                .context(ctx).save();

        return out;
    }

    // ------------------------------------------------------------------
    // Resolution — exact, and only exact
    // ------------------------------------------------------------------

    /**
     * Turn one identifier into the people it names.
     *
     * <p>Exactly one identifier per request. Accepting several would let a caller probe
     * two spaces per call and would make the audit row ambiguous about which one
     * answered.
     *
     * <p><b>There is no partial matching anywhere in here.</b> Names are compared with
     * {@code lower(a) = lower(b)}, National IDs and passports by exact value, telephones
     * by a nine-digit suffix of the digits alone. Nothing accepts a prefix, a wildcard or
     * a similarity threshold, and nothing returns candidates when the match fails. A
     * lookup that answers "close enough" is a registry-enumeration oracle wearing a
     * different hat, and this endpoint is reachable by the lowest permission in the
     * system.
     */
    @Transactional(readOnly = true)
    public Lookup resolve(Map<String, Object> body) {
        // Normalised to empty rather than null so the branches below can test
        // emptiness without each one having to remember a null check.
        String nationalId = digits(asString(body.get("national_id")));
        String passport = orEmpty(trimToNull(asString(body.get("passport"))));
        String phone = digits(asString(body.get("phone")));
        String fullName = orEmpty(trimToNull(asString(body.get("full_name"))));
        String subjectId = orEmpty(trimToNull(asString(body.get("subject_id"))));

        int supplied = 0;
        for (String v : List.of(nationalId, passport, phone, fullName, subjectId)) {
            if (!v.isEmpty()) {
                supplied++;
            }
        }
        if (supplied == 0) {
            throw ApiException.badRequest(
                    "Provide exactly one of national_id, passport, phone, full_name or subject_id");
        }
        if (supplied > 1) {
            throw ApiException.badRequest(
                    "Provide only one identifier per check");
        }

        if (!subjectId.isEmpty()) {
            UUID id;
            try {
                id = UUID.fromString(subjectId);
            } catch (IllegalArgumentException e) {
                throw ApiException.badRequest("subject_id must be a UUID");
            }
            return new Lookup(Method.SUBJECT_ID,
                    suspects.findById(id).map(List::of).orElse(List.of()));
        }

        if (!nationalId.isEmpty()) {
            if (nationalId.length() < MIN_ID_DIGITS) {
                throw ApiException.badRequest(
                        "A National ID must be at least " + MIN_ID_DIGITS + " digits");
            }
            // A list, never a single-row fetch. The index on national_id_hash is NOT
            // unique, and a lookup that throws on the second row gets read by its caller
            // as "no match" — which at a checkpoint is a wanted person walking through.
            // This has been a live bug in both patrol lookups.
            return new Lookup(Method.NATIONAL_ID,
                    capped(suspects.findByNationalIdHash(Hashing.sha256Hex(nationalId))));
        }

        if (!passport.isEmpty()) {
            return new Lookup(Method.PASSPORT, capped(suspects.findByPassportNumber(passport)));
        }

        if (!phone.isEmpty()) {
            if (phone.length() < MIN_PHONE_DIGITS) {
                throw ApiException.badRequest(
                        "A telephone number must be at least " + MIN_PHONE_DIGITS + " digits");
            }
            String suffix = phone.substring(phone.length() - MIN_PHONE_DIGITS);
            List<Suspect> byPhone = new ArrayList<>();
            for (PersonProfile p : profiles.findByTelephoneDigits(suffix, MAX_MATCHES)) {
                suspects.findById(p.getSuspectId()).ifPresent(byPhone::add);
            }
            return new Lookup(Method.PHONE, capped(byPhone));
        }

        String name = fullName;
        if (name.length() < MIN_NAME_LENGTH) {
            throw ApiException.badRequest(
                    "A name must be at least " + MIN_NAME_LENGTH + " characters");
        }
        if (name.indexOf('%') >= 0 || name.indexOf('_') >= 0) {
            // findByFullNameIgnoreCase compares with equality, so these are not
            // interpreted — refused anyway so that a future switch to a LIKE-based
            // query cannot quietly turn this into a wildcard search.
            throw ApiException.badRequest("A name may not contain wildcard characters");
        }
        return new Lookup(Method.FULL_NAME, capped(suspects.findByFullNameIgnoreCase(name)));
    }

    /**
     * Resolve a person from an already-computed National ID digest.
     *
     * <p>For P11: a device that scanned an ID card hashes the digits where it read
     * them and sends only the digest, so the plaintext never crosses the network at
     * all. That path needs a lookup that does not expect to do the hashing itself.
     *
     * <p><b>Deliberately not reachable from {@link #resolve}'s request body.</b> The
     * clearance-check endpoint accepts five identifiers and a digest is not one of
     * them: it would widen a public, minimally-permissioned surface with an input
     * shape nothing in the UI produces, for no gain — anybody holding the digest
     * holds the digits, and can send those.
     */
    @Transactional(readOnly = true)
    public Lookup resolveByNationalIdHash(String nationalIdHash) {
        if (nationalIdHash == null || !nationalIdHash.matches("[0-9a-f]{64}")) {
            throw ApiException.badRequest("national_id_hash must be a SHA-256 hex digest");
        }
        // A list, for the same reason as everywhere else: national_id_hash carries a
        // NON-unique index and a single-row fetch reads a duplicate as "no match".
        return new Lookup(Method.NATIONAL_ID,
                capped(suspects.findByNationalIdHash(nationalIdHash)));
    }

    // ------------------------------------------------------------------
    // Assessment — no clearance filtering, deliberately
    // ------------------------------------------------------------------

    /**
     * Everything the register holds against one person.
     *
     * <p>Six of the nine kinds come from {@link AdverseRecordService}, unchanged, so the
     * checkpoint and the transit register cannot drift apart on what "adverse" means.
     * The three added here — custody, transit and community reports — are P10's, and are
     * deliberately not pushed down into that service: adding them there would change
     * what the transit register calls adverse, and a movement record counting itself as
     * a reason not to move is circular.
     *
     * <p>Sources whose table may not exist yet degrade to {@code incomplete} rather than
     * failing the check or being silently skipped. A checkpoint that answers "the
     * register could not tell me" is useful; one that answers "clear" because a
     * migration has not been applied is dangerous.
     */
    @Transactional(readOnly = true)
    public Assessment assess(Suspect subject) {
        if (subject == null) {
            return new Assessment(null, List.of(), false);
        }

        List<Item> items = new ArrayList<>(adverse.check(subject.getId()).items());
        boolean incomplete = false;

        String subjectClearance = subject.getClearanceLevel() == null
                ? "UNCLASSIFIED" : subject.getClearanceLevel();

        // ── Custody ──────────────────────────────────────────────────────────
        try {
            for (CorrectionsRecord c : corrections.findBySuspectIdOrderByIntakeDateDesc(subject.getId())) {
                if (!ACTIVE_CUSTODY.contains(c.getCustodyStatus())) {
                    continue;
                }
                boolean escaped = "ESCAPED".equals(c.getCustodyStatus());
                items.add(new Item(KIND_CUSTODY, escaped ? "CRITICAL" : "HIGH",
                        "RCS", c.getIntakeDate(), c.getCustodyStatus(),
                        c.getFacilityName(), c.getOffenseDescription(),
                        // corrections_records carries no classification of its own, so a
                        // custody spell is as protected as the person it is about.
                        subjectClearance, "corrections:read"));
            }
        } catch (RuntimeException e) {
            log.warn("[clearance-check] custody unreadable for {}: {}", subject.getId(), e.toString());
            incomplete = true;
        }

        // ── Movement ─────────────────────────────────────────────────────────
        try {
            // Clearance null on purpose, exactly as in AdverseRecordService: a journey
            // the caller cannot read is still a journey.
            for (TransitRecord t : transits.findForProfile(subject.getId(), null)) {
                if (!OPEN_TRANSIT.contains(t.getStatus())) {
                    continue;
                }
                items.add(new Item(KIND_TRANSIT, "MEDIUM",
                        t.getInstitution(), t.getDepartureAt(), t.getStatus(),
                        t.getDestinationDistrict(), t.getPurpose(),
                        t.getClearanceLevel() == null ? "CONFIDENTIAL" : t.getClearanceLevel(),
                        "transit:read"));
            }
        } catch (RuntimeException e) {
            log.warn("[clearance-check] transit unreadable for {}: {}", subject.getId(), e.toString());
            incomplete = true;
        }

        // ── Community reports ────────────────────────────────────────────────
        try {
            if (communityRecords.tableExists()) {
                for (CommunityThreatRecord r : communityRecords.findForProfile(subject.getId(), null)) {
                    if (!OPEN_COMMUNITY.contains(r.getStatus())) {
                        continue;
                    }
                    items.add(new Item(KIND_COMMUNITY_THREAT, "MEDIUM",
                            r.getInstitution(), r.getReportedAt(), r.getStatus(),
                            r.getInsecurityType(), r.getDescription(),
                            r.getClearanceLevel() == null ? "UNCLASSIFIED" : r.getClearanceLevel(),
                            "community_threat:read"));
                }
            } else {
                // community_register_migration.sql not applied. Not a failure — the
                // register simply has no community half yet — so this is not counted
                // as an unreadable source.
                log.debug("[clearance-check] community_threat_records absent");
            }
        } catch (RuntimeException e) {
            log.warn("[clearance-check] community reports unreadable for {}: {}",
                    subject.getId(), e.toString());
            incomplete = true;
        }

        return new Assessment(subject, List.copyOf(items), incomplete);
    }

    // ------------------------------------------------------------------
    // Verdict
    // ------------------------------------------------------------------

    /**
     * The verdict, from every finding — including the ones this caller may not see.
     *
     * <p>NOT_CLEAR beats PARTIAL beats CLEAR. Nothing softens a stop: an inconclusive
     * source or a second matching person can turn a green into an amber, never a red
     * into an amber.
     */
    private String verdictFor(Assessment assessment, boolean ambiguous) {
        boolean stop = assessment.items().stream().anyMatch(i -> STOP_KINDS.contains(i.kind()));
        if (stop) {
            return VERDICT_NOT_CLEAR;
        }
        boolean note = assessment.items().stream().anyMatch(i -> NOTE_KINDS.contains(i.kind()));
        if (note || ambiguous || assessment.incomplete()) {
            return VERDICT_PARTIAL;
        }
        return VERDICT_CLEAR;
    }

    private static int verdictRank(String verdict) {
        return switch (verdict) {
            case VERDICT_NOT_CLEAR -> 2;
            case VERDICT_PARTIAL -> 1;
            default -> 0;
        };
    }

    // ------------------------------------------------------------------
    // Tiering and projection
    // ------------------------------------------------------------------

    /**
     * The most this role may ever be told, from permissions alone.
     *
     * <p>{@code null} means the role may not run a check at all. Only SYSTEM_ADMIN falls
     * there, and deliberately: the administrator manages accounts and infrastructure and
     * holds no permission over intelligence content anywhere else in the system
     * (PROJECT_GUIDE §6.7). Handing them an oracle over the register — with no clearance
     * and no institution to scope it — would be the largest privilege grant in the
     * estate, made by the role best placed to grant themselves anything else.
     */
    public static String maxTierFor(AuthPayload user) {
        if (user == null) {
            return null;
        }
        if (user.can("suspects:read")) {
            return TIER_FULL;
        }
        if (user.can("nid:scan")) {
            return TIER_STANDARD;
        }
        if (user.can("nid:scan:result_only")) {
            return TIER_RESULT_ONLY;
        }
        return null;
    }

    /**
     * The tier this caller gets for this subject.
     *
     * <p>Permissions set the ceiling; the subject's own classification can lower it. A
     * caller cleared below the file in front of them drops to RESULT_ONLY however many
     * permissions they hold — everything the richer tiers would say is an attribute of a
     * record they may not read.
     */
    private String effectiveTier(AuthPayload user, Suspect subject, String maxTier) {
        if (subject == null) {
            return maxTier;
        }
        if (!maySeeSubject(user, subject)) {
            return TIER_RESULT_ONLY;
        }
        return maxTier;
    }

    private boolean maySeeSubject(AuthPayload user, Suspect subject) {
        String level = subject.getClearanceLevel() == null
                ? "UNCLASSIFIED" : subject.getClearanceLevel();
        return user.can("suspects:classify")
                || Rbac.clearanceRank(user.clearance()) >= Rbac.clearanceRank(level);
    }

    /**
     * Whether this caller may be told a particular record exists.
     *
     * <p>Two independent gates, both of which must open: the permission that governs the
     * record type, and clearance for the record's own classification. A record that
     * fails either is not listed and not counted — it contributes to the verdict and
     * sets {@code withheld}, and that is all the caller learns about it.
     */
    private boolean mayDisclose(AuthPayload user, Item item) {
        if (item.requiredPermission() != null && !user.can(item.requiredPermission())) {
            return false;
        }
        String level = item.clearanceLevel() == null ? "UNCLASSIFIED" : item.clearanceLevel();
        return user.can("suspects:classify")
                || Rbac.clearanceRank(user.clearance()) >= Rbac.clearanceRank(level);
    }

    /** Build the response the caller is entitled to. */
    private Map<String, Object> project(AuthPayload user, Lookup lookup, Assessment assessment,
                                        String verdict, String maxTier, OffsetDateTime checkedAt) {
        Suspect subject = assessment.subject();
        String tier = effectiveTier(user, subject, maxTier);
        boolean subjectVisible = maySeeSubject(user, subject);

        List<Item> disclosed = subjectVisible
                ? assessment.items().stream().filter(i -> mayDisclose(user, i)).toList()
                : List.of();
        boolean withheld = disclosed.size() < assessment.items().size();

        Map<String, Object> out = shell(verdict, tier, true, checkedAt);
        out.put("ambiguous", lookup.ambiguous());
        out.put("inconclusive", assessment.incomplete());

        // RESULT_ONLY: the verdict, how dangerous, who holds the file, and the registry
        // status. Nothing else, ever — and not even that much when the subject is above
        // the caller's clearance, because every one of these is an attribute of a record
        // the caller may not read.
        //
        // `subject_status` is here for parity, not as a widening: /patrol/screen has
        // always returned it to `nid:scan:result_only`, and it is what tells a village
        // leader the difference between "known to the police" and "wanted — do not
        // approach". Withholding it here while the older endpoint discloses it would
        // make the unified check the weaker of the two and give every village leader a
        // reason to keep using the surface P10 exists to replace.
        out.put("subject_status", subjectVisible ? subject.getStatus() : null);
        out.put("threat_level", subjectVisible ? subject.getThreatLevel() : null);
        out.put("owning_institution", subjectVisible ? subject.getOwningInstitution() : null);
        out.put("withheld", withheld);

        if (TIER_RESULT_ONLY.equals(tier)) {
            return out;
        }

        // STANDARD: what kinds of record exist and when. No charges, no case content,
        // no identity — an officer learns there is a warrant, not what it is for.
        out.put("kinds", disclosed.stream().map(Item::kind).distinct().toList());
        out.put("record_count", disclosed.size());
        out.put("records", disclosed.stream()
                .map(i -> summary(i, TIER_FULL.equals(tier)))
                .toList());

        if (!TIER_FULL.equals(tier)) {
            return out;
        }

        // FULL: the 360° profile. The National ID is masked here as it is everywhere
        // else — the register stores only its SHA-256 digest and no tier returns the
        // digits.
        out.put("subject", subjectDetail(subject));
        out.put("reasons", disclosed.stream().map(ClearanceCheckService::reason).toList());
        return out;
    }

    private Map<String, Object> shell(String verdict, String tier, boolean found,
                                      OffsetDateTime checkedAt) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("verdict", verdict);
        out.put("clear", VERDICT_CLEAR.equals(verdict));
        out.put("tier", tier);
        out.put("found", found);
        out.put("checked_at", checkedAt);
        return out;
    }

    /** One record, at the level of detail the tier allows. */
    private static Map<String, Object> summary(Item item, boolean full) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("kind", item.kind());
        m.put("severity", item.severity());
        m.put("institution", item.institution());
        m.put("recorded_at", item.recordedAt());
        m.put("status", item.status());
        if (full) {
            m.put("reference", item.reference());
            m.put("detail", item.detail());
            m.put("classification", item.clearanceLevel());
        }
        return m;
    }

    private static String reason(Item item) {
        return switch (item.kind()) {
            case AdverseRecordService.KIND_REGISTRY_STATUS ->
                    "Registry status is " + item.status();
            case AdverseRecordService.KIND_WARRANT ->
                    "Active " + orDefault(item.status(), "ARREST") + " warrant"
                            + (item.reference() == null ? "" : " (" + item.reference() + ")");
            case AdverseRecordService.KIND_INTERPOL ->
                    "Subject of an INTERPOL " + orDefault(item.status(), "notice");
            case AdverseRecordService.KIND_WATCHLIST -> "Named on a watchlist";
            case AdverseRecordService.KIND_DESERTION ->
                    "Outstanding desertion from " + orDefault(item.institution(), "an institution");
            case AdverseRecordService.KIND_CONVOCATION ->
                    "Failed to answer a convocation"
                            + (item.reference() == null ? "" : " (" + item.reference() + ")");
            case KIND_CUSTODY -> "ESCAPED".equals(item.status())
                    ? "Escaped from custody at " + orDefault(item.reference(), "an RCS facility")
                    : "Recorded in custody (" + item.status() + ")";
            case KIND_TRANSIT ->
                    "Journey recorded by " + orDefault(item.institution(), "RNP")
                            + (item.reference() == null ? "" : " to " + item.reference());
            case KIND_COMMUNITY_THREAT ->
                    "Open community report" + (item.reference() == null
                            ? "" : " (" + item.reference().replace('_', ' ').toLowerCase(Locale.ROOT) + ")");
            default -> item.kind();
        };
    }

    private Map<String, Object> subjectDetail(Suspect s) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", s.getId());
        m.put("ims_reference", s.getImsReference());
        m.put("full_name", s.getFullName());
        m.put("status", s.getStatus());
        m.put("threat_level", s.getThreatLevel());
        m.put("owning_institution", s.getOwningInstitution());
        m.put("clearance_level", s.getClearanceLevel());
        m.put("date_of_birth", s.getDateOfBirth());
        m.put("nationality", s.getNationality());
        m.put("gender", s.getGender());
        m.put("passport_number", s.getPassportNumber());
        // Never the digits, at any tier: suspects holds only a SHA-256 digest, and a
        // masked form is the most any surface in this system displays.
        m.put("national_id", s.getNationalIdHash() == null ? null : "••••••••");
        return m;
    }

    // ------------------------------------------------------------------
    // Sighting, alert, audit
    // ------------------------------------------------------------------

    /**
     * Record where this person was seen.
     *
     * <p>Only on NOT_CLEAR, which is what the data-protection rule requires: GPS from an
     * encounter with somebody who has no criminal record is discarded, never persisted
     * (PROJECT_GUIDE §3.2, §9.4). The database trigger on {@code intelligence_events}
     * turns this row into a {@code location_records} entry, which is where the movement
     * trail for wanted people comes from.
     *
     * <p>The audit row is written for every check regardless, GPS included. That is the
     * officer's location attached to the officer's action, not a citizen's — and P10
     * requires every check to be accountable, cleared or not.
     */
    private UUID recordSighting(AuthPayload user, Assessment assessment, Lookup lookup,
                                Map<String, Object> body, RequestContext ctx) {
        try {
            IntelligenceEvent event = new IntelligenceEvent();
            // NID_SCAN for a scanned identity document, NID_MANUAL for anything typed.
            // BORDER_SCAN is NOT used: it is absent from the source_tag enum in
            // supabase_migration.sql and writing it fails the insert.
            event.setSourceTag(lookup.method() == Method.NATIONAL_ID ? "NID_SCAN" : "NID_MANUAL");
            event.setSuspectId(assessment.subject().getId());
            event.setOfficerId(user.userId());
            event.setInstitution(user.institution());
            // Body coordinates first, then the X-GPS-Lat / X-GPS-Lng headers that
            // useGeoAudit attaches to every request on web and the location provider
            // attaches on mobile. Reading only the body meant a client that shares its
            // position the way the rest of the system expects still produced a sighting
            // with no position — and the location trail for wanted people is built from
            // exactly these rows.
            event.setLocationLat(firstNonNull(asDecimal(body.get("location_lat")),
                    ctx == null ? null : ctx.gpsLat()));
            event.setLocationLng(firstNonNull(asDecimal(body.get("location_lng")),
                    ctx == null ? null : ctx.gpsLng()));
            event.setLocationDescription(trimToNull(asString(body.get("location_description"))));
            event.setCriminalRecordFound(true);
            event.setAlertGenerated(false);
            event.setConfidence(lookup.method() == Method.FULL_NAME
                    ? new BigDecimal("0.8") : BigDecimal.ONE);
            event.setNotes("Clearance check by " + user.institution() + " ("
                    + lookup.method() + " match)");
            event.setEventTimestamp(OffsetDateTime.now());
            event.setCreatedAt(OffsetDateTime.now());
            // Committed in its own transaction before the alert below is allowed to
            // reference it — see SightingRecorder for why an uncommitted row makes the
            // alert insert fail its foreign key and 500 the whole check.
            return sightings.record(event);
        } catch (RuntimeException e) {
            // The answer the officer needs is already computed. Losing the sighting must
            // not lose the check.
            log.warn("[clearance-check] sighting not recorded: {}", e.toString());
            return null;
        }
    }

    /**
     * Wake the responders when the finding is one somebody must act on now.
     *
     * <p>Targeted, not broadcast: the institution holding the file, the police who
     * respond, and NISS who coordinate. A broadcast would put every wanted-person
     * sighting in the country on every dashboard, which is how an alert feed becomes
     * something nobody reads.
     */
    private void raiseIfAlertable(AuthPayload user, Assessment assessment, UUID eventId,
                                  Map<String, Object> body) {
        Suspect subject = assessment.subject();
        boolean wanted = ALERT_STATUSES.contains(subject.getStatus());
        boolean interpol = assessment.items().stream()
                .anyMatch(i -> AdverseRecordService.KIND_INTERPOL.equals(i.kind()));
        boolean escaped = assessment.items().stream()
                .anyMatch(i -> KIND_CUSTODY.equals(i.kind()) && "ESCAPED".equals(i.status()));

        if (!wanted && !interpol && !escaped) {
            return;
        }

        List<String> reasons = new ArrayList<>();
        if (wanted) {
            reasons.add(subject.getStatus().replace('_', ' '));
        }
        if (interpol) {
            reasons.add("INTERPOL NOTICE");
        }
        if (escaped) {
            reasons.add("ESCAPED CUSTODY");
        }

        Set<String> targets = new LinkedHashSet<>();
        targets.add("RNP");
        targets.add("NISS");
        String owner = subject.getOwningInstitution();
        if (owner != null && !owner.isBlank()) {
            targets.add(owner);
        }
        // The checking officer's own institution, so the post that found them sees the
        // alert it just caused.
        if (user.institution() != null && INSTITUTIONS.contains(user.institution())) {
            targets.add(user.institution());
        }
        targets.retainAll(INSTITUTIONS);

        String where = trimToNull(asString(body.get("location_description")));
        UUID alertId = alertRaiser.raiseTargeted(eventId, subject.getId(), "CRITICAL",
                "NID_SCAN",
                "CHECKPOINT — " + String.join(" · ", reasons),
                user.institution() + " officer " + user.badgeNumber()
                        + " ran a clearance check that matched a " + String.join(", ", reasons)
                        + " record." + (where == null ? "" : " Location: " + where + ".")
                        + " Immediate response required.",
                List.copyOf(targets), true, subject.getFullName(), OffsetDateTime.now());

        if (alertId != null) {
            sightings.markAlerted(eventId);
        }
    }

    /** Institutions that can be named in {@code target_institutions} (institution_type). */
    private static final Set<String> INSTITUTIONS =
            Set.of("RNP", "RIB", "RDF", "NISS", "RCS", "VILLAGE_LEADER", "INTERNATIONAL");

    /**
     * What goes in the audit row.
     *
     * <p>The full, unfiltered kinds — the audit is the record of what the register
     * actually held, not of what this caller was shown, and an investigation into a
     * missed stop needs the former. The identifier itself never appears: a plaintext
     * National ID is not stored anywhere in this system and an audit table is not an
     * exception to that.
     */
    private Map<String, Object> auditState(Lookup lookup, Assessment assessment, String verdict,
                                           String tier, boolean withheld, boolean sighted,
                                           int checksInWindow) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("method", lookup.method().name());
        m.put("verdict", verdict);
        m.put("tier", tier);
        m.put("found", lookup.found());
        m.put("match_count", lookup.matches().size());
        m.put("kinds", assessment == null ? List.of() : assessment.kinds());
        // The deliberate existence-disclosure channel, recorded every time it fires.
        m.put("withheld", withheld);
        m.put("inconclusive", assessment != null && assessment.incomplete());
        m.put("sighting_recorded", sighted);
        m.put("checks_in_window", checksInWindow);
        return m;
    }

    // ------------------------------------------------------------------
    // Small helpers
    // ------------------------------------------------------------------

    private static List<Suspect> capped(List<Suspect> matches) {
        return matches.size() <= MAX_MATCHES ? matches : matches.subList(0, MAX_MATCHES);
    }

    private static String digits(String raw) {
        return raw == null ? "" : raw.replaceAll("\\D", "");
    }

    private static BigDecimal firstNonNull(BigDecimal a, BigDecimal b) {
        return a != null ? a : b;
    }

    private static String orEmpty(String v) {
        return v == null ? "" : v;
    }

    private static String orDefault(String v, String fallback) {
        return v == null || v.isBlank() ? fallback : v;
    }

    private static BigDecimal asDecimal(Object v) {
        if (v == null) {
            return null;
        }
        if (v instanceof Number n) {
            return new BigDecimal(n.toString());
        }
        String s = String.valueOf(v).trim();
        if (s.isEmpty() || "null".equals(s)) {
            return null;
        }
        try {
            return new BigDecimal(s);
        } catch (NumberFormatException e) {
            return null;
        }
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
