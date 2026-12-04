package rw.gov.ims.intel.search;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.domain.Case;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.intel.Identity;
import rw.gov.ims.intel.IntelAccess;
import rw.gov.ims.intel.Timestamps;
import rw.gov.ims.intel.graph.IntelContext;
import rw.gov.ims.intel.model.GraphNode;
import rw.gov.ims.intel.model.NodeIds;
import rw.gov.ims.intel.model.Provenance;
import rw.gov.ims.intel.model.QueryKinds;
import rw.gov.ims.intel.model.SearchFilters;
import rw.gov.ims.intel.model.SearchHit;
import rw.gov.ims.intel.registry.RosterEntry;
import rw.gov.ims.intel.source.Json;
import rw.gov.ims.intel.source.ReportPerson;
import rw.gov.ims.intel.source.SourceIndex;
import rw.gov.ims.repository.CaseRepository;
import rw.gov.ims.repository.SuspectRepository;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * The unified intelligence search (spec §1).
 *
 * <p>One query string is classified into every identifier kind it could plausibly be, and
 * each kind runs its own lookup. Results are merged onto graph nodes and scored, so a
 * single search box handles a name, an NID, a telephone, a plate, a case reference and a
 * district without the user choosing a mode.
 *
 * <p><strong>Scoping.</strong> The search deliberately does <em>not</em> restrict to the
 * caller's own institution. It restricts to what the caller's permissions allow, enforced
 * per record — records the caller may not read still appear as restricted stubs so a
 * cross-institution lead is never silently invisible.
 *
 * <p>Ported from {@code web/src/lib/intel/search.ts}.
 */
@Service
public class IntelSearchService {

    public static final int DEFAULT_LIMIT = 40;
    private static final int PER_KIND_LIMIT = 25;
    private static final int MIN_QUERY_LENGTH = 2;

    private final SuspectRepository suspects;
    private final CaseRepository cases;

    public IntelSearchService(SuspectRepository suspects, CaseRepository cases) {
        this.suspects = suspects;
        this.cases = cases;
    }

    public record Result(List<SearchHit> hits, List<String> kinds, int total, int restrictedCount) {
        public static Result empty() {
            return new Result(List.of(), List.of(), 0, 0);
        }
    }

    @Transactional(readOnly = true)
    public Result search(IntelContext ctx, String rawQuery, SearchFilters filters, int limit) {
        String q = rawQuery == null ? "" : rawQuery.trim();
        if (q.length() < MIN_QUERY_LENGTH) {
            return Result.empty();
        }

        List<String> kinds = Identity.classifyQuery(q);
        Accumulator acc = new Accumulator();
        String term = safeTerm(q);
        Map<String, GraphNode> caseNodeCache = new HashMap<>();

        if (kinds.contains(QueryKinds.NID)) {
            matchNationalId(ctx, acc, q, caseNodeCache);
        }
        if (kinds.contains(QueryKinds.PASSPORT) && ctx.access().canSuspects()) {
            matchPassport(ctx, acc, q);
        }
        if (kinds.contains(QueryKinds.PHONE)) {
            matchPhone(ctx, acc, q, caseNodeCache);
        }
        if (kinds.contains(QueryKinds.EMAIL)) {
            matchEmail(ctx, acc, q, caseNodeCache);
        }
        if (kinds.contains(QueryKinds.VEHICLE)) {
            matchVehicle(ctx, acc, q, caseNodeCache);
        }
        if (kinds.contains(QueryKinds.IMS_REFERENCE) || kinds.contains(QueryKinds.CASE_REFERENCE)
                || kinds.contains(QueryKinds.FREE) || kinds.contains(QueryKinds.NAME)) {
            matchReferences(ctx, acc, q, term);
        }
        if (kinds.contains(QueryKinds.NAME) && ctx.access().canSuspects()) {
            matchNames(ctx, acc, q, term);
        }
        if (ctx.access().canCases() && (kinds.contains(QueryKinds.NAME)
                || kinds.contains(QueryKinds.FREE) || kinds.contains(QueryKinds.LOCATION))) {
            matchCaseText(ctx, acc, q, term);
        }
        if (kinds.contains(QueryKinds.LOCATION)) {
            matchLocations(ctx, acc, q);
        }
        if (kinds.contains(QueryKinds.DATE) && ctx.access().canCases()) {
            matchDates(ctx, acc, q);
        }

        List<SearchHit> all = new ArrayList<>();
        int restricted = 0;
        for (SearchHit hit : acc.hits.values()) {
            if (!hitPassesFilters(filters, hit.getNode())) {
                continue;
            }
            all.add(hit);
            if (hit.getNode().isRestricted()) {
                restricted++;
            }
        }
        all.sort(Comparator.comparingDouble((SearchHit h) -> -h.getScore())
                .thenComparing(h -> h.getNode().getLabel(),
                        Comparator.nullsLast(Comparator.naturalOrder())));

        List<SearchHit> page = all.size() > limit ? all.subList(0, limit) : all;
        return new Result(page, kinds, all.size(), restricted);
    }

    // ── National ID ────────────────────────────────────────────────────────

    private void matchNationalId(IntelContext ctx, Accumulator acc, String q,
                                 Map<String, GraphNode> caseCache) {
        String digits = Identity.normalizeNid(q);
        if (digits == null || !ctx.access().canSuspects()) {
            return;
        }
        String hash = Identity.hashNid(digits);

        for (RosterEntry entry : ctx.roster().byNidHash(hash)) {
            acc.record(new SearchHit(personHitNode(ctx, entry), 1,
                    "National ID exact match", QueryKinds.NID));
        }

        List<SourceIndex.Posting> postings = ctx.index().byNidHash(hash);
        // The NID itself is an entity — it may connect people the registry has not merged.
        if (!ctx.roster().byNidHash(hash).isEmpty() || !postings.isEmpty()) {
            GraphNode node = GraphNode.of(NodeIds.NID, hash, Identity.maskNid(digits))
                    .sublabel("National identity number")
                    .prop("masked", Identity.maskNid(digits))
                    .prop("hash_prefix", hash.substring(0, Math.min(12, hash.length())))
                    .provenance(Provenance.of("suspects", "", "National ID reference"))
                    .degree(0)
                    .build();
            acc.record(new SearchHit(node, 1, "National ID exact match", QueryKinds.NID));
        }

        int n = 0;
        for (SourceIndex.Posting posting : postings) {
            if (n++ >= PER_KIND_LIMIT) {
                break;
            }
            if (posting.person() == null) {
                continue;
            }
            GraphNode caseNode = caseNodeById(ctx, caseCache, posting.person().caseId());
            if (caseNode != null) {
                acc.record(new SearchHit(caseNode, 0.95,
                        "National ID appears in the investigation report for "
                                + orDefault(posting.person().caseReference(), "this case"),
                        QueryKinds.NID));
            }
        }
    }

    private void matchPassport(IntelContext ctx, Accumulator acc, String q) {
        String pp = Identity.normalizePassport(q);
        if (pp == null) {
            return;
        }
        for (RosterEntry entry : ctx.roster().byPassport(pp)) {
            acc.record(new SearchHit(personHitNode(ctx, entry), 1,
                    "Passport number exact match", QueryKinds.PASSPORT));
        }
    }

    // ── Telephone ──────────────────────────────────────────────────────────

    private void matchPhone(IntelContext ctx, Accumulator acc, String q,
                            Map<String, GraphNode> caseCache) {
        String phone = Identity.normalizePhone(q);
        if (phone == null) {
            return;
        }
        List<SourceIndex.Posting> postings = ctx.index().byPhone(phone);
        List<RosterEntry> rosterHits = ctx.roster().byPhone(phone);
        if (postings.isEmpty() && rosterHits.isEmpty()) {
            return;
        }

        GraphNode node = GraphNode.of(NodeIds.PHONE, phone, Identity.formatPhone(phone))
                .sublabel("Appears in " + (postings.size() + rosterHits.size()) + " record(s)")
                .prop("number", Identity.formatPhone(phone))
                .prop("normalized", phone)
                .provenance(Provenance.of("intelligence_events", "", "Telephone reference"))
                .degree(0)
                .build();
        acc.record(new SearchHit(node, 1, "Telephone number exact match", QueryKinds.PHONE));

        int n = 0;
        for (RosterEntry entry : rosterHits) {
            if (n++ >= PER_KIND_LIMIT) {
                break;
            }
            // A registry phone comes either from the civil profile — a recorded contact
            // number — or from prose in the notes, which is an unverified mention.
            boolean onProfile = entry.getProfile() != null
                    && (phone.equals(Identity.normalizePhone(entry.getProfile().getTelephone()))
                        || phone.equals(Identity.normalizePhone(
                                entry.getProfile().getAlternativeContact())));
            acc.record(new SearchHit(personHitNode(ctx, entry), onProfile ? 1 : 0.85,
                    onProfile
                            ? "Telephone recorded on this person's civil profile"
                            : "Telephone number appears in the registry record notes",
                    QueryKinds.PHONE));
        }

        n = 0;
        for (SourceIndex.Posting posting : postings) {
            if (n++ >= PER_KIND_LIMIT) {
                break;
            }
            if (posting.person() != null) {
                RosterEntry entry = resolveToRoster(ctx, posting.person());
                if (entry != null) {
                    acc.record(new SearchHit(personHitNode(ctx, entry), 0.95,
                            "Telephone recorded for this person in "
                                    + orDefault(posting.person().caseReference(),
                                            "an investigation report"),
                            QueryKinds.PHONE));
                }
                GraphNode caseNode = caseNodeById(ctx, caseCache, posting.person().caseId());
                if (caseNode != null) {
                    acc.record(new SearchHit(caseNode, 0.9,
                            "Telephone number appears in this case file", QueryKinds.PHONE));
                }
            } else if (posting.profile() != null && posting.profile().suspectId() != null) {
                RosterEntry entry = ctx.roster().byId(posting.profile().suspectId());
                if (entry != null) {
                    acc.record(new SearchHit(personHitNode(ctx, entry), 0.95,
                            "Telephone recorded on a community civil profile for this person",
                            QueryKinds.PHONE));
                }
            }
        }
    }

    // ── Email ──────────────────────────────────────────────────────────────

    private void matchEmail(IntelContext ctx, Accumulator acc, String q,
                            Map<String, GraphNode> caseCache) {
        String email = Identity.normalizeEmail(q);
        if (email == null) {
            return;
        }
        List<SourceIndex.Posting> postings = ctx.index().byEmail(email);
        List<RosterEntry> rosterHits = ctx.roster().byEmail(email);

        // Registry persons carry their email on the civil profile.
        for (RosterEntry entry : rosterHits) {
            acc.record(new SearchHit(personHitNode(ctx, entry), 1,
                    "Email recorded on this person's civil profile", QueryKinds.EMAIL));
        }

        if (postings.isEmpty() && rosterHits.isEmpty()) {
            return;
        }

        GraphNode node = GraphNode.of(NodeIds.EMAIL, email, email)
                .sublabel("Appears in " + (postings.size() + rosterHits.size()) + " record(s)")
                .prop("address", email)
                .provenance(Provenance.of("investigation_reports", "", "Email reference"))
                .degree(0)
                .build();
        acc.record(new SearchHit(node, 1, "Email address exact match", QueryKinds.EMAIL));

        int n = 0;
        for (SourceIndex.Posting posting : postings) {
            if (n++ >= PER_KIND_LIMIT) {
                break;
            }
            if (posting.person() == null) {
                continue;
            }
            RosterEntry entry = resolveToRoster(ctx, posting.person());
            if (entry != null) {
                acc.record(new SearchHit(personHitNode(ctx, entry), 0.9,
                        "Email recorded for this person in an investigation report",
                        QueryKinds.EMAIL));
            }
            GraphNode caseNode = caseNodeById(ctx, caseCache, posting.person().caseId());
            if (caseNode != null) {
                acc.record(new SearchHit(caseNode, 0.85,
                        "Email appears in this case file", QueryKinds.EMAIL));
            }
        }
    }

    // ── Vehicle registration ───────────────────────────────────────────────

    private void matchVehicle(IntelContext ctx, Accumulator acc, String q,
                              Map<String, GraphNode> caseCache) {
        String plate = Identity.normalizePlate(q);
        if (plate == null) {
            return;
        }
        List<RosterEntry> rosterHits = ctx.roster().byPlate(plate);
        List<SourceIndex.Posting> postings = ctx.index().byPlate(plate);
        if (rosterHits.isEmpty() && postings.isEmpty()) {
            return;
        }

        GraphNode node = GraphNode.of(NodeIds.VEHICLE, plate, plate)
                .sublabel("Appears in " + (rosterHits.size() + postings.size()) + " record(s)")
                .prop("registration", plate)
                .provenance(Provenance.of("suspects", "", "Vehicle reference"))
                .degree(0)
                .build();
        acc.record(new SearchHit(node, 1, "Vehicle registration exact match", QueryKinds.VEHICLE));

        int n = 0;
        for (RosterEntry entry : rosterHits) {
            if (n++ >= PER_KIND_LIMIT) {
                break;
            }
            acc.record(new SearchHit(personHitNode(ctx, entry), 0.8,
                    "Registration appears in this registry record — association not verified",
                    QueryKinds.VEHICLE));
        }

        n = 0;
        for (SourceIndex.Posting posting : postings) {
            if (n++ >= PER_KIND_LIMIT) {
                break;
            }
            String caseId = posting.person() != null ? posting.person().caseId()
                    : posting.report() != null ? posting.report().getCaseId() : null;
            if (caseId == null) {
                continue;
            }
            GraphNode caseNode = caseNodeById(ctx, caseCache, caseId);
            if (caseNode != null) {
                acc.record(new SearchHit(caseNode, 0.8,
                        "Registration appears in this case file — role not verified",
                        QueryKinds.VEHICLE));
            }
        }
    }

    // ── IMS / case references ──────────────────────────────────────────────

    private void matchReferences(IntelContext ctx, Accumulator acc, String q, String term) {
        if (ctx.access().canSuspects()) {
            for (Suspect s : suspects.findByImsReferenceLike(term, PER_KIND_LIMIT)) {
                RosterEntry entry = ctx.roster().byId(s.getId().toString());
                if (entry == null) {
                    continue;
                }
                boolean exact = entry.getImsReference() != null
                        && entry.getImsReference().equalsIgnoreCase(q);
                acc.record(new SearchHit(personHitNode(ctx, entry), exact ? 1 : 0.9,
                        "IMS reference match", QueryKinds.IMS_REFERENCE));
            }
        }
        if (ctx.access().canCases()) {
            for (Case c : cases.findByCaseReferenceLike(term, PER_KIND_LIMIT)) {
                boolean exact = c.getCaseReference() != null && c.getCaseReference().equalsIgnoreCase(q);
                acc.record(new SearchHit(caseHitNode(ctx, c), exact ? 1 : 0.9,
                        "Case reference match", QueryKinds.CASE_REFERENCE));
            }
        }
    }

    // ── Names ──────────────────────────────────────────────────────────────

    private void matchNames(IntelContext ctx, Accumulator acc, String q, String term) {
        // Substring match first — what an investigator typing a partial surname expects,
        // and it is index-backed.
        for (Suspect s : suspects.findByFullNameLike(term, PER_KIND_LIMIT)) {
            RosterEntry entry = ctx.roster().byId(s.getId().toString());
            if (entry == null) {
                continue;
            }
            boolean exact = entry.getFullName() != null && entry.getFullName().equalsIgnoreCase(q);
            acc.record(new SearchHit(personHitNode(ctx, entry), exact ? 1 : 0.75,
                    exact ? "Exact name match" : "Partial name match", QueryKinds.NAME));
        }

        String nk = Identity.nameKey(q);
        if (nk == null) {
            return;
        }

        // Then fuzzy — catches transliteration variants substring search misses.
        record Scored(RosterEntry entry, double score) {
        }
        List<Scored> scored = new ArrayList<>();
        for (RosterEntry entry : ctx.roster().all()) {
            if (entry.getNameKey() == null) {
                continue;
            }
            if (acc.hits.containsKey(NodeIds.nodeId(NodeIds.PERSON, entry.getId()))) {
                continue;
            }
            double score = Identity.nameSimilarity(nk, entry.getNameKey());
            if (score >= Identity.FUZZY_MIN) {
                scored.add(new Scored(entry, score));
            }
        }
        scored.sort(Comparator.comparingDouble((Scored s) -> -s.score()));
        int n = 0;
        for (Scored s : scored) {
            if (n++ >= PER_KIND_LIMIT) {
                break;
            }
            acc.record(new SearchHit(personHitNode(ctx, s.entry()), s.score() * 0.7,
                    "Similar name spelling (" + Math.round(s.score() * 100) + "% match)",
                    QueryKinds.NAME));
        }

        matchReportOnlyPeople(ctx, acc, nk);
    }

    /** People who exist only inside report JSON, with no registry record behind them. */
    private void matchReportOnlyPeople(IntelContext ctx, Accumulator acc, String nk) {
        for (Map.Entry<String, List<SourceIndex.Posting>> entry : ctx.index().nameKeys().entrySet()) {
            double score = Identity.nameSimilarity(nk, entry.getKey());
            if (score < Identity.FUZZY_MIN) {
                continue;
            }
            ReportPerson person = entry.getValue().stream()
                    .map(SourceIndex.Posting::person)
                    .filter(java.util.Objects::nonNull)
                    .findFirst().orElse(null);
            if (person == null) {
                continue;
            }
            if (resolveToRoster(ctx, person) != null) {
                // Already surfaced as a registry hit.
                continue;
            }
            GraphNode node = GraphNode.of(NodeIds.PERSON, "rp:" + entry.getKey(), person.fullName())
                    .sublabel("Not in suspect registry")
                    .institution(person.institution())
                    .classification(person.classification())
                    .prop("full_name", person.fullName())
                    .prop("registry_status", "No suspect registry record")
                    .prop("role", person.role())
                    .provenance(Provenance.builder("investigation_reports", person.reportId(),
                                    "Investigation Report")
                            .institution(person.institution())
                            .reference(person.caseReference())
                            .recordedAt(person.recordedAt())
                            .classification(person.classification())
                            .build())
                    .degree(0)
                    .build();
            acc.record(new SearchHit(node, score * 0.6,
                    "Named in an investigation report as "
                            + person.role().toLowerCase(Locale.ROOT) + " (not in the registry)",
                    QueryKinds.NAME));
        }
    }

    // ── Case titles / summaries / locations ────────────────────────────────

    private void matchCaseText(IntelContext ctx, Accumulator acc, String q, String term) {
        String queryPlace = Identity.placeKey(q);
        for (Case c : cases.findByFreeText(term, PER_KIND_LIMIT)) {
            String casePlace = Identity.placeKey(c.getLocationName());
            boolean matchedLocation = casePlace != null && queryPlace != null
                    && casePlace.contains(queryPlace);
            acc.record(new SearchHit(caseHitNode(ctx, c), 0.65,
                    matchedLocation ? "Case location matches" : "Case title or crime type matches",
                    matchedLocation ? QueryKinds.LOCATION : QueryKinds.FREE));
        }
    }

    // ── Location entities ──────────────────────────────────────────────────

    private void matchLocations(IntelContext ctx, Accumulator acc, String q) {
        String pk = Identity.placeKey(q);
        if (pk == null) {
            return;
        }
        for (String key : ctx.index().locationKeys().keySet()) {
            if (!key.contains(pk)) {
                continue;
            }
            String[] parts = key.split(" / ");
            List<String> reversed = new ArrayList<>(List.of(parts));
            java.util.Collections.reverse(reversed);
            GraphNode node = GraphNode.of(NodeIds.LOCATION, key, String.join(", ", reversed))
                    .sublabel("Administrative location")
                    .prop("province", part(parts, 0))
                    .prop("district", part(parts, 1))
                    .prop("sector", part(parts, 2))
                    .prop("cell", part(parts, 3))
                    .prop("village", part(parts, 4))
                    .provenance(Provenance.of("investigation_reports", "", "Location reference"))
                    .degree(0)
                    .build();
            acc.record(new SearchHit(node, 0.6, "Administrative location match", QueryKinds.LOCATION));
        }
    }

    // ── Date / date range ──────────────────────────────────────────────────

    private void matchDates(IntelContext ctx, Accumulator acc, String q) {
        String from;
        String to;
        if (q.length() == 7) {
            // A YYYY-MM query means the whole month.
            LocalDate start = LocalDate.parse(q + "-01");
            from = start.toString();
            to = start.plusMonths(1).toString();
        } else {
            from = q;
            to = q;
        }
        for (Case c : cases.findByIncidentDateBetween(from, to, PER_KIND_LIMIT)) {
            acc.record(new SearchHit(caseHitNode(ctx, c), 0.7,
                    "Incident date within " + q, QueryKinds.DATE));
        }
    }

    // ── Node builders ──────────────────────────────────────────────────────

    /** The person node for a roster entry, redacted when access is denied. */
    private GraphNode personHitNode(IntelContext ctx, RosterEntry entry) {
        Provenance p = Provenance.builder("suspects", entry.getId(), "Suspect Registry Record")
                .institution(entry.getOwningInstitution())
                .reference(entry.getImsReference())
                .classification(entry.getClearanceLevel())
                .build();
        GraphNode node = GraphNode.of(NodeIds.PERSON, entry.getId(),
                        orDefault(entry.getFullName(), "Unnamed person"))
                .sublabel(entry.getImsReference())
                .institution(entry.getOwningInstitution())
                .classification(entry.getClearanceLevel())
                .prop("full_name", entry.getFullName())
                .prop("ims_reference", entry.getImsReference())
                .prop("status", entry.getStatus())
                .prop("owning_institution", entry.getOwningInstitution())
                .prop("clearance_level", entry.getClearanceLevel())
                .provenance(p)
                .degree(0)
                .build();

        IntelAccess.Decision d = ctx.access().canRead(
                IntelAccess.Kind.SUSPECT, entry.getClearanceLevel(), entry.getOwningInstitution());
        if (d.hidesExistence()) {
            return null;
        }
        return d.allowed() ? node : IntelAccess.redact(node, d.reason());
    }

    private GraphNode caseHitNode(IntelContext ctx, Case c) {
        String incidentAt = Timestamps.iso(c.getIncidentDate());
        Provenance p = Provenance.builder("cases", c.getId().toString(), "Case File")
                .institution(c.getLeadInstitution())
                .reference(c.getCaseReference())
                .occurredAt(incidentAt)
                .classification(c.getClearanceLevel())
                .build();
        GraphNode node = GraphNode.of(NodeIds.CASE, c.getId().toString(),
                        firstNonBlank(c.getTitle(), c.getCaseReference(), "Case file"))
                .sublabel(c.getCaseReference())
                .institution(c.getLeadInstitution())
                .classification(c.getClearanceLevel())
                .prop("case_reference", c.getCaseReference())
                .prop("title", c.getTitle())
                .prop("category", c.getCategory())
                .prop("status", c.getStatus())
                .prop("lead_institution", c.getLeadInstitution())
                .prop("incident_date", incidentAt)
                .prop("location_name", c.getLocationName())
                .provenance(p)
                .firstSeen(incidentAt)
                .degree(0)
                .build();

        IntelAccess.Decision d = ctx.access().canRead(
                IntelAccess.Kind.CASE, c.getClearanceLevel(), c.getLeadInstitution());
        if (d.hidesExistence()) {
            return null;
        }
        return d.allowed() ? node : IntelAccess.redact(node, d.reason());
    }

    /** Fetch and memo a case node for the life of one request. */
    private GraphNode caseNodeById(IntelContext ctx, Map<String, GraphNode> cache, String caseId) {
        if (caseId == null) {
            return null;
        }
        if (cache.containsKey(caseId)) {
            return cache.get(caseId);
        }
        UUID id;
        try {
            id = UUID.fromString(caseId);
        } catch (IllegalArgumentException e) {
            cache.put(caseId, null);
            return null;
        }
        GraphNode node = cases.findById(id).map(c -> caseHitNode(ctx, c)).orElse(null);
        cache.put(caseId, node);
        return node;
    }

    // ── Helpers ────────────────────────────────────────────────────────────

    /**
     * Merges hits by node id.
     *
     * <p>The same entity can match several ways — a name <em>and</em> a phone. The
     * strongest evidence wins the score, and both reasons are named so the investigator
     * sees why the row surfaced.
     */
    private static final class Accumulator {
        private final Map<String, SearchHit> hits = new LinkedHashMap<>();

        void record(SearchHit hit) {
            // A compartmented record yields a null node. Dropping it at the single point
            // where hits enter the map — rather than at each of the fourteen call sites —
            // means a new match kind cannot forget the check. A hit that never enters
            // the map reaches neither the response nor its total.
            if (hit.getNode() == null) {
                return;
            }
            SearchHit existing = hits.get(hit.getNode().getId());
            if (existing == null) {
                hits.put(hit.getNode().getId(), hit);
                return;
            }
            if (hit.getScore() > existing.getScore()) {
                if (!existing.getMatchedOn().equals(hit.getMatchedOn())) {
                    hit.setMatchedOn(hit.getMatchedOn() + "; " + existing.getMatchedOn());
                }
                hits.put(hit.getNode().getId(), hit);
            } else if (!existing.getMatchedOn().equals(hit.getMatchedOn())) {
                existing.setMatchedOn(existing.getMatchedOn() + "; " + hit.getMatchedOn());
            }
        }
    }

    private RosterEntry resolveToRoster(IntelContext ctx, ReportPerson person) {
        String digits = Identity.normalizeNid(Json.text(person.entry(), "national_id"));
        if (digits != null) {
            List<RosterEntry> hits = ctx.roster().byNidHash(Identity.hashNid(digits));
            if (!hits.isEmpty()) {
                return hits.get(0);
            }
        }
        String nk = Identity.nameKey(person.fullName());
        if (nk == null) {
            return null;
        }
        List<RosterEntry> byName = ctx.roster().byNameKey(nk);
        return byName.isEmpty() ? null : byName.get(0);
    }

    /** Filters that can be applied to a hit without another query. */
    private static boolean hitPassesFilters(SearchFilters f, GraphNode node) {
        if (f.entityTypes() != null && !f.entityTypes().isEmpty()
                && !f.entityTypes().contains(node.getType())) {
            return false;
        }
        if (f.institution() != null && !node.getInstitutions().isEmpty()
                && !node.getInstitutions().contains(f.institution())) {
            return false;
        }
        if (f.caseStatus() != null && NodeIds.CASE.equals(node.getType())) {
            Object status = node.getProperties().get("status");
            if (status != null && !f.caseStatus().equals(status)) {
                return false;
            }
        }
        if (f.crimeType() != null && NodeIds.CASE.equals(node.getType())) {
            Object category = node.getProperties().get("category");
            if (category != null && !f.crimeType().equals(category)) {
                return false;
            }
        }

        Object incident = node.getProperties().get("incident_date");
        String date = incident != null ? incident.toString()
                : node.getFirstSeen() != null ? node.getFirstSeen() : "";
        if (f.dateFrom() != null && !date.isEmpty() && date.compareTo(f.dateFrom()) < 0) {
            return false;
        }
        if (f.dateTo() != null && !date.isEmpty()
                && Timestamps.dateOnly(date).compareTo(f.dateTo()) > 0) {
            return false;
        }

        return areaMatches(f.province(), node.getProperties().get("province"))
                && areaMatches(f.district(), node.getProperties().get("district"))
                && areaMatches(f.sector(), node.getProperties().get("sector"))
                && areaMatches(f.cell(), node.getProperties().get("cell"))
                && areaMatches(f.village(), node.getProperties().get("village"));
    }

    private static boolean areaMatches(String want, Object got) {
        if (want == null || got == null || got.toString().isEmpty()) {
            return true;
        }
        return got.toString().equalsIgnoreCase(want);
    }

    /**
     * Commas, parentheses and wildcards are stripped rather than escaped: they carry
     * meaning to the search predicate, so a search box could otherwise append clauses of
     * its own.
     */
    private static String safeTerm(String q) {
        return q.replaceAll("[%,()*]", " ").trim();
    }

    private static String part(String[] parts, int i) {
        return i < parts.length ? parts[i] : null;
    }

    private static String orDefault(String value, String fallback) {
        return value != null && !value.isBlank() ? value : fallback;
    }

    private static String firstNonBlank(String a, String b, String fallback) {
        if (a != null && !a.isBlank()) {
            return a;
        }
        if (b != null && !b.isBlank()) {
            return b;
        }
        return fallback;
    }
}
