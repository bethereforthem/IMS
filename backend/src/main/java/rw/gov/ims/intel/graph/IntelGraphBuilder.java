package rw.gov.ims.intel.graph;

import com.fasterxml.jackson.databind.JsonNode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.domain.Case;
import rw.gov.ims.domain.CaseSuspect;
import rw.gov.ims.domain.CorrectionsRecord;
import rw.gov.ims.domain.IntelligenceEvent;
import rw.gov.ims.domain.PersonProfile;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.domain.User;
import rw.gov.ims.domain.Warrant;
import rw.gov.ims.intel.Identity;
import rw.gov.ims.intel.IntelAccess;
import rw.gov.ims.intel.Timestamps;
import rw.gov.ims.intel.model.GeoPoint;
import rw.gov.ims.intel.model.GraphEdge;
import rw.gov.ims.intel.model.GraphNode;
import rw.gov.ims.intel.model.IntelGraph;
import rw.gov.ims.intel.model.NodeIds;
import rw.gov.ims.intel.model.Provenance;
import rw.gov.ims.intel.model.SearchFilters;
import rw.gov.ims.intel.model.TimelineEvent;
import rw.gov.ims.intel.registry.Roster;
import rw.gov.ims.intel.registry.RosterEntry;
import rw.gov.ims.intel.source.IndexedProfile;
import rw.gov.ims.intel.source.IndexedReport;
import rw.gov.ims.intel.source.Json;
import rw.gov.ims.intel.source.ReportPerson;
import rw.gov.ims.intel.source.SourceIndex;
import rw.gov.ims.repository.CaseRepository;
import rw.gov.ims.repository.CaseSuspectRepository;
import rw.gov.ims.repository.CorrectionsRecordRepository;
import rw.gov.ims.repository.IntelligenceEventRepository;
import rw.gov.ims.repository.SuspectRepository;
import rw.gov.ims.repository.UserRepository;
import rw.gov.ims.repository.WarrantRepository;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/**
 * The intelligence graph builder.
 *
 * <p>Nothing here is precomputed or stored. A graph is expanded outward from one subject
 * node by breadth-first traversal: each hop reads the operational rows that touch the
 * current node, turns them into nodes / edges / map points / timeline entries, and
 * queues whatever new entities it discovered for the next hop. Traversal is bounded by
 * depth and by hard node and edge caps, so a hub entity can never pull the whole
 * database into one response.
 *
 * <p>Two rules run through every expander:
 * <ul>
 *   <li>every node and edge carries a {@link Provenance} back to the exact source row</li>
 *   <li>a link the data merely <em>implies</em> is emitted as INFERRED, never DIRECT</li>
 * </ul>
 *
 * <p>Ported from {@code web/src/lib/intel/graph.ts}.
 */
@Service
public class IntelGraphBuilder {

    private static final Logger log = LoggerFactory.getLogger(IntelGraphBuilder.class);

    public static final int DEFAULT_DEPTH = 2;
    public static final int MAX_DEPTH = 4;
    public static final int DEFAULT_MAX_NODES = 400;
    public static final int DEFAULT_MAX_EDGES = 1200;
    /** Per-expander row cap — keeps one hub entity from dominating the budget. */
    private static final int FANOUT = 60;

    private final SuspectRepository suspects;
    private final CaseRepository cases;
    private final CaseSuspectRepository caseSuspects;
    private final WarrantRepository warrants;
    private final CorrectionsRecordRepository corrections;
    private final IntelligenceEventRepository events;
    private final UserRepository users;

    public IntelGraphBuilder(SuspectRepository suspects,
                             CaseRepository cases,
                             CaseSuspectRepository caseSuspects,
                             WarrantRepository warrants,
                             CorrectionsRecordRepository corrections,
                             IntelligenceEventRepository events,
                             UserRepository users) {
        this.suspects = suspects;
        this.cases = cases;
        this.caseSuspects = caseSuspects;
        this.warrants = warrants;
        this.corrections = corrections;
        this.events = events;
        this.users = users;
    }

    /** Traversal budget for one build. */
    public record BuildOptions(int depth, int maxNodes, int maxEdges) {
        public static BuildOptions of(int depth, int maxNodes) {
            return new BuildOptions(depth, maxNodes, DEFAULT_MAX_EDGES);
        }

        public static BuildOptions defaults() {
            return new BuildOptions(DEFAULT_DEPTH, DEFAULT_MAX_NODES, DEFAULT_MAX_EDGES);
        }
    }

    // ---------------------------------------------------------------------
    // Traversal
    // ---------------------------------------------------------------------

    /**
     * Breadth-first expansion from a subject node.
     *
     * <p>Depth is capped at {@link #MAX_DEPTH} and the accumulator enforces the node and
     * edge budgets, so the worst case is bounded regardless of how connected the subject
     * is. When a budget is hit the result is flagged {@code truncated} and the UI offers
     * to expand specific nodes instead of widening everything.
     */
    @Transactional(readOnly = true)
    public IntelGraph build(IntelContext ctx, String subjectId, BuildOptions opts) {
        int depth = Math.min(MAX_DEPTH, Math.max(1, opts.depth()));
        GraphAccumulator acc = new GraphAccumulator(opts.maxNodes(), opts.maxEdges());

        Set<String> visited = new HashSet<>();
        List<String> frontier = List.of(subjectId);

        for (int d = 0; d < depth; d++) {
            List<String> next = new ArrayList<>();
            for (String id : frontier) {
                if (!visited.add(id)) {
                    continue;
                }
                if (acc.isFull()) {
                    acc.markTruncated();
                    break;
                }
                for (String discovered : expandOne(ctx, acc, id, d)) {
                    if (!visited.contains(discovered)) {
                        next.add(discovered);
                    }
                }
            }
            if (acc.isFull()) {
                acc.markTruncated();
                break;
            }
            // Deduplicate — hub nodes are reached many times per hop.
            frontier = new ArrayList<>(new LinkedHashSet<>(next));
            if (frontier.isEmpty()) {
                break;
            }
        }

        // Filtering happens here, over the finished graph, rather than during expansion —
        // see GraphFilter for why the per-call-site version could not work.
        GraphFilter.Result filtered = GraphFilter.apply(ctx.filters(), subjectId,
                acc.nodes(), acc.edges(), acc.geo(), acc.timelineSorted());

        return new IntelGraph(
                filtered.nodes(), filtered.edges(), filtered.geo(), filtered.timeline(), List.of(),
                acc.restrictedCount(), acc.isTruncated(),
                acc.hasNode(subjectId) ? subjectId : null,
                Timestamps.now());
    }

    /**
     * Expand one node in place — the "expand this node" interaction in the graph UI,
     * which asks for one more hop around a node the investigator clicked.
     */
    @Transactional(readOnly = true)
    public List<String> expandOne(IntelContext ctx, GraphAccumulator acc, String id, int degree) {
        NodeIds.Parsed parsed = NodeIds.parse(id);
        if (parsed == null) {
            return List.of();
        }
        // Derived entities must exist before their own edges are linked — see selfNode.
        // Harmless for the types that build themselves: upsert merges, and for a node the
        // traversal already reached this is a no-op against the richer node.
        GraphNode self = selfNode(parsed.type(), parsed.key(), degree);
        if (self != null) {
            acc.upsert(self);
        }
        try {
            return switch (parsed.type()) {
                case NodeIds.PERSON -> expandPerson(ctx, acc, parsed.key(), degree);
                case NodeIds.CASE -> expandCase(ctx, acc, parsed.key(), degree);
                case NodeIds.CRIME -> expandCrime(ctx, acc, parsed.key(), degree);
                case NodeIds.LOCATION -> expandLocation(ctx, acc, parsed.key(), degree);
                case NodeIds.PHONE -> expandPhone(ctx, acc, parsed.key(), degree);
                case NodeIds.EMAIL -> expandEmail(ctx, acc, parsed.key(), degree);
                case NodeIds.NID -> expandNid(ctx, acc, parsed.key(), degree);
                case NodeIds.VEHICLE -> expandVehicle(ctx, acc, parsed.key(), degree);
                case NodeIds.ORGANIZATION -> expandOrganization(ctx, acc, parsed.key(), degree);
                case NodeIds.DOCUMENT -> expandDocument(ctx, acc, parsed.key(), degree);
                case NodeIds.OFFICER -> expandOfficer(ctx, acc, parsed.key(), degree);
                case NodeIds.EVENT -> expandEvent(ctx, acc, parsed.key(), degree);
                default -> List.of();
            };
        } catch (RuntimeException e) {
            log.error("[intel/graph] expander {} failed for {}", parsed.type(), id, e);
            return List.of();
        }
    }

    // ---------------------------------------------------------------------
    // person
    // ---------------------------------------------------------------------

    private List<String> expandPerson(IntelContext ctx, GraphAccumulator acc, String key, int degree) {
        // Report-only persons (no registry record) use an `rp:` synthetic key.
        if (key.startsWith("rp:")) {
            return expandReportOnlyPerson(ctx, acc, key, degree);
        }

        List<String> found = new ArrayList<>();
        UUID id = uuid(key);
        if (id == null) {
            return found;
        }
        Optional<Suspect> row = suspects.findById(id);
        if (row.isEmpty()) {
            return found;
        }
        Suspect s = row.get();
        IntelAccess access = ctx.access();

        Provenance p = Provenance.builder("suspects", key, "Suspect Registry Record")
                .institution(s.getOwningInstitution())
                .reference(s.getImsReference())
                .recordedAt(Timestamps.iso(s.getCreatedAt()))
                .updatedAt(Timestamps.iso(s.getUpdatedAt()))
                .classification(s.getClearanceLevel())
                .build();

        IntelAccess.Decision decision = access.canRead(
                IntelAccess.Kind.SUSPECT, s.getClearanceLevel(), s.getOwningInstitution());

        GraphNode base = GraphNode.of(NodeIds.PERSON, key, orDefault(s.getFullName(), "Unnamed person"))
                .sublabel(s.getImsReference())
                .institution(s.getOwningInstitution())
                .classification(s.getClearanceLevel())
                .provenance(p)
                .firstSeen(Timestamps.iso(s.getCreatedAt()))
                .lastSeen(Timestamps.iso(s.getUpdatedAt()))
                .degree(degree)
                .prop("full_name", s.getFullName())
                .prop("ims_reference", s.getImsReference())
                .prop("status", s.getStatus())
                .prop("date_of_birth", str(s.getDateOfBirth()))
                .prop("sex", s.getGender())
                .prop("nationality", s.getNationality())
                .prop("threat_level", s.getThreatLevel())
                .prop("aliases", join(s.getAliases()))
                .prop("known_associates", join(s.getKnownAssociates()))
                .prop("interpol_notice", s.getInterpolNotice())
                .prop("interpol_file_no", s.getInterpolFileNo())
                .prop("height_cm", s.getHeightCm())
                .prop("distinguishing_marks", s.getDistinguishingMarks())
                .prop("physical_description", s.getPhysicalDescription())
                // Registration provenance, surfaced as properties so the brief can answer
                // "who put this person on the register, when, and on what grounds" without
                // a second request. The officer behind `created_by` is linked as its own
                // node below; this is the date and the stated grounds.
                .prop("registered_at", Timestamps.iso(s.getCreatedAt()))
                .prop("registry_notes", s.getNotes())
                .prop("owning_institution", s.getOwningInstitution())
                .prop("clearance_level", s.getClearanceLevel())
                .build();

        if (decision.hidesExistence()) {
            // Compartmented: no node, no stub, nothing to count. The subject is
            // indistinguishable from one that was never registered.
            return found;
        }
        if (!decision.allowed()) {
            GraphNode stub = acc.upsert(IntelAccess.redact(base, decision.reason()));
            acc.markRestricted(stub.getId());
            // A restricted subject contributes nothing further — expanding it would leak
            // through its neighbours.
            return found;
        }

        GraphNode node = acc.upsert(base);

        String registeredAt = Timestamps.iso(s.getCreatedAt());
        if (registeredAt != null) {
            acc.addTimeline(TimelineEvent.of("tl:suspect:" + key + ":created", node, registeredAt,
                            "Registered in the suspect registry", TimelineEvent.REGISTRATION, p)
                    .detail(s.getImsReference() + " · recorded by "
                            + orDefault(s.getOwningInstitution(), "unknown institution"))
                    .build());
        }

        found.addAll(linkRegistryIdentifiers(acc, node, s, p, degree));
        found.addAll(linkCivilProfile(ctx, acc, node, s, key, degree));
        found.addAll(linkRegistryProse(ctx, acc, node, s, key, p, degree));
        found.addAll(linkPersonCases(ctx, acc, node, id, degree));

        if (access.canWarrants()) {
            found.addAll(linkWarrants(acc, node, id, degree));
        }
        if (access.canCorrections()) {
            found.addAll(linkCustody(ctx, acc, node, id, degree));
        }
        if (access.canEvents()) {
            found.addAll(expandEventsForSuspect(ctx, acc, node, id, degree));
        }

        found.addAll(linkReportAppearances(ctx, acc, node, s.getNationalIdHash(), s.getFullName(), degree));
        return found;
    }

    /** Identifiers held directly on the registry record. */
    private List<String> linkRegistryIdentifiers(GraphAccumulator acc, GraphNode node,
                                                 Suspect s, Provenance p, int degree) {
        List<String> found = new ArrayList<>();

        if (notBlank(s.getNationalIdHash())) {
            GraphNode n = acc.upsert(nidNode(s.getNationalIdHash(), null, p, degree + 1));
            acc.link(GraphEdge.of(node.getId(), n.getId(), "HAS_NATIONAL_ID", "national ID",
                    NodeIds.DIRECT, "National ID recorded on the suspect registry record", p));
            found.add(n.getId());
        }

        if (notBlank(s.getPassportNumber())) {
            String pp = Identity.normalizePassport(s.getPassportNumber());
            if (pp != null) {
                GraphNode n = acc.upsert(GraphNode.of(NodeIds.NID, "passport:" + pp, pp)
                        .sublabel("Passport number")
                        .prop("passport", pp)
                        .provenance(p)
                        .degree(degree + 1)
                        .build());
                acc.link(GraphEdge.of(node.getId(), n.getId(), "HAS_PASSPORT", "passport",
                        NodeIds.DIRECT, "Passport number recorded on the suspect registry record", p));
                found.add(n.getId());
            }
        }

        if (notBlank(s.getOwningInstitution())) {
            String inst = s.getOwningInstitution();
            GraphNode n = acc.upsert(orgNode(inst, inst, "Institution", p, degree + 1));
            acc.link(GraphEdge.of(node.getId(), n.getId(), "RECORDED_BY", "recorded by",
                    NodeIds.DIRECT, "Institution that owns this registry record", p));
            found.add(n.getId());
        }

        // The officer who created the registry row. Accountability for a person being on
        // the register is a fact about the record, and until now it was held in
        // `suspects.created_by` and never surfaced anywhere an investigator could see it.
        GraphNode registrar = upsertOfficer(acc, s.getCreatedBy(), degree + 1);
        if (registrar != null) {
            acc.link(GraphEdge.of(node.getId(), registrar.getId(), "REGISTERED_BY",
                    "registered by", NodeIds.DIRECT,
                    "Officer who created this suspect registry record", p,
                    Timestamps.iso(s.getCreatedAt())));
            found.add(registrar.getId());
        }
        return found;
    }

    /**
     * Contact details and the recorded address from the civil profile.
     *
     * <p>These become real nodes rather than only appearing in the detail panel — that is
     * what lets two people who share a telephone or an address surface as a correlation.
     */
    private List<String> linkCivilProfile(IntelContext ctx, GraphAccumulator acc, GraphNode node,
                                          Suspect s, String key, int degree) {
        List<String> found = new ArrayList<>();
        RosterEntry rosterEntry = ctx.roster().byId(key);
        PersonProfile civil = rosterEntry == null ? null : rosterEntry.getProfile();
        if (civil == null) {
            return found;
        }

        Provenance cp = Provenance.builder("person_profiles", key, "Civil Profile")
                .institution(s.getOwningInstitution())
                .reference(s.getImsReference())
                .classification(s.getClearanceLevel())
                .build();

        record PhoneField(String field, String raw, String edgeType, String edgeLabel) {
        }
        List<PhoneField> phoneFields = List.of(
                new PhoneField("telephone", civil.getTelephone(), "USES_PHONE", "telephone"),
                new PhoneField("alternative_contact", civil.getAlternativeContact(),
                        "ALT_CONTACT_PHONE", "alternate contact"));

        for (PhoneField f : phoneFields) {
            String phone = Identity.normalizePhone(f.raw());
            if (phone == null) {
                continue;
            }
            GraphNode n = acc.upsert(phoneNode(phone, cp, degree + 1));
            acc.link(GraphEdge.of(node.getId(), n.getId(), f.edgeType(), f.edgeLabel(),
                    NodeIds.DIRECT,
                    rosterEntry.isGenerated(f.field())
                            ? "Telephone on the civil profile — generated test data, not an institutional record"
                            : "Telephone recorded on the civil profile", cp));
            found.add(n.getId());
        }

        String email = Identity.normalizeEmail(civil.getEmail());
        if (email != null) {
            GraphNode n = acc.upsert(emailNode(email, cp, degree + 1));
            acc.link(GraphEdge.of(node.getId(), n.getId(), "USES_EMAIL", "email", NodeIds.DIRECT,
                    rosterEntry.isGenerated("email")
                            ? "Email on the civil profile — generated test data, not an institutional record"
                            : "Email recorded on the civil profile", cp));
            found.add(n.getId());
        }

        GraphNode residence = locationNode(new LocationParts(
                civil.getResidenceProvince(), civil.getResidenceDistrict(), civil.getResidenceSector(),
                civil.getResidenceCell(), civil.getResidenceVillage(), null, null, null), cp, degree + 1);
        if (residence != null) {
            GraphNode n = acc.upsert(residence);
            acc.link(GraphEdge.of(node.getId(), n.getId(), "RESIDES_AT", "residence", NodeIds.DIRECT,
                    rosterEntry.isGenerated("residence_district")
                            ? "Residential address on the civil profile — generated test data, not an institutional record"
                            : "Residential address recorded on the civil profile", cp));
            found.add(n.getId());
        }
        return found;
    }

    /** Vehicles and phones mentioned in the registry note text. */
    private List<String> linkRegistryProse(IntelContext ctx, GraphAccumulator acc, GraphNode node,
                                           Suspect s, String key, Provenance p, int degree) {
        List<String> found = new ArrayList<>();
        RosterEntry roster = ctx.roster().byId(key);

        List<String> plates = roster != null ? roster.getPlates() : Identity.extractPlates(s.getNotes());
        for (String plate : plates) {
            GraphNode n = acc.upsert(vehicleNode(plate, p, degree + 1, s.getFullName()));
            acc.link(GraphEdge.of(node.getId(), n.getId(), "ASSOCIATED_VEHICLE", "associated vehicle",
                    NodeIds.INFERRED,
                    "Registration number appears in the free-text notes of this registry record "
                            + "— association not verified", p));
            found.add(n.getId());
        }

        List<String> phones = roster != null ? roster.getPhones() : Identity.extractPhones(s.getNotes());
        for (String phone : phones) {
            GraphNode n = acc.upsert(phoneNode(phone, p, degree + 1));
            acc.link(GraphEdge.of(node.getId(), n.getId(), "ASSOCIATED_PHONE", "associated number",
                    NodeIds.INFERRED,
                    "Telephone number appears in the free-text notes of this registry record "
                            + "— association not verified", p));
            found.add(n.getId());
        }
        return found;
    }

    private List<String> linkPersonCases(IntelContext ctx, GraphAccumulator acc, GraphNode node,
                                         UUID suspectId, int degree) {
        List<String> found = new ArrayList<>();
        List<CaseSuspect> links = caseSuspects.findByIdSuspectId(suspectId);
        int seen = 0;

        for (CaseSuspect link : links) {
            if (seen++ >= FANOUT) {
                break;
            }
            Optional<Case> maybeCase = cases.findById(link.getId().getCaseId());
            if (maybeCase.isEmpty()) {
                continue;
            }
            Case c = maybeCase.get();
            // No filter check here. Cases reach the graph by several paths and testing
            // only this one produced the worst possible outcome: the case stayed (it came
            // back through a report) while the nodes around it were culled. GraphFilter
            // now tests every node once, after the graph is assembled.
            String incidentAt = Timestamps.iso(c.getIncidentDate());
            Provenance cp = Provenance.builder("cases", c.getId().toString(), "Case File")
                    .institution(c.getLeadInstitution())
                    .reference(c.getCaseReference())
                    .occurredAt(incidentAt)
                    .classification(c.getClearanceLevel())
                    .build();

            GraphNode caseNode = upsertCaseNode(ctx, acc, c, degree + 1);
            String role = orDefault(link.getRole(), "SUSPECT");
            String roleLabel = role.toLowerCase(Locale.ROOT).replace('_', ' ');

            acc.link(GraphEdge.of(node.getId(), caseNode.getId(), "PERSON_IN_CASE_" + role,
                    roleLabel, NodeIds.DIRECT,
                    "Linked to this case as " + roleLabel + " in case_suspects", cp, incidentAt));

            String at = incidentAt != null ? incidentAt : Timestamps.iso(link.getAddedAt());
            if (at != null) {
                acc.addTimeline(TimelineEvent.of(
                                "tl:case_suspect:" + c.getId() + ":" + suspectId, node, at,
                                "Linked to case " + c.getCaseReference() + " as " + roleLabel,
                                TimelineEvent.CASE, cp)
                        .detail(c.getTitle())
                        .location(c.getLocationName())
                        .build());
            }
            found.add(caseNode.getId());
        }
        return found;
    }

    private List<String> linkWarrants(GraphAccumulator acc, GraphNode node, UUID suspectId, int degree) {
        List<String> found = new ArrayList<>();
        int seen = 0;

        for (Warrant w : warrants.findBySuspectIdOrderByIssuedAtDesc(suspectId)) {
            if (seen++ >= FANOUT) {
                break;
            }
            String wid = w.getId().toString();
            String issuedAt = Timestamps.iso(w.getIssuedAt());
            Provenance wp = Provenance.builder("warrants", wid, "Warrant")
                    .institution(w.getIssuedBy())
                    .reference(w.getCaseReference())
                    .recordedAt(issuedAt)
                    .occurredAt(issuedAt)
                    .build();

            GraphNode wNode = acc.upsert(GraphNode.of(NodeIds.EVENT, "warrant:" + wid,
                            orDefault(w.getWarrantType(), "ARREST") + " warrant")
                    .sublabel(orDefault(w.getCaseReference(), w.getIssuedByCourt()))
                    .institution(w.getIssuedBy())
                    .provenance(wp)
                    .firstSeen(issuedAt)
                    .lastSeen(Timestamps.max(Timestamps.iso(w.getExecutedAt()),
                            Timestamps.iso(w.getExpiresAt())))
                    .degree(degree + 1)
                    .prop("warrant_type", w.getWarrantType())
                    .prop("charges", w.getCharges())
                    .prop("issued_by", w.getIssuedBy())
                    .prop("court", w.getIssuedByCourt())
                    .prop("case_reference", w.getCaseReference())
                    .prop("issued_at", issuedAt)
                    .prop("expires_at", Timestamps.iso(w.getExpiresAt()))
                    .prop("executed_at", Timestamps.iso(w.getExecutedAt()))
                    .prop("active", w.isActive() ? "Yes" : "No")
                    .prop("priority", w.getPriority())
                    .build());

            acc.link(GraphEdge.of(node.getId(), wNode.getId(), "SUBJECT_OF_WARRANT", "subject of",
                    NodeIds.DIRECT, "Warrant issued against this person", wp, issuedAt));
            found.add(wNode.getId());

            if (issuedAt != null) {
                acc.addTimeline(TimelineEvent.of("tl:warrant:" + wid, node, issuedAt,
                                orDefault(w.getWarrantType(), "ARREST") + " warrant issued",
                                TimelineEvent.WARRANT, wp)
                        .detail(w.getCharges())
                        .build());
            }
            if (notBlank(w.getIssuedByCourt())) {
                String court = w.getIssuedByCourt();
                GraphNode cn = acc.upsert(orgNode("court:" + orDefault(Identity.placeKey(court), court),
                        court, "Court", wp, degree + 2));
                acc.link(GraphEdge.of(wNode.getId(), cn.getId(), "ISSUED_BY_COURT", "issued by",
                        NodeIds.DIRECT, "Court recorded on the warrant", wp));
                found.add(cn.getId());
            }
        }
        return found;
    }

    private List<String> linkCustody(IntelContext ctx, GraphAccumulator acc, GraphNode node,
                                     UUID suspectId, int degree) {
        List<String> found = new ArrayList<>();
        int seen = 0;

        for (CorrectionsRecord rec : corrections.findBySuspectIdOrderByIntakeDateDesc(suspectId)) {
            if (seen++ >= FANOUT) {
                break;
            }
            String rid = rec.getId().toString();
            String intakeAt = Timestamps.iso(rec.getIntakeDate());
            Provenance rp = Provenance.builder("corrections_records", rid, "Custody Record")
                    .institution("RCS")
                    .recordedAt(Timestamps.iso(rec.getCreatedAt()))
                    .occurredAt(intakeAt)
                    .updatedAt(Timestamps.iso(rec.getUpdatedAt()))
                    .build();

            String facility = rec.getFacilityName();
            if (notBlank(facility)) {
                GraphNode fn = acc.upsert(orgNode(
                        "facility:" + orDefault(Identity.placeKey(facility), facility),
                        facility, "Correctional facility", rp, degree + 1));
                acc.link(GraphEdge.of(node.getId(), fn.getId(), "HELD_AT", "held at", NodeIds.DIRECT,
                        "Custody record — " + orDefault(rec.getCustodyStatus(), "in custody"),
                        rp, intakeAt));
                found.add(fn.getId());
            }
            if (intakeAt != null) {
                acc.addTimeline(TimelineEvent.of("tl:custody:" + rid + ":in", node, intakeAt,
                                "Taken into custody — " + orDefault(facility, "facility not recorded"),
                                TimelineEvent.CUSTODY, rp)
                        .detail(rec.getOffenseDescription())
                        .location(facility)
                        .build());
            }
            String released = Timestamps.max(
                    Timestamps.iso(rec.getActualReleaseAt()), Timestamps.iso(rec.getReleaseDate()));
            if (rec.getActualReleaseAt() != null) {
                released = Timestamps.iso(rec.getActualReleaseAt());
            } else if (rec.getReleaseDate() != null) {
                released = Timestamps.iso(rec.getReleaseDate());
            } else {
                released = null;
            }
            if (released != null) {
                acc.addTimeline(TimelineEvent.of("tl:custody:" + rid + ":out", node, released,
                                "Released from " + orDefault(facility, "custody"),
                                TimelineEvent.RELEASE, rp)
                        .detail(notBlank(rec.getCourtName()) ? "Court: " + rec.getCourtName() : null)
                        .location(facility)
                        .build());
            }
            if (notBlank(rec.getCourtName())) {
                String court = rec.getCourtName();
                GraphNode cn = acc.upsert(orgNode("court:" + orDefault(Identity.placeKey(court), court),
                        court, "Court", rp, degree + 2));
                acc.link(GraphEdge.of(node.getId(), cn.getId(), "TRIED_BY", "tried by", NodeIds.DIRECT,
                        "Court recorded on the custody record", rp));
                found.add(cn.getId());
            }
            if (rec.getCaseId() != null) {
                GraphNode linkedCase = fetchCaseNode(ctx, acc, rec.getCaseId().toString(), degree + 1);
                if (linkedCase != null) {
                    acc.link(GraphEdge.of(node.getId(), linkedCase.getId(), "CUSTODY_FOR_CASE",
                            "held for", NodeIds.DIRECT, "Custody record cites this case", rp));
                    found.add(linkedCase.getId());
                }
            }
        }
        return found;
    }

    /**
     * Persons that exist only inside an investigation report — a witness who was never
     * registered as a suspect. They get a node keyed on the name key, explicitly marked
     * as unregistered.
     */
    private List<String> expandReportOnlyPerson(IntelContext ctx, GraphAccumulator acc,
                                                String key, int degree) {
        List<String> found = new ArrayList<>();
        String nk = key.substring(3);
        List<SourceIndex.Posting> postings = ctx.index().byNameKey(nk);
        if (postings.isEmpty()) {
            return found;
        }

        ReportPerson first = postings.stream()
                .map(SourceIndex.Posting::person)
                .filter(java.util.Objects::nonNull)
                .findFirst().orElse(null);
        String label = first != null ? first.fullName() : nk;

        Provenance basePv = first != null
                ? Provenance.builder("investigation_reports", first.reportId(), "Investigation Report")
                        .institution(first.institution())
                        .reference(first.caseReference())
                        .recordedAt(first.recordedAt())
                        .classification(first.classification())
                        .build()
                : Provenance.of("investigation_reports", "", "Investigation Report");

        GraphNode node = acc.upsert(GraphNode.of(NodeIds.PERSON, key, label)
                .sublabel("Not in suspect registry")
                .provenance(basePv)
                .degree(degree)
                .prop("full_name", label)
                .prop("registry_status", "No suspect registry record")
                .build());

        int seen = 0;
        for (SourceIndex.Posting posting : postings) {
            if (seen++ >= FANOUT) {
                break;
            }
            if (posting.person() != null) {
                found.addAll(linkReportPerson(ctx, acc, node, posting.person(), degree, NodeIds.DIRECT));
            } else if (posting.profile() != null) {
                found.addAll(linkProfile(ctx, acc, node, posting.profile(), degree, NodeIds.DIRECT));
            }
        }
        return found;
    }

    /**
     * Attach every investigation-report appearance of an identity to its node.
     *
     * <p>Matching is by NID hash first — exact, DIRECT-grade evidence of identity — and by
     * name key second (INFERRED: names repeat, and the report may be about a different
     * person entirely).
     */
    private List<String> linkReportAppearances(IntelContext ctx, GraphAccumulator acc, GraphNode node,
                                               String nidHash, String name, int degree) {
        List<String> found = new ArrayList<>();
        Set<String> seen = new HashSet<>();

        if (notBlank(nidHash)) {
            int n = 0;
            for (SourceIndex.Posting posting : ctx.index().byNidHash(nidHash)) {
                if (n++ >= FANOUT) {
                    break;
                }
                if (posting.person() == null || !seen.add(posting.person().appearanceTag())) {
                    continue;
                }
                found.addAll(linkReportPerson(ctx, acc, node, posting.person(), degree, NodeIds.DIRECT));
            }
        }

        String nk = Identity.nameKey(name);
        if (nk != null) {
            int n = 0;
            for (SourceIndex.Posting posting : ctx.index().byNameKey(nk)) {
                if (n++ >= FANOUT) {
                    break;
                }
                if (posting.person() != null) {
                    if (!seen.add(posting.person().appearanceTag())) {
                        continue;
                    }
                    found.addAll(linkReportPerson(ctx, acc, node, posting.person(), degree, NodeIds.INFERRED));
                } else if (posting.profile() != null) {
                    if (!seen.add("profile:" + posting.profile().eventId())) {
                        continue;
                    }
                    found.addAll(linkProfile(ctx, acc, node, posting.profile(), degree, NodeIds.INFERRED));
                }
            }
        }
        return found;
    }

    /** Turn one report-person entry into case / phone / email / address / vehicle links. */
    private List<String> linkReportPerson(IntelContext ctx, GraphAccumulator acc, GraphNode node,
                                          ReportPerson rp, int degree, String confidence) {
        List<String> found = new ArrayList<>();
        JsonNode e = rp.entry();

        Provenance p = Provenance.builder("investigation_reports", rp.reportId(), "Investigation Report")
                .institution(rp.institution())
                .reference(rp.caseReference())
                .recordedAt(rp.recordedAt())
                .updatedAt(rp.updatedAt())
                .classification(rp.classification())
                .build();

        IntelAccess.Decision caseDecision = ctx.access().canRead(
                IntelAccess.Kind.REPORT, rp.classification(), rp.institution());

        GraphNode cNode = GraphNode.of(NodeIds.CASE, rp.caseId(),
                        firstNonBlank(rp.caseTitle(), rp.caseReference(), "Case file"))
                .sublabel(rp.caseReference())
                .institution(rp.institution())
                .classification(rp.classification())
                .provenance(p)
                .degree(degree + 1)
                .prop("case_reference", rp.caseReference())
                .prop("title", rp.caseTitle())
                .prop("lead_institution", rp.institution())
                .prop("clearance_level", rp.classification())
                .build();

        if (caseDecision.hidesExistence()) {
            // The person may still be visible; the compartmented case they appear in is
            // not. Emitting the edge would disclose the case through its endpoint.
            return found;
        }

        GraphNode caseNode = caseDecision.allowed()
                ? acc.upsert(cNode)
                : acc.upsert(IntelAccess.redact(cNode, caseDecision.reason()));
        if (!caseDecision.allowed()) {
            acc.markRestricted(caseNode.getId());
        }

        String roleLabel = rp.role().toLowerCase(Locale.ROOT);
        String reference = orDefault(rp.caseReference(), "this case");
        acc.link(GraphEdge.of(node.getId(), caseNode.getId(), "REPORT_ROLE_" + rp.role(), roleLabel,
                confidence,
                NodeIds.DIRECT.equals(confidence)
                        ? "Recorded as " + roleLabel + " in the investigation report for " + reference
                          + " (identity confirmed by National ID)"
                        : "Recorded as " + roleLabel + " in the investigation report for " + reference
                          + " — matched by name, identity not confirmed",
                p));
        found.add(caseNode.getId());

        if (rp.recordedAt() != null) {
            acc.addTimeline(TimelineEvent.of(
                            "tl:report:" + rp.reportId() + ":" + rp.role() + ":" + rp.position(),
                            node, rp.recordedAt(),
                            "Recorded as " + roleLabel + " in "
                                    + orDefault(rp.caseReference(), "an investigation report"),
                            TimelineEvent.CASE, p)
                    .detail(rp.caseTitle())
                    .confidence(confidence)
                    .build());
        }

        // If the report content is restricted, stop before emitting its identifiers.
        if (!caseDecision.allowed()) {
            return found;
        }

        String caseRef = orDefault(rp.caseReference(), "a case");
        String phone = Identity.normalizePhone(Json.text(e, "telephone"));
        if (phone != null) {
            GraphNode n = acc.upsert(phoneNode(phone, p, degree + 1));
            acc.link(GraphEdge.of(node.getId(), n.getId(), "USES_PHONE", "telephone", confidence,
                    "Telephone recorded for this person in the investigation report for " + caseRef, p));
            found.add(n.getId());
        }
        String alt = Identity.normalizePhone(Json.text(e, "alt_contact"));
        if (alt != null && !alt.equals(phone)) {
            GraphNode n = acc.upsert(phoneNode(alt, p, degree + 1));
            acc.link(GraphEdge.of(node.getId(), n.getId(), "ALT_CONTACT_PHONE", "alternate contact",
                    confidence, "Alternative contact number recorded in the investigation report", p));
            found.add(n.getId());
        }
        String email = Identity.normalizeEmail(Json.text(e, "email"));
        if (email != null) {
            GraphNode n = acc.upsert(emailNode(email, p, degree + 1));
            acc.link(GraphEdge.of(node.getId(), n.getId(), "USES_EMAIL", "email", confidence,
                    "Email address recorded in the investigation report", p));
            found.add(n.getId());
        }
        String nid = Identity.normalizeNid(Json.text(e, "national_id"));
        if (nid != null) {
            GraphNode n = acc.upsert(nidNode(Identity.hashNid(nid), Identity.maskNid(nid), p, degree + 1));
            acc.link(GraphEdge.of(node.getId(), n.getId(), "HAS_NATIONAL_ID", "national ID", confidence,
                    "National ID recorded in the investigation report", p));
            found.add(n.getId());
        }

        GraphNode addr = locationNode(new LocationParts(
                Json.textOrNull(e, "province"), Json.textOrNull(e, "district"),
                Json.textOrNull(e, "sector"), Json.textOrNull(e, "cell"), Json.textOrNull(e, "village"),
                null, null,
                firstNonBlank(Json.text(e, "residential_address"), Json.text(e, "domicile_address"), null)),
                p, degree + 1);
        if (addr != null) {
            GraphNode n = acc.upsert(addr);
            acc.link(GraphEdge.of(node.getId(), n.getId(), "RESIDES_AT", "residence", confidence,
                    "Residential address recorded in the investigation report", p));
            found.add(n.getId());
        }

        // Vehicles hidden in the declared-properties free-text field.
        for (String plate : Identity.extractPlates(Json.text(e, "properties"))) {
            GraphNode n = acc.upsert(vehicleNode(plate, p, degree + 1, Json.text(e, "full_name")));
            acc.link(GraphEdge.of(node.getId(), n.getId(), "ASSOCIATED_VEHICLE", "associated vehicle",
                    NodeIds.INFERRED,
                    "Registration number appears in the declared-properties field of this report "
                            + "— ownership not verified", p));
            found.add(n.getId());
        }
        return found;
    }

    /** Turn one village-leader civil profile into identifier and location links. */
    private List<String> linkProfile(IntelContext ctx, GraphAccumulator acc, GraphNode node,
                                     IndexedProfile profile, int degree, String confidence) {
        List<String> found = new ArrayList<>();
        if (!ctx.access().canEvents()) {
            return found;
        }

        Provenance p = Provenance.builder("intelligence_events", profile.eventId(),
                        "Community / Field Report")
                .institution(profile.institution())
                .recordedAt(profile.recordedAt())
                .occurredAt(profile.recordedAt())
                .classification(profile.classification())
                .build();

        IntelAccess.Decision decision = ctx.access().canRead(
                IntelAccess.Kind.EVENT, profile.classification(), profile.institution());
        if (decision.hidesExistence()) {
            return List.of();
        }
        if (!decision.allowed()) {
            GraphNode stub = acc.upsert(IntelAccess.redact(
                    GraphNode.of(NodeIds.EVENT, profile.eventId(), "Field report")
                            .degree(degree + 1).provenance(p).build(),
                    decision.reason()));
            acc.markRestricted(stub.getId());
            acc.link(GraphEdge.of(node.getId(), stub.getId(), "SUBJECT_OF_REPORT", "reported in",
                    confidence, "A field report references this person", p));
            return List.of(stub.getId());
        }

        String label = profile.insecurityType() != null
                ? profile.insecurityType().replace('_', ' ')
                : orDefault(profile.sourceTag(), "Field report");

        GraphNode evNode = acc.upsert(GraphNode.of(NodeIds.EVENT, profile.eventId(), label)
                .sublabel(orDefault(profile.sourceTag(), "Intelligence event"))
                .institution(profile.institution())
                .classification(profile.classification())
                .provenance(p)
                .firstSeen(profile.recordedAt())
                .lastSeen(profile.recordedAt())
                .degree(degree + 1)
                .prop("source_tag", profile.sourceTag())
                .prop("insecurity_type", profile.insecurityType())
                .prop("description", profile.description())
                .prop("location_description", profile.locationDescription())
                .prop("recorded_at", profile.recordedAt())
                .build());

        acc.link(GraphEdge.of(node.getId(), evNode.getId(), "SUBJECT_OF_REPORT", "reported in",
                confidence,
                NodeIds.DIRECT.equals(confidence)
                        ? "This person is the subject of the field report"
                        : "Field report names this person — matched by name, identity not confirmed",
                p, profile.recordedAt()));
        found.add(evNode.getId());

        if (profile.recordedAt() != null) {
            acc.addTimeline(TimelineEvent.of("tl:event:" + profile.eventId(), node, profile.recordedAt(),
                            profile.insecurityType() != null
                                    ? "Community report: " + profile.insecurityType().replace('_', ' ')
                                    : "Field intelligence report",
                            TimelineEvent.REPORT, p)
                    .detail(profile.description())
                    .location(profile.locationDescription())
                    .confidence(confidence)
                    .build());
        }

        String phone = Identity.normalizePhone(profile.field("telephone"));
        if (phone != null) {
            GraphNode n = acc.upsert(phoneNode(phone, p, degree + 1));
            acc.link(GraphEdge.of(node.getId(), n.getId(), "USES_PHONE", "telephone", confidence,
                    "Telephone recorded on the community civil profile", p));
            found.add(n.getId());
        }
        String alt = Identity.normalizePhone(profile.field("alternative_contact"));
        if (alt != null && !alt.equals(phone)) {
            GraphNode n = acc.upsert(phoneNode(alt, p, degree + 1));
            acc.link(GraphEdge.of(node.getId(), n.getId(), "ALT_CONTACT_PHONE", "alternate contact",
                    confidence, "Alternative contact recorded on the community civil profile", p));
            found.add(n.getId());
        }
        String email = Identity.normalizeEmail(profile.field("email"));
        if (email != null) {
            GraphNode n = acc.upsert(emailNode(email, p, degree + 1));
            acc.link(GraphEdge.of(node.getId(), n.getId(), "USES_EMAIL", "email", confidence,
                    "Email recorded on the community civil profile", p));
            found.add(n.getId());
        }

        GraphNode addr = locationNode(new LocationParts(null, null, null, null, null, null, null,
                firstNonBlank(profile.field("residential_address"),
                        profile.field("domicile_address"), null)), p, degree + 1);
        if (addr != null) {
            GraphNode n = acc.upsert(addr);
            acc.link(GraphEdge.of(node.getId(), n.getId(), "RESIDES_AT", "residence", confidence,
                    "Residential address recorded on the community civil profile", p));
            found.add(n.getId());
        }

        // The report's own incident location.
        LocationParts incidentParts = new LocationParts(null, null, null, null, null,
                profile.lat(), profile.lng(), profile.locationDescription());
        GraphNode incident = locationNode(incidentParts, p, degree + 1);
        if (incident != null) {
            GraphNode n = acc.upsert(incident);
            acc.link(GraphEdge.of(evNode.getId(), n.getId(), "OCCURRED_AT", "occurred at",
                    NodeIds.DIRECT, "Location recorded on the intelligence event", p,
                    profile.recordedAt()));
            acc.addGeo(geoPoint(n, incidentParts, GeoPoint.REPORT,
                    orDefault(profile.locationDescription(), "Field report location"),
                    p, node.getId(), profile.recordedAt()));
            found.add(n.getId());
        }

        String prose = nz(profile.field("properties")) + " " + nz(profile.description());
        for (String plate : Identity.extractPlates(prose)) {
            GraphNode n = acc.upsert(vehicleNode(plate, p, degree + 1, profile.personName()));
            acc.link(GraphEdge.of(node.getId(), n.getId(), "ASSOCIATED_VEHICLE", "associated vehicle",
                    NodeIds.INFERRED,
                    "Registration number appears in the free text of this field report "
                            + "— ownership not verified", p));
            found.add(n.getId());
        }
        return found;
    }

    /** Sightings, NID scans and camera hits recorded against a suspect. */
    private List<String> expandEventsForSuspect(IntelContext ctx, GraphAccumulator acc, GraphNode node,
                                                UUID suspectId, int degree) {
        List<String> found = new ArrayList<>();

        for (IntelligenceEvent e : events.findBySuspect(suspectId, FANOUT)) {
            String eid = e.getId().toString();
            String at = Timestamps.iso(e.getEventTimestamp());
            // Filtered by GraphFilter once the graph is built — see linkPersonCases.
            Provenance p = Provenance.builder("intelligence_events", eid, "Intelligence Event")
                    .institution(e.getInstitution())
                    .recordedAt(at)
                    .occurredAt(at)
                    .classification(e.getClassification())
                    .build();

            IntelAccess.Decision decision = ctx.access().canRead(
                    IntelAccess.Kind.EVENT, e.getClassification(), e.getInstitution());
            if (decision.hidesExistence()) {
                continue;
            }
            if (!decision.allowed()) {
                GraphNode stub = acc.upsert(IntelAccess.redact(
                        GraphNode.of(NodeIds.EVENT, eid, "Intelligence event")
                                .degree(degree + 1).provenance(p).build(),
                        decision.reason()));
                acc.markRestricted(stub.getId());
                acc.link(GraphEdge.of(node.getId(), stub.getId(), "SEEN_IN_EVENT", "recorded in",
                        NodeIds.DIRECT, "Intelligence event references this person", p));
                found.add(stub.getId());
                continue;
            }

            // A JSON-notes event is a community profile — linkProfile renders it far more
            // usefully, and it is already parsed in the index.
            IndexedProfile indexed = ctx.index().profileForEvent(eid);
            if (indexed != null && notBlank(indexed.personName())) {
                found.addAll(linkProfile(ctx, acc, node, indexed, degree, NodeIds.DIRECT));
                continue;
            }

            String label = notBlank(e.getSourceTag())
                    ? e.getSourceTag().replace('_', ' ') : "Intelligence event";
            GraphNode evNode = acc.upsert(GraphNode.of(NodeIds.EVENT, eid, label)
                    .sublabel(Timestamps.dateOnly(at))
                    .institution(e.getInstitution())
                    .classification(e.getClassification())
                    .provenance(p)
                    .firstSeen(at)
                    .lastSeen(at)
                    .degree(degree + 1)
                    .prop("source_tag", e.getSourceTag())
                    .prop("camera_node", str(e.getCameraNodeId()))
                    .prop("location_description", e.getLocationDescription())
                    .prop("criminal_record_found",
                            e.isCriminalRecordFound() ? "Yes" : "No")
                    .prop("confidence", e.getConfidence())
                    .prop("recorded_at", at)
                    .build());

            acc.link(GraphEdge.of(node.getId(), evNode.getId(), "SEEN_IN_EVENT", "recorded in",
                    NodeIds.DIRECT, label + " recorded against this person", p, at));
            found.add(evNode.getId());

            if (at != null) {
                acc.addTimeline(TimelineEvent.of("tl:event:" + eid, node, at, label,
                                TimelineEvent.SIGHTING, p)
                        .detail(e.getLocationDescription())
                        .location(e.getLocationDescription())
                        .build());
            }

            Double lat = e.getLocationLat() == null ? null : e.getLocationLat().doubleValue();
            Double lng = e.getLocationLng() == null ? null : e.getLocationLng().doubleValue();
            LocationParts parts = new LocationParts(null, null, null, null, null,
                    lat, lng, e.getLocationDescription());
            GraphNode loc = locationNode(parts, p, degree + 2);
            if (loc != null) {
                GraphNode ln = acc.upsert(loc);
                acc.link(GraphEdge.of(evNode.getId(), ln.getId(), "OCCURRED_AT", "occurred at",
                        NodeIds.DIRECT, "Location recorded on the intelligence event", p, at));
                acc.addGeo(geoPoint(ln, new LocationParts(null, null, null, null, null, lat, lng, null),
                        GeoPoint.SIGHTING,
                        label + " — " + orDefault(e.getLocationDescription(), "location recorded"),
                        p, node.getId(), at));
                found.add(ln.getId());
            }
        }
        return found;
    }

    // ---------------------------------------------------------------------
    // case
    // ---------------------------------------------------------------------

    private GraphNode upsertCaseNode(IntelContext ctx, GraphAccumulator acc, Case c, int degree) {
        String cid = c.getId().toString();
        String incidentAt = Timestamps.iso(c.getIncidentDate());

        Provenance p = Provenance.builder("cases", cid, "Case File")
                .institution(c.getLeadInstitution())
                .reference(c.getCaseReference())
                .recordedAt(Timestamps.iso(c.getCreatedAt()))
                .occurredAt(incidentAt)
                .updatedAt(Timestamps.iso(c.getUpdatedAt()))
                .classification(c.getClearanceLevel())
                .build();

        GraphNode node = GraphNode.of(NodeIds.CASE, cid,
                        firstNonBlank(c.getTitle(), c.getCaseReference(), "Case file"))
                .sublabel(c.getCaseReference())
                .institution(c.getLeadInstitution())
                .classification(c.getClearanceLevel())
                .provenance(p)
                .firstSeen(incidentAt != null ? incidentAt : Timestamps.iso(c.getCreatedAt()))
                .lastSeen(Timestamps.iso(c.getUpdatedAt()))
                .degree(degree)
                .prop("case_reference", c.getCaseReference())
                .prop("title", c.getTitle())
                .prop("category", c.getCategory())
                .prop("status", c.getStatus())
                .prop("clearance_level", c.getClearanceLevel())
                .prop("lead_institution", c.getLeadInstitution())
                .prop("incident_date", incidentAt)
                .prop("location_name", c.getLocationName())
                .prop("summary", c.getSummary())
                .build();

        IntelAccess.Decision decision = ctx.access().canRead(
                IntelAccess.Kind.CASE, c.getClearanceLevel(), c.getLeadInstitution());
        if (decision.hidesExistence()) {
            // null, not a stub: every caller already treats a null case node as "no such
            // case", which is exactly the answer a compartmented file must give.
            return null;
        }
        if (!decision.allowed()) {
            GraphNode stub = acc.upsert(IntelAccess.redact(node, decision.reason()));
            acc.markRestricted(stub.getId());
            return stub;
        }
        return acc.upsert(node);
    }

    private GraphNode fetchCaseNode(IntelContext ctx, GraphAccumulator acc, String caseId, int degree) {
        GraphNode existing = acc.node(NodeIds.nodeId(NodeIds.CASE, caseId));
        if (existing != null) {
            return existing;
        }
        UUID id = uuid(caseId);
        if (id == null) {
            return null;
        }
        return cases.findById(id).map(c -> upsertCaseNode(ctx, acc, c, degree)).orElse(null);
    }

    private List<String> expandCase(IntelContext ctx, GraphAccumulator acc, String key, int degree) {
        List<String> found = new ArrayList<>();
        UUID id = uuid(key);
        if (id == null) {
            return found;
        }
        Optional<Case> maybe = cases.findById(id);
        if (maybe.isEmpty()) {
            return found;
        }
        Case c = maybe.get();
        GraphNode node = upsertCaseNode(ctx, acc, c, degree);
        if (node == null || node.isRestricted()) {
            return found;
        }

        Provenance p = node.getProvenance().get(0);
        String incidentAt = Timestamps.iso(c.getIncidentDate());

        if (notBlank(c.getLeadInstitution())) {
            String inst = c.getLeadInstitution();
            GraphNode n = acc.upsert(orgNode(inst, inst, "Institution", p, degree + 1));
            acc.link(GraphEdge.of(node.getId(), n.getId(), "LED_BY", "led by", NodeIds.DIRECT,
                    "Institution leading this case", p));
            found.add(n.getId());
        }

        // The criminal incident this case is about.
        String category = c.getCategory() == null ? "" : c.getCategory().replace('_', ' ');
        GraphNode crime = acc.upsert(GraphNode.of(NodeIds.CRIME, key,
                        category.isEmpty() ? "Offence" : category)
                .sublabel(c.getCaseReference())
                .institution(c.getLeadInstitution())
                .classification(c.getClearanceLevel())
                .provenance(p)
                .firstSeen(incidentAt)
                .lastSeen(incidentAt)
                .degree(degree + 1)
                .prop("crime_type", c.getCategory())
                .prop("date", incidentAt)
                .prop("location", c.getLocationName())
                .prop("case_reference", c.getCaseReference())
                .prop("status", c.getStatus())
                .prop("summary", c.getSummary())
                .build());
        acc.link(GraphEdge.of(node.getId(), crime.getId(), "CASE_CONCERNS_CRIME", "concerns",
                NodeIds.DIRECT, "Offence category recorded on the case file", p, incidentAt));
        found.add(crime.getId());

        if (incidentAt != null) {
            acc.addTimeline(TimelineEvent.of("tl:case:" + key + ":incident", node, incidentAt,
                            (category.isEmpty() ? "Incident" : category) + " — " + c.getCaseReference(),
                            TimelineEvent.CRIME, p)
                    .detail(c.getTitle())
                    .location(c.getLocationName())
                    .build());
        }

        GraphNode headerLoc = locationNode(
                new LocationParts(null, null, null, null, null, null, null, c.getLocationName()),
                p, degree + 1);
        if (headerLoc != null) {
            GraphNode n = acc.upsert(headerLoc);
            acc.link(GraphEdge.of(crime.getId(), n.getId(), "OCCURRED_AT", "occurred at",
                    NodeIds.DIRECT, "Location recorded on the case file", p, incidentAt));
            found.add(n.getId());
        }

        if (c.getLeadOfficerId() != null) {
            GraphNode off = upsertOfficer(acc, c.getLeadOfficerId(), degree + 1);
            if (off != null) {
                acc.link(GraphEdge.of(node.getId(), off.getId(), "LEAD_OFFICER", "lead investigator",
                        NodeIds.DIRECT, "Lead officer assigned on the case file", p));
                found.add(off.getId());
            }
        }

        for (CaseRepository.CaseOfficerRow row : cases.findCaseOfficers(id, FANOUT)) {
            GraphNode off = upsertOfficer(acc, row.getOfficerId(), degree + 1);
            if (off != null) {
                acc.link(GraphEdge.of(node.getId(), off.getId(), "ASSIGNED_OFFICER",
                        orDefault(row.getRole(), "assigned").toLowerCase(Locale.ROOT),
                        NodeIds.DIRECT, "Officer assigned to this case", p,
                        Timestamps.iso(row.getAssignedAt())));
                found.add(off.getId());
            }
        }

        if (ctx.access().canSuspects()) {
            found.addAll(linkCaseSuspects(ctx, acc, node, id, p, incidentAt, degree));
        }

        IndexedReport report = ctx.index().reportForCase(key);
        if (report != null && ctx.access().canCases()) {
            found.addAll(expandReportInto(ctx, acc, node, crime, report, degree));
        }

        if (ctx.access().canCorrections()) {
            for (CorrectionsRecord rec : corrections.findByCaseId(id)) {
                Provenance rp = Provenance.builder("corrections_records", rec.getId().toString(),
                                "Custody Record")
                        .institution("RCS")
                        .occurredAt(Timestamps.iso(rec.getIntakeDate()))
                        .build();
                String facility = rec.getFacilityName();
                if (notBlank(facility)) {
                    GraphNode fn = acc.upsert(orgNode(
                            "facility:" + orDefault(Identity.placeKey(facility), facility),
                            facility, "Correctional facility", rp, degree + 1));
                    acc.link(GraphEdge.of(node.getId(), fn.getId(), "CUSTODY_AT", "custody at",
                            NodeIds.DIRECT, "Custody record for this case", rp,
                            Timestamps.iso(rec.getIntakeDate())));
                    found.add(fn.getId());
                }
            }
        }

        return found;
    }

    private List<String> linkCaseSuspects(IntelContext ctx, GraphAccumulator acc, GraphNode caseNode,
                                          UUID caseId, Provenance p, String incidentAt, int degree) {
        List<String> found = new ArrayList<>();
        int seen = 0;

        for (CaseSuspect link : caseSuspects.findByIdCaseId(caseId)) {
            if (seen++ >= FANOUT) {
                break;
            }
            Optional<Suspect> maybe = suspects.findById(link.getId().getSuspectId());
            if (maybe.isEmpty()) {
                continue;
            }
            Suspect s = maybe.get();
            String sid = s.getId().toString();

            Provenance sp = Provenance.builder("suspects", sid, "Suspect Registry Record")
                    .institution(s.getOwningInstitution())
                    .reference(s.getImsReference())
                    .classification(s.getClearanceLevel())
                    .build();

            GraphNode personBase = GraphNode.of(NodeIds.PERSON, sid,
                            orDefault(s.getFullName(), "Unnamed person"))
                    .sublabel(s.getImsReference())
                    .institution(s.getOwningInstitution())
                    .classification(s.getClearanceLevel())
                    .provenance(sp)
                    .degree(degree + 1)
                    .prop("full_name", s.getFullName())
                    .prop("ims_reference", s.getImsReference())
                    .prop("status", s.getStatus())
                    .prop("threat_level", s.getThreatLevel())
                    .prop("date_of_birth", str(s.getDateOfBirth()))
                    .prop("sex", s.getGender())
                    .prop("nationality", s.getNationality())
                    .build();

            IntelAccess.Decision d = ctx.access().canRead(
                    IntelAccess.Kind.SUSPECT, s.getClearanceLevel(), s.getOwningInstitution());
            if (d.hidesExistence()) {
                continue;
            }
            GraphNode pNode = d.allowed()
                    ? acc.upsert(personBase)
                    : acc.upsert(IntelAccess.redact(personBase, d.reason()));
            if (!d.allowed()) {
                acc.markRestricted(pNode.getId());
            }

            String role = orDefault(link.getRole(), "SUSPECT");
            String roleLabel = role.toLowerCase(Locale.ROOT).replace('_', ' ');
            acc.link(GraphEdge.of(pNode.getId(), caseNode.getId(), "PERSON_IN_CASE_" + role,
                    roleLabel, NodeIds.DIRECT,
                    "Linked to this case as " + roleLabel + " in case_suspects", p, incidentAt));
            found.add(pNode.getId());
        }
        return found;
    }

    /** Pull persons, crime scene, exhibits, documents and investigators out of a report. */
    private List<String> expandReportInto(IntelContext ctx, GraphAccumulator acc, GraphNode caseNode,
                                          GraphNode crimeNode, IndexedReport report, int degree) {
        List<String> found = new ArrayList<>();

        Provenance p = Provenance.builder("investigation_reports", report.getReportId(),
                        "Investigation Report")
                .institution(report.getInstitution())
                .reference(report.getCaseReference())
                .recordedAt(report.getRecordedAt())
                .updatedAt(report.getUpdatedAt())
                .classification(report.getClassification())
                .build();

        IntelAccess.Decision decision = ctx.access().canRead(
                IntelAccess.Kind.REPORT, report.getClassification(), report.getInstitution());
        if (!decision.allowed()) {
            return found;
        }

        int seen = 0;
        for (ReportPerson rp : report.getPersons()) {
            if (seen++ >= FANOUT) {
                break;
            }
            String nid = Identity.normalizeNid(Json.text(rp.entry(), "national_id"));
            Roster.Resolution resolution = ctx.roster().resolvePerson(
                    rp.fullName(), nid == null ? null : Identity.hashNid(nid), null);

            // A person the report could not identify gets no node — keying on the literal
            // text would merge every unidentified party in the system into one entity.
            String nk = Identity.nameKey(rp.fullName());
            if (resolution == null && nk == null) {
                continue;
            }

            String personKey = resolution != null ? resolution.entry().getId() : "rp:" + nk;
            GraphNode personNode = acc.upsert(GraphNode.of(NodeIds.PERSON, personKey, rp.fullName())
                    .sublabel(resolution != null
                            ? resolution.entry().getImsReference() : "Not in suspect registry")
                    .institution(report.getInstitution())
                    .provenance(p)
                    .degree(degree + 1)
                    .prop("full_name", rp.fullName())
                    .prop("date_of_birth", Json.textOrNull(rp.entry(), "date_of_birth"))
                    .prop("sex", Json.textOrNull(rp.entry(), "sex"))
                    .prop("nationality", Json.textOrNull(rp.entry(), "nationality"))
                    .prop("profession", Json.textOrNull(rp.entry(), "profession"))
                    .prop("ims_reference", resolution == null
                            ? null : resolution.entry().getImsReference())
                    .prop("registry_status", resolution != null
                            ? "Matched to suspect registry" : "No suspect registry record")
                    .build());

            String roleLabel = rp.role().toLowerCase(Locale.ROOT);
            String confidence = resolution != null ? resolution.confidence() : NodeIds.DIRECT;
            acc.link(GraphEdge.of(personNode.getId(), caseNode.getId(), "REPORT_ROLE_" + rp.role(),
                    roleLabel, confidence,
                    resolution != null
                            ? "Named as " + roleLabel + " in the investigation report; "
                              + resolution.basis().toLowerCase(Locale.ROOT)
                            : "Named as " + roleLabel + " in the investigation report "
                              + "— no registry record for this person",
                    p));
            found.add(personNode.getId());
            found.addAll(linkReportPerson(ctx, acc, personNode, rp, degree + 1, confidence));
        }

        found.addAll(linkCrimeScene(acc, caseNode, crimeNode, report, p, degree));
        found.addAll(linkExhibitsAndDocuments(acc, caseNode, report, p, degree));
        found.addAll(linkInvestigators(acc, caseNode, report, p, degree));
        return found;
    }

    private List<String> linkCrimeScene(GraphAccumulator acc, GraphNode caseNode, GraphNode crimeNode,
                                        IndexedReport report, Provenance p, int degree) {
        List<String> found = new ArrayList<>();
        JsonNode ci = report.getCrimeInfo();
        if (ci == null) {
            return found;
        }

        Double lat = Json.number(ci, "gps_lat");
        Double lng = Json.number(ci, "gps_lng");
        String sceneAt = Timestamps.parseLoose(Json.text(ci, "date_of_crime"));

        LocationParts parts = new LocationParts(
                Json.textOrNull(ci, "province"), Json.textOrNull(ci, "district"),
                Json.textOrNull(ci, "sector"), Json.textOrNull(ci, "cell"),
                Json.textOrNull(ci, "village"), lat, lng, Json.textOrNull(ci, "exact_scene"));

        GraphNode scene = locationNode(parts, p, degree + 1);
        if (scene != null) {
            GraphNode n = acc.upsert(scene);
            acc.link(GraphEdge.of(crimeNode.getId(), n.getId(), "CRIME_SCENE", "crime scene",
                    NodeIds.DIRECT, "Crime scene recorded in the investigation report", p, sceneAt));
            acc.addGeo(geoPoint(n, parts, GeoPoint.CRIME_SCENE,
                    "Crime scene — " + firstNonBlank(report.getCaseReference(),
                            report.getCaseTitle(), "case"),
                    p, caseNode.getId(), sceneAt));
            found.add(n.getId());
        }
        if (sceneAt != null) {
            acc.addTimeline(TimelineEvent.of("tl:report:" + report.getReportId() + ":crime",
                            crimeNode, sceneAt,
                            ("Offence committed — " + nz(report.getCaseReference())).trim(),
                            TimelineEvent.CRIME, p)
                    .detail(report.getCrimeSummary())
                    .location(Json.textOrNull(ci, "exact_scene"))
                    .build());
        }
        return found;
    }

    private List<String> linkExhibitsAndDocuments(GraphAccumulator acc, GraphNode caseNode,
                                                  IndexedReport report, Provenance p, int degree) {
        List<String> found = new ArrayList<>();

        int n = 0;
        for (JsonNode ex : report.getExhibits()) {
            if (n++ >= 30) {
                break;
            }
            String name = Json.text(ex, "name");
            if (name.isEmpty()) {
                continue;
            }
            String key = "exhibit:" + report.getReportId() + ":"
                    + firstNonBlank(Json.text(ex, "number"), name, name);
            GraphNode dn = acc.upsert(GraphNode.of(NodeIds.DOCUMENT, key, name)
                    .sublabel("Exhibit")
                    .institution(report.getInstitution())
                    .provenance(p)
                    .degree(degree + 1)
                    .prop("document_type", "Exhibit")
                    .prop("number", Json.textOrNull(ex, "number"))
                    .prop("description", Json.textOrNull(ex, "description"))
                    .prop("quantity", Json.textOrNull(ex, "quantity"))
                    .prop("condition", Json.textOrNull(ex, "condition"))
                    .prop("storage_location", Json.textOrNull(ex, "storage_location"))
                    .prop("file_name", Json.textOrNull(ex, "file_name"))
                    .prop("case_reference", report.getCaseReference())
                    .prop("source_institution", report.getInstitution())
                    .prop("date", report.getRecordedAt())
                    .build());
            acc.link(GraphEdge.of(caseNode.getId(), dn.getId(), "HAS_EXHIBIT", "exhibit",
                    NodeIds.DIRECT, "Exhibit recorded in the investigation report", p));
            found.add(dn.getId());
        }

        n = 0;
        for (IndexedReport.DocumentSlot slot : report.getDocuments()) {
            if (n++ >= 30) {
                break;
            }
            String fileName = Json.text(slot.doc(), "file_name");
            if (fileName.isEmpty()) {
                continue;
            }
            GraphNode dn = acc.upsert(GraphNode.of(NodeIds.DOCUMENT,
                            "doc:" + report.getReportId() + ":" + slot.slot(), fileName)
                    .sublabel(slot.slot().replace('_', ' '))
                    .institution(report.getInstitution())
                    .provenance(p)
                    .degree(degree + 1)
                    .prop("document_type", slot.slot().replace('_', ' '))
                    .prop("file_name", fileName)
                    .prop("date", Json.textOrNull(slot.doc(), "upload_date"))
                    .prop("case_reference", report.getCaseReference())
                    .prop("source_institution", report.getInstitution())
                    .build());
            acc.link(GraphEdge.of(caseNode.getId(), dn.getId(), "HAS_DOCUMENT", "document",
                    NodeIds.DIRECT, "Document attached to the investigation report", p));
            found.add(dn.getId());
        }
        return found;
    }

    private List<String> linkInvestigators(GraphAccumulator acc, GraphNode caseNode,
                                           IndexedReport report, Provenance p, int degree) {
        List<String> found = new ArrayList<>();
        int n = 0;

        for (JsonNode inv : report.getInvestigators()) {
            if (n++ >= 20) {
                break;
            }
            String name = Json.text(inv, "name");
            if (name.isEmpty()) {
                continue;
            }
            String key = "name:" + orDefault(Identity.nameKey(name), name);
            String sublabel = joinNonBlank(" · ", Json.text(inv, "rank"), Json.text(inv, "institution"));
            GraphNode on = acc.upsert(GraphNode.of(NodeIds.OFFICER, key, name)
                    .sublabel(sublabel.isEmpty() ? "Investigator" : sublabel)
                    .institution(Json.textOrNull(inv, "institution"))
                    .provenance(p)
                    .degree(degree + 1)
                    .prop("name", name)
                    .prop("rank", Json.textOrNull(inv, "rank"))
                    .prop("role", Json.textOrNull(inv, "role"))
                    .prop("institution", Json.textOrNull(inv, "institution"))
                    .prop("telephone", Json.textOrNull(inv, "telephone"))
                    .prop("email", Json.textOrNull(inv, "email"))
                    .build());
            acc.link(GraphEdge.of(caseNode.getId(), on.getId(), "INVESTIGATED_BY", "investigated by",
                    NodeIds.DIRECT, "Investigator named in the investigation report", p));
            found.add(on.getId());
        }
        return found;
    }

    // ---------------------------------------------------------------------
    // officer
    // ---------------------------------------------------------------------

    private GraphNode upsertOfficer(GraphAccumulator acc, UUID userId, int degree) {
        if (userId == null) {
            return null;
        }
        GraphNode existing = acc.node(NodeIds.nodeId(NodeIds.OFFICER, userId.toString()));
        if (existing != null) {
            return existing;
        }
        Optional<User> maybe = users.findById(userId);
        if (maybe.isEmpty()) {
            return null;
        }
        User u = maybe.get();
        Provenance p = Provenance.builder("users", userId.toString(), "Officer Record")
                .institution(u.getInstitution())
                .build();
        String sublabel = joinNonBlank(" · ", u.getBadgeNumber(),
                u.getRole() == null ? null : u.getRole().replace('_', ' '));
        return acc.upsert(GraphNode.of(NodeIds.OFFICER, userId.toString(),
                        firstNonBlank(u.getFullName(), u.getBadgeNumber(), "Officer"))
                .sublabel(sublabel)
                .institution(u.getInstitution())
                .provenance(p)
                .degree(degree)
                .prop("name", u.getFullName())
                .prop("badge_number", u.getBadgeNumber())
                .prop("role", u.getRole())
                .prop("institution", u.getInstitution())
                .build());
    }

    private List<String> expandOfficer(IntelContext ctx, GraphAccumulator acc, String key, int degree) {
        List<String> found = new ArrayList<>();
        // `name:` keys come from report JSON and have no user row to expand from. The node
        // is still built from the name it carries, so an investigator who clicks one gets
        // the name and the report that mentioned it rather than an empty panel.
        if (key.startsWith("name:")) {
            acc.upsert(GraphNode.of(NodeIds.OFFICER, key, key.substring(5))
                    .sublabel("Named in a report")
                    .prop("name", key.substring(5))
                    .degree(degree)
                    .build());
            return found;
        }
        UUID id = uuid(key);
        if (id == null) {
            return found;
        }
        // The officer's own record, so the node exists before any edge is linked to it.
        if (upsertOfficer(acc, id, degree) == null || !ctx.access().canCases()) {
            return found;
        }

        for (Case c : cases.findByLeadOfficer(id, FANOUT)) {
            GraphNode cn = upsertCaseNode(ctx, acc, c, degree + 1);
            acc.link(GraphEdge.of(NodeIds.nodeId(NodeIds.OFFICER, key), cn.getId(), "LEAD_OFFICER",
                    "leads", NodeIds.DIRECT, "Named as lead officer on the case file",
                    Provenance.builder("cases", c.getId().toString(), "Case File")
                            .institution(c.getLeadInstitution())
                            .reference(c.getCaseReference())
                            .build()));
            found.add(cn.getId());
        }
        return found;
    }

    // ---------------------------------------------------------------------
    // identifier expanders
    // ---------------------------------------------------------------------

    /** Everything the index knows that mentions this telephone number. */
    private List<String> expandPhone(IntelContext ctx, GraphAccumulator acc, String key, int degree) {
        List<String> found = new ArrayList<>();
        String normalized = orDefault(Identity.normalizePhone(key), key);
        String self = NodeIds.nodeId(NodeIds.PHONE, normalized);
        int seen = 0;

        for (SourceIndex.Posting posting : ctx.index().byPhone(normalized)) {
            if (seen++ >= FANOUT) {
                break;
            }
            if (posting.person() != null) {
                GraphNode personNode = personNodeForReportPerson(ctx, acc, posting.person(), degree + 1);
                if (personNode == null) {
                    continue;
                }
                Provenance p = Provenance.builder("investigation_reports",
                                posting.person().reportId(), "Investigation Report")
                        .institution(posting.person().institution())
                        .reference(posting.person().caseReference())
                        .recordedAt(posting.person().recordedAt())
                        .classification(posting.person().classification())
                        .build();
                acc.link(GraphEdge.of(personNode.getId(), self, "USES_PHONE", "telephone",
                        NodeIds.DIRECT, "Telephone recorded for this person in "
                                + orDefault(posting.person().caseReference(),
                                        "an investigation report"), p));
                found.add(personNode.getId());
            } else if (posting.profile() != null) {
                GraphNode personNode = personNodeForProfile(ctx, acc, posting.profile(), degree + 1);
                if (personNode == null) {
                    continue;
                }
                Provenance p = Provenance.builder("intelligence_events",
                                posting.profile().eventId(), "Community / Field Report")
                        .institution(posting.profile().institution())
                        .recordedAt(posting.profile().recordedAt())
                        .classification(posting.profile().classification())
                        .build();
                acc.link(GraphEdge.of(personNode.getId(), self, "USES_PHONE", "telephone",
                        NodeIds.DIRECT, "Telephone recorded on the community civil profile", p));
                found.add(personNode.getId());
            }
        }

        // Registry records whose notes mention the number.
        seen = 0;
        for (RosterEntry entry : ctx.roster().byPhone(normalized)) {
            if (seen++ >= FANOUT) {
                break;
            }
            GraphNode n = upsertRosterPerson(ctx, acc, entry, degree + 1);
            if (n == null) {
                continue;
            }
            acc.link(GraphEdge.of(n.getId(), self, "ASSOCIATED_PHONE", "associated number",
                    NodeIds.INFERRED,
                    "Number appears in the free-text notes of this registry record "
                            + "— association not verified",
                    rosterProvenance(entry)));
            found.add(n.getId());
        }
        return found;
    }

    private List<String> expandEmail(IntelContext ctx, GraphAccumulator acc, String key, int degree) {
        List<String> found = new ArrayList<>();
        String normalized = orDefault(Identity.normalizeEmail(key), key.toLowerCase(Locale.ROOT));
        String self = NodeIds.nodeId(NodeIds.EMAIL, normalized);
        int seen = 0;

        for (SourceIndex.Posting posting : ctx.index().byEmail(normalized)) {
            if (seen++ >= FANOUT) {
                break;
            }
            if (posting.person() != null) {
                GraphNode n = personNodeForReportPerson(ctx, acc, posting.person(), degree + 1);
                if (n == null) {
                    continue;
                }
                acc.link(GraphEdge.of(n.getId(), self, "USES_EMAIL", "email", NodeIds.DIRECT,
                        "Email recorded for this person in "
                                + orDefault(posting.person().caseReference(), "an investigation report"),
                        Provenance.builder("investigation_reports", posting.person().reportId(),
                                        "Investigation Report")
                                .institution(posting.person().institution())
                                .reference(posting.person().caseReference())
                                .classification(posting.person().classification())
                                .build()));
                found.add(n.getId());
            } else if (posting.profile() != null) {
                GraphNode n = personNodeForProfile(ctx, acc, posting.profile(), degree + 1);
                if (n == null) {
                    continue;
                }
                acc.link(GraphEdge.of(n.getId(), self, "USES_EMAIL", "email", NodeIds.DIRECT,
                        "Email recorded on the community civil profile",
                        Provenance.builder("intelligence_events", posting.profile().eventId(),
                                        "Community / Field Report")
                                .institution(posting.profile().institution())
                                .classification(posting.profile().classification())
                                .build()));
                found.add(n.getId());
            }
        }
        return found;
    }

    private List<String> expandNid(IntelContext ctx, GraphAccumulator acc, String key, int degree) {
        List<String> found = new ArrayList<>();
        String self = NodeIds.nodeId(NodeIds.NID, key);

        if (key.startsWith("passport:")) {
            String pp = key.substring(9);
            int seen = 0;
            for (RosterEntry entry : ctx.roster().byPassport(pp)) {
                if (seen++ >= FANOUT) {
                    break;
                }
                GraphNode n = upsertRosterPerson(ctx, acc, entry, degree + 1);
                if (n == null) {
                    continue;
                }
                acc.link(GraphEdge.of(n.getId(), self, "HAS_PASSPORT", "passport", NodeIds.DIRECT,
                        "Passport number recorded on the suspect registry record",
                        rosterProvenance(entry)));
                found.add(n.getId());
            }
            return found;
        }

        int seen = 0;
        for (RosterEntry entry : ctx.roster().byNidHash(key)) {
            if (seen++ >= FANOUT) {
                break;
            }
            GraphNode n = upsertRosterPerson(ctx, acc, entry, degree + 1);
            if (n == null) {
                continue;
            }
            acc.link(GraphEdge.of(n.getId(), self, "HAS_NATIONAL_ID", "national ID", NodeIds.DIRECT,
                    "National ID recorded on the suspect registry record", rosterProvenance(entry)));
            found.add(n.getId());
        }

        seen = 0;
        for (SourceIndex.Posting posting : ctx.index().byNidHash(key)) {
            if (seen++ >= FANOUT) {
                break;
            }
            if (posting.person() == null) {
                continue;
            }
            GraphNode n = personNodeForReportPerson(ctx, acc, posting.person(), degree + 1);
            if (n == null) {
                continue;
            }
            acc.link(GraphEdge.of(n.getId(), self, "HAS_NATIONAL_ID", "national ID", NodeIds.DIRECT,
                    "National ID recorded in "
                            + orDefault(posting.person().caseReference(), "an investigation report"),
                    Provenance.builder("investigation_reports", posting.person().reportId(),
                                    "Investigation Report")
                            .institution(posting.person().institution())
                            .reference(posting.person().caseReference())
                            .classification(posting.person().classification())
                            .build()));
            found.add(n.getId());
        }
        return found;
    }

    private List<String> expandVehicle(IntelContext ctx, GraphAccumulator acc, String key, int degree) {
        List<String> found = new ArrayList<>();
        String self = NodeIds.nodeId(NodeIds.VEHICLE, key);
        int seen = 0;

        for (RosterEntry entry : ctx.roster().byPlate(key)) {
            if (seen++ >= FANOUT) {
                break;
            }
            GraphNode n = upsertRosterPerson(ctx, acc, entry, degree + 1);
            if (n == null) {
                continue;
            }
            acc.link(GraphEdge.of(n.getId(), self, "ASSOCIATED_VEHICLE", "associated vehicle",
                    NodeIds.INFERRED,
                    "Registration appears in the free-text notes of this registry record "
                            + "— ownership not verified", rosterProvenance(entry)));
            found.add(n.getId());
        }

        seen = 0;
        for (SourceIndex.Posting posting : ctx.index().byPlate(key)) {
            if (seen++ >= FANOUT) {
                break;
            }
            if (posting.person() != null) {
                GraphNode n = personNodeForReportPerson(ctx, acc, posting.person(), degree + 1);
                if (n != null) {
                    acc.link(GraphEdge.of(n.getId(), self, "ASSOCIATED_VEHICLE", "associated vehicle",
                            NodeIds.INFERRED,
                            "Registration appears in this person's declared properties "
                                    + "— ownership not verified",
                            Provenance.builder("investigation_reports", posting.person().reportId(),
                                            "Investigation Report")
                                    .institution(posting.person().institution())
                                    .reference(posting.person().caseReference())
                                    .build()));
                    found.add(n.getId());
                }
            } else if (posting.report() != null) {
                GraphNode cn = fetchCaseNode(ctx, acc, posting.report().getCaseId(), degree + 1);
                if (cn != null) {
                    acc.link(GraphEdge.of(cn.getId(), self, "VEHICLE_IN_CASE", "vehicle referenced",
                            NodeIds.INFERRED,
                            "Registration appears in the "
                                    + orDefault(posting.context(), "investigation report")
                                    + " for this case — role not verified",
                            Provenance.builder("investigation_reports",
                                            posting.report().getReportId(), "Investigation Report")
                                    .institution(posting.report().getInstitution())
                                    .reference(posting.report().getCaseReference())
                                    .build()));
                    found.add(cn.getId());
                }
            } else if (posting.profile() != null) {
                GraphNode n = personNodeForProfile(ctx, acc, posting.profile(), degree + 1);
                if (n != null) {
                    acc.link(GraphEdge.of(n.getId(), self, "ASSOCIATED_VEHICLE", "associated vehicle",
                            NodeIds.INFERRED,
                            "Registration appears in the free text of a field report "
                                    + "— ownership not verified",
                            Provenance.builder("intelligence_events", posting.profile().eventId(),
                                            "Community / Field Report")
                                    .institution(posting.profile().institution())
                                    .build()));
                    found.add(n.getId());
                }
            }
        }
        return found;
    }

    // ---------------------------------------------------------------------
    // location / organization / crime / document / event
    // ---------------------------------------------------------------------

    private List<String> expandLocation(IntelContext ctx, GraphAccumulator acc, String key, int degree) {
        List<String> found = new ArrayList<>();
        String self = NodeIds.nodeId(NodeIds.LOCATION, key);
        int seen = 0;

        // Administrative-chain matches inside reports.
        for (SourceIndex.Posting posting : ctx.index().byLocationKey(key)) {
            if (seen++ >= FANOUT) {
                break;
            }
            IndexedReport report = posting.report() != null
                    ? posting.report()
                    : (posting.person() != null
                            ? ctx.index().reportById(posting.person().reportId()) : null);
            if (report == null || report.getCaseId() == null) {
                continue;
            }
            GraphNode cn = fetchCaseNode(ctx, acc, report.getCaseId(), degree + 1);
            if (cn == null) {
                continue;
            }
            acc.link(GraphEdge.of(cn.getId(), self, "CASE_AT_LOCATION", "linked location",
                    NodeIds.DIRECT,
                    posting.kind() == SourceIndex.PostingKind.REPORT_PERSON
                            ? "A person in this case file has an address at this location"
                            : "The crime scene recorded for this case is at this location",
                    Provenance.builder("investigation_reports", report.getReportId(),
                                    "Investigation Report")
                            .institution(report.getInstitution())
                            .reference(report.getCaseReference())
                            .build()));
            found.add(cn.getId());
        }

        // Free-text place matches on case headers.
        if (key.startsWith("place:") && ctx.access().canCases()) {
            String term = key.substring(6).replaceAll("[%,()]", " ");
            String scope = ctx.access().crossInstitution() ? null : ctx.access().institution();
            for (Case c : cases.findByLocationName(term, scope, FANOUT)) {
                GraphNode cn = upsertCaseNode(ctx, acc, c, degree + 1);
                acc.link(GraphEdge.of(cn.getId(), self, "CASE_AT_LOCATION", "occurred at",
                        NodeIds.DIRECT, "Location recorded on the case file",
                        Provenance.builder("cases", c.getId().toString(), "Case File")
                                .institution(c.getLeadInstitution())
                                .reference(c.getCaseReference())
                                .build(),
                        Timestamps.iso(c.getIncidentDate())));
                found.add(cn.getId());
            }
        }
        return found;
    }

    private List<String> expandOrganization(IntelContext ctx, GraphAccumulator acc, String key, int degree) {
        List<String> found = new ArrayList<>();
        String self = NodeIds.nodeId(NodeIds.ORGANIZATION, key);

        // Institution nodes: surface the cases that institution leads.
        if (!key.contains(":") && ctx.access().canCases()) {
            // A caller without cross-institution reach only ever sees their own, so an
            // institution node for someone else's cases resolves to nothing rather than
            // to a redacted list.
            if (!ctx.access().crossInstitution() && !key.equals(ctx.access().institution())) {
                return found;
            }
            for (Case c : cases.findByLeadInstitution(key, FANOUT)) {
                GraphNode cn = upsertCaseNode(ctx, acc, c, degree + 1);
                acc.link(GraphEdge.of(cn.getId(), self, "LED_BY", "led by", NodeIds.DIRECT,
                        "Institution leading this case",
                        Provenance.builder("cases", c.getId().toString(), "Case File")
                                .institution(c.getLeadInstitution())
                                .reference(c.getCaseReference())
                                .build()));
                found.add(cn.getId());
            }
            return found;
        }

        // Correctional facilities: who is or was held there.
        if (key.startsWith("facility:") && ctx.access().canCorrections() && ctx.access().canSuspects()) {
            String name = key.substring(9).replaceAll("[%,()]", " ");
            for (CorrectionsRecord rec : corrections.findByFacilityName(name, FANOUT)) {
                if (rec.getSuspectId() == null) {
                    continue;
                }
                RosterEntry entry = ctx.roster().byId(rec.getSuspectId().toString());
                if (entry == null) {
                    continue;
                }
                GraphNode n = upsertRosterPerson(ctx, acc, entry, degree + 1);
                if (n == null) {
                    continue;
                }
                acc.link(GraphEdge.of(n.getId(), self, "HELD_AT", "held at", NodeIds.DIRECT,
                        "Custody record — " + orDefault(rec.getCustodyStatus(), "in custody"),
                        Provenance.builder("corrections_records", rec.getId().toString(),
                                        "Custody Record")
                                .institution("RCS")
                                .occurredAt(Timestamps.iso(rec.getIntakeDate()))
                                .build(),
                        Timestamps.iso(rec.getIntakeDate())));
                found.add(n.getId());
            }
        }
        return found;
    }

    /**
     * A crime node is the offence of one case, and is keyed by that case's id.
     *
     * <p>Expanding the case is what <em>builds</em> the crime node — so this delegates
     * rather than linking to an id it assumes exists. Seeded directly (an investigator
     * clicking the offence), nothing else would ever create the node, the edge would be
     * dropped for a missing endpoint, and the detail panel would find nothing to show.
     */
    private List<String> expandCrime(IntelContext ctx, GraphAccumulator acc, String key, int degree) {
        return expandCase(ctx, acc, key, degree);
    }

    /**
     * Documents are exhibits and file slots inside an investigation report, built while
     * that report is read into its case — so, as with a crime, expanding the case is what
     * creates the node.
     */
    private List<String> expandDocument(IntelContext ctx, GraphAccumulator acc, String key, int degree) {
        String[] parts = key.split(":");
        if (parts.length < 2) {
            return List.of();
        }
        IndexedReport report = ctx.index().reportById(parts[1]);
        if (report == null || report.getCaseId() == null) {
            return List.of();
        }
        return expandCase(ctx, acc, report.getCaseId(), degree);
    }

    private List<String> expandEvent(IntelContext ctx, GraphAccumulator acc, String key, int degree) {
        List<String> found = new ArrayList<>();
        // Warrants live under the event type but have no intelligence_events row — they
        // are built while expanding the person they name. Addressed directly there is no
        // person in the graph yet, so resolve the warrant and expand its subject.
        if (key.startsWith("warrant:")) {
            UUID wid = uuid(key.substring(8));
            if (wid == null) {
                return found;
            }
            Optional<Warrant> maybe = warrants.findById(wid);
            if (maybe.isEmpty() || maybe.get().getSuspectId() == null
                    || !ctx.access().canSuspects()) {
                return found;
            }
            return expandPerson(ctx, acc, maybe.get().getSuspectId().toString(), degree);
        }
        if (!ctx.access().canEvents()) {
            return found;
        }
        UUID id = uuid(key);
        if (id == null) {
            return found;
        }
        Optional<IntelligenceEvent> maybe = events.findById(id);
        if (maybe.isEmpty()) {
            return found;
        }
        IntelligenceEvent e = maybe.get();

        IntelAccess.Decision d = ctx.access().canRead(
                IntelAccess.Kind.EVENT, e.getClassification(), e.getInstitution());
        if (!d.allowed()) {
            return found;
        }

        Provenance p = Provenance.builder("intelligence_events", key, "Intelligence Event")
                .institution(e.getInstitution())
                .occurredAt(Timestamps.iso(e.getEventTimestamp()))
                .classification(e.getClassification())
                .build();

        if (e.getSuspectId() != null && ctx.access().canSuspects()) {
            RosterEntry entry = ctx.roster().byId(e.getSuspectId().toString());
            if (entry != null) {
                GraphNode n = upsertRosterPerson(ctx, acc, entry, degree + 1);
                if (n != null) {
                    acc.link(GraphEdge.of(n.getId(), NodeIds.nodeId(NodeIds.EVENT, key),
                            "SEEN_IN_EVENT", "recorded in", NodeIds.DIRECT,
                            "Intelligence event recorded against this person", p,
                            Timestamps.iso(e.getEventTimestamp())));
                    found.add(n.getId());
                }
            }
        }
        if (e.getOfficerId() != null) {
            GraphNode off = upsertOfficer(acc, e.getOfficerId(), degree + 1);
            if (off != null) {
                acc.link(GraphEdge.of(NodeIds.nodeId(NodeIds.EVENT, key), off.getId(),
                        "REPORTED_BY", "reported by", NodeIds.DIRECT,
                        "Officer who filed the intelligence event", p));
                found.add(off.getId());
            }
        }
        return found;
    }

    // ---------------------------------------------------------------------
    // Shared person-node helpers
    // ---------------------------------------------------------------------

    public GraphNode upsertRosterPerson(IntelContext ctx, GraphAccumulator acc,
                                        RosterEntry entry, int degree) {
        Provenance p = rosterProvenance(entry);
        GraphNode base = GraphNode.of(NodeIds.PERSON, entry.getId(),
                        orDefault(entry.getFullName(), "Unnamed person"))
                .sublabel(entry.getImsReference())
                .institution(entry.getOwningInstitution())
                .classification(entry.getClearanceLevel())
                .provenance(p)
                .degree(degree)
                .prop("full_name", entry.getFullName())
                .prop("ims_reference", entry.getImsReference())
                .prop("status", entry.getStatus())
                .prop("owning_institution", entry.getOwningInstitution())
                .prop("clearance_level", entry.getClearanceLevel())
                .build();

        IntelAccess.Decision d = ctx.access().canRead(
                IntelAccess.Kind.SUSPECT, entry.getClearanceLevel(), entry.getOwningInstitution());
        if (d.hidesExistence()) {
            // Every caller of this method already null-checks — a compartmented person
            // reads as one the roster never resolved.
            return null;
        }
        if (!d.allowed()) {
            GraphNode stub = acc.upsert(IntelAccess.redact(base, d.reason()));
            acc.markRestricted(stub.getId());
            return stub;
        }
        return acc.upsert(base);
    }

    /** Resolve a report person to a registry node, or mint a report-only node. */
    private GraphNode personNodeForReportPerson(IntelContext ctx, GraphAccumulator acc,
                                                ReportPerson rp, int degree) {
        String nid = Identity.normalizeNid(Json.text(rp.entry(), "national_id"));
        Roster.Resolution resolution = ctx.roster().resolvePerson(
                rp.fullName(), nid == null ? null : Identity.hashNid(nid), null);
        if (resolution != null) {
            return upsertRosterPerson(ctx, acc, resolution.entry(), degree);
        }

        // No registry match and no usable name key means the record says "we do not know
        // who this is". Minting a node keyed on the literal text would merge every
        // unidentified person in the system into one entity, so no person node is created
        // — the case keeps the fact that it has an unidentified party.
        String nk = Identity.nameKey(rp.fullName());
        if (nk == null) {
            return null;
        }

        return acc.upsert(GraphNode.of(NodeIds.PERSON, "rp:" + nk, rp.fullName())
                .sublabel("Not in suspect registry")
                .institution(rp.institution())
                .provenance(Provenance.builder("investigation_reports", rp.reportId(),
                                "Investigation Report")
                        .institution(rp.institution())
                        .reference(rp.caseReference())
                        .recordedAt(rp.recordedAt())
                        .classification(rp.classification())
                        .build())
                .degree(degree)
                .prop("full_name", rp.fullName())
                .prop("registry_status", "No suspect registry record")
                .build());
    }

    private GraphNode personNodeForProfile(IntelContext ctx, GraphAccumulator acc,
                                           IndexedProfile profile, int degree) {
        if (profile.suspectId() != null) {
            RosterEntry entry = ctx.roster().byId(profile.suspectId());
            if (entry != null) {
                return upsertRosterPerson(ctx, acc, entry, degree);
            }
        }
        if (!notBlank(profile.personName())) {
            return null;
        }
        Roster.Resolution resolution = ctx.roster().resolvePerson(profile.personName(), null, null);
        if (resolution != null) {
            return upsertRosterPerson(ctx, acc, resolution.entry(), degree);
        }

        // Same rule as personNodeForReportPerson — a placeholder name is not an identity
        // and must not become a shared node.
        String nk = Identity.nameKey(profile.personName());
        if (nk == null) {
            return null;
        }

        return acc.upsert(GraphNode.of(NodeIds.PERSON, "rp:" + nk, profile.personName())
                .sublabel("Not in suspect registry")
                .institution(profile.institution())
                .provenance(Provenance.builder("intelligence_events", profile.eventId(),
                                "Community / Field Report")
                        .institution(profile.institution())
                        .classification(profile.classification())
                        .build())
                .degree(degree)
                .prop("full_name", profile.personName())
                .prop("registry_status", "No suspect registry record")
                .build());
    }

    private static Provenance rosterProvenance(RosterEntry entry) {
        return Provenance.builder("suspects", entry.getId(), "Suspect Registry Record")
                .institution(entry.getOwningInstitution())
                .reference(entry.getImsReference())
                .classification(entry.getClearanceLevel())
                .build();
    }

    // ---------------------------------------------------------------------
    // Seed nodes
    // ---------------------------------------------------------------------

    /**
     * Materialise the node an expander is expanding, from its id alone.
     *
     * <p>Six of the twelve entity types are <em>derived</em> — a telephone, an email, an
     * NID, a plate, a place, an organisation. Nothing in the database is a row for them;
     * they exist because some record mentions them, and the record's expander is what
     * builds them. That is fine while the traversal reaches them from a person or a case,
     * but it breaks the moment one of them is the <em>subject</em>: {@link #build} seeds
     * the frontier with an id and never creates a node for it, and
     * {@link GraphAccumulator#link} drops any edge whose endpoints are not both present.
     * The result was an empty graph, which the entity endpoint reports as 404 — clicking
     * a phone or a location node showed nothing at all.
     *
     * <p>So each of those expanders now upserts itself first. Everything needed is already
     * in the key, because the key <em>is</em> the identifier. Upsert (not put) matters:
     * when the node was already reached from a person this merges into the richer node
     * rather than flattening it, and the real provenance stays on the edges.
     *
     * @return null when the key carries nothing displayable
     */
    static GraphNode selfNode(String type, String key, int degree) {
        // Normalised exactly as the matching expander does, so the node this creates and
        // the endpoint that expander links against are the same id. Both normalisers are
        // idempotent on an already-normalised key, which is what the client always sends.
        return switch (type) {
            case NodeIds.PHONE -> {
                String n = orDefault(Identity.normalizePhone(key), key);
                yield GraphNode.of(NodeIds.PHONE, n, Identity.formatPhone(n))
                        .sublabel("Telephone number")
                        .prop("number", Identity.formatPhone(n))
                        .prop("normalized", n)
                        .degree(degree)
                        .build();
            }
            case NodeIds.EMAIL -> {
                String n = orDefault(Identity.normalizeEmail(key), key.toLowerCase(Locale.ROOT));
                yield GraphNode.of(NodeIds.EMAIL, n, n)
                        .sublabel("Email address")
                        .prop("address", n)
                        .degree(degree)
                        .build();
            }
            // The plaintext NID is never reconstructable from the hash, and must not be —
            // so a directly-addressed NID node carries the hash prefix only. A mask, when
            // one exists, arrives by merge from the registry record that holds it.
            case NodeIds.NID -> key.startsWith("passport:")
                    ? GraphNode.of(NodeIds.NID, key, key.substring(9))
                            .sublabel("Passport number")
                            .prop("passport", key.substring(9))
                            .degree(degree)
                            .build()
                    : GraphNode.of(NodeIds.NID, key, "National ID (on file)")
                            .sublabel("National identity number")
                            .prop("masked", "Not disclosed")
                            .prop("hash_prefix", key.length() >= 12 ? key.substring(0, 12) : key)
                            .degree(degree)
                            .build();
            case NodeIds.VEHICLE -> GraphNode.of(NodeIds.VEHICLE, key, key)
                    .sublabel("Vehicle registration")
                    .prop("registration", key)
                    .degree(degree)
                    .build();
            case NodeIds.LOCATION -> selfLocationNode(key, degree);
            case NodeIds.ORGANIZATION -> selfOrganizationNode(key, degree);
            default -> null;
        };
    }

    /**
     * Rebuild a location node from its key.
     *
     * <p>The three key shapes each round-trip differently: an administrative chain is
     * {@code PROVINCE / DISTRICT / … } coarse-to-fine and reads back fine-to-coarse, a
     * {@code geo:} key is a rounded coordinate pair, and a {@code place:} key is
     * normalised free text. Only the administrative form can be split back into named
     * levels — the other two are labels and nothing more, which is exactly what the
     * source record gave us.
     */
    private static GraphNode selfLocationNode(String key, int degree) {
        if (key.startsWith("geo:")) {
            String[] parts = key.substring(4).split(",", 2);
            GraphNode.Builder b = GraphNode.of(NodeIds.LOCATION, key, key.substring(4))
                    .sublabel("GPS coordinate")
                    .degree(degree);
            if (parts.length == 2) {
                try {
                    b.prop("latitude", Double.parseDouble(parts[0]));
                    b.prop("longitude", Double.parseDouble(parts[1]));
                } catch (NumberFormatException ignored) {
                    // A malformed coordinate key still makes a perfectly good label.
                }
            }
            return b.build();
        }
        if (key.startsWith("place:")) {
            return GraphNode.of(NodeIds.LOCATION, key, key.substring(6))
                    .sublabel("Recorded place")
                    .prop("description", key.substring(6))
                    .degree(degree)
                    .build();
        }

        // Administrative chain, coarse to fine.
        String[] chain = key.split(" / ");
        String[] levels = { "province", "district", "sector", "cell", "village" };
        GraphNode.Builder b = GraphNode.of(NodeIds.LOCATION, key,
                        joinReversed(chain))
                .sublabel("Administrative location")
                .degree(degree);
        for (int i = 0; i < chain.length && i < levels.length; i++) {
            b.prop(levels[i], chain[i]);
        }
        return b.build();
    }

    /** Institution codes have no prefix; everything else is {@code kind:name}. */
    private static GraphNode selfOrganizationNode(String key, int degree) {
        int idx = key.indexOf(':');
        String label = idx < 0 ? key : key.substring(idx + 1);
        String kind = idx < 0 ? "Institution"
                : Character.toUpperCase(key.charAt(0)) + key.substring(1, idx);
        return GraphNode.of(NodeIds.ORGANIZATION, key, label)
                .sublabel(kind)
                .prop("name", label)
                .prop("kind", kind)
                .degree(degree)
                .build();
    }

    /** {@code PROVINCE / DISTRICT / VILLAGE} reads back as {@code Village, District, Province}. */
    private static String joinReversed(String[] chain) {
        StringBuilder sb = new StringBuilder();
        for (int i = chain.length - 1; i >= 0; i--) {
            if (chain[i].isBlank()) {
                continue;
            }
            if (sb.length() > 0) {
                sb.append(", ");
            }
            sb.append(chain[i].trim());
        }
        return sb.length() == 0 ? "Location" : sb.toString();
    }

    // ---------------------------------------------------------------------
    // Node factories
    // ---------------------------------------------------------------------

    static GraphNode phoneNode(String normalized, Provenance p, int degree) {
        return GraphNode.of(NodeIds.PHONE, normalized, Identity.formatPhone(normalized))
                .sublabel("Telephone number")
                .prop("number", Identity.formatPhone(normalized))
                .prop("normalized", normalized)
                .provenance(p)
                .institution(p.sourceInstitution())
                .degree(degree)
                .build();
    }

    static GraphNode emailNode(String email, Provenance p, int degree) {
        return GraphNode.of(NodeIds.EMAIL, email, email)
                .sublabel("Email address")
                .prop("address", email)
                .provenance(p)
                .institution(p.sourceInstitution())
                .degree(degree)
                .build();
    }

    /**
     * The plaintext NID is never emitted — only the mask and the hash the registry
     * already stores, matching the system-wide convention.
     */
    static GraphNode nidNode(String hash, String masked, Provenance p, int degree) {
        return GraphNode.of(NodeIds.NID, hash, masked != null ? masked : "National ID (on file)")
                .sublabel("National identity number")
                .prop("masked", masked != null ? masked : "Not disclosed")
                .prop("hash_prefix", hash.length() >= 12 ? hash.substring(0, 12) : hash)
                .provenance(p)
                .institution(p.sourceInstitution())
                .degree(degree)
                .build();
    }

    static GraphNode vehicleNode(String plate, Provenance p, int degree, String owner) {
        return GraphNode.of(NodeIds.VEHICLE, plate, plate)
                .sublabel("Vehicle registration")
                .prop("registration", plate)
                .prop("owner", owner)
                .provenance(p)
                .institution(p.sourceInstitution())
                .degree(degree)
                .build();
    }

    static GraphNode orgNode(String key, String label, String kind, Provenance p, int degree) {
        return GraphNode.of(NodeIds.ORGANIZATION, key, label)
                .sublabel(kind)
                .prop("name", label)
                .prop("kind", kind)
                .provenance(p)
                .institution(p.sourceInstitution())
                .degree(degree)
                .build();
    }

    /** The geography a record carries, in whatever form it carries it. */
    record LocationParts(String province, String district, String sector, String cell, String village,
                         Double lat, Double lng, String freeText) {
    }

    /**
     * Build a location node from whatever geography a record carries.
     *
     * <p>Preference order is administrative chain → GPS → free text, because the
     * administrative chain is the only form comparable across institutions.
     *
     * @return null when the record has no usable geography at all
     */
    static GraphNode locationNode(LocationParts parts, Provenance p, int degree) {
        String adminKey = Identity.locationKey(parts.province(), parts.district(), parts.sector(),
                parts.cell(), parts.village());
        String gKey = (parts.lat() != null && parts.lng() != null)
                ? Identity.geoKey(parts.lat(), parts.lng()) : null;
        String textKey = Identity.placeKey(parts.freeText());

        String key = adminKey != null ? adminKey
                : gKey != null ? "geo:" + gKey
                : textKey != null ? "place:" + textKey
                : null;
        if (key == null) {
            return null;
        }

        String label;
        if (adminKey != null) {
            label = joinNonBlank(", ", parts.village(), parts.cell(), parts.sector(),
                    parts.district(), parts.province());
        } else if (notBlank(parts.freeText())) {
            label = parts.freeText().trim();
        } else if (gKey != null) {
            label = String.format(Locale.ROOT, "%.4f, %.4f", parts.lat(), parts.lng());
        } else {
            label = key;
        }
        if (label.isEmpty()) {
            label = key;
        }

        return GraphNode.of(NodeIds.LOCATION, key, label)
                .sublabel(adminKey != null ? "Administrative location"
                        : gKey != null ? "GPS coordinate" : "Recorded place")
                .prop("province", parts.province())
                .prop("district", parts.district())
                .prop("sector", parts.sector())
                .prop("cell", parts.cell())
                .prop("village", parts.village())
                .prop("latitude", parts.lat())
                .prop("longitude", parts.lng())
                .prop("description", parts.freeText())
                .provenance(p)
                .institution(p.sourceInstitution())
                .degree(degree)
                .build();
    }

    /**
     * A map marker for a node, when the record carries usable coordinates.
     *
     * <p>Rwanda sits well inside the bounds checked here; anything outside them is a
     * data-entry artefact — a (0,0) placeholder, a swapped lat/lng — and would drag the
     * whole map away from the country.
     */
    static GeoPoint geoPoint(GraphNode node, LocationParts parts, String kind, String label,
                             Provenance p, String subjectNodeId, String occurredAt) {
        Double lat = parts.lat();
        Double lng = parts.lng();
        if (lat == null || lng == null || !Double.isFinite(lat) || !Double.isFinite(lng)) {
            return null;
        }
        if (lat < -35 || lat > 40 || lng < -20 || lng > 55) {
            return null;
        }
        return new GeoPoint(
                node.getId() + "@" + Identity.geoKey(lat, lng) + ":" + kind,
                node.getId(), subjectNodeId, lat, lng, label, kind,
                parts.province(), parts.district(), parts.sector(), parts.cell(), parts.village(),
                occurredAt, p.sourceInstitution(), p);
    }

    // ---------------------------------------------------------------------
    // Small helpers
    // ---------------------------------------------------------------------

    static UUID uuid(String value) {
        try {
            return UUID.fromString(value);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    static boolean notBlank(String v) {
        return v != null && !v.isBlank();
    }

    static String orDefault(String value, String fallback) {
        return notBlank(value) ? value : fallback;
    }

    static String firstNonBlank(String a, String b, String fallback) {
        if (notBlank(a)) {
            return a;
        }
        if (notBlank(b)) {
            return b;
        }
        return fallback;
    }

    static String nz(String v) {
        return v == null ? "" : v;
    }

    private static String str(Object v) {
        return v == null ? null : v.toString();
    }

    private static String str(LocalDate v) {
        return v == null ? null : v.toString();
    }

    private static String join(String[] values) {
        if (values == null || values.length == 0) {
            return null;
        }
        return String.join(", ", values);
    }

    static String joinNonBlank(String separator, String... parts) {
        List<String> kept = new ArrayList<>();
        for (String p : parts) {
            if (notBlank(p)) {
                kept.add(p.trim());
            }
        }
        return String.join(separator, kept);
    }
}
