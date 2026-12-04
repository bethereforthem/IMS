package rw.gov.ims.intel.graph;

import rw.gov.ims.intel.model.Correlation;
import rw.gov.ims.intel.model.GeoPoint;
import rw.gov.ims.intel.model.GraphEdge;
import rw.gov.ims.intel.model.GraphNode;
import rw.gov.ims.intel.model.NodeIds;
import rw.gov.ims.intel.model.Provenance;
import rw.gov.ims.intel.model.TimelineEvent;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * The correlation layer (spec §13).
 *
 * <p>This surfaces <em>leads</em>, never conclusions. Every headline states what the
 * records show and stops there: "this number appears in 4 records associated with 3
 * individuals" is a fact about the data; "these people are conspiring" is not, and
 * nothing here will ever say it.
 *
 * <p>Correlations are computed over the graph that was already built for the subject, so
 * they cost no extra queries and can never surface a record the caller was not allowed to
 * see. Restricted nodes are excluded outright rather than counted, because "3 people
 * share this phone" would itself leak the existence and the count of records the caller
 * was denied.
 *
 * <p>Ported from {@code web/src/lib/intel/correlate.ts}.
 */
public final class CorrelationDetector {

    private CorrelationDetector() {
    }

    private static final int MAX_CORRELATIONS = 40;
    private static final int MAX_PROVENANCE = 8;
    private static final int TEMPORAL_WINDOW_DAYS = 30;

    /** Edge types that mean "this person is attached to this case". */
    private static final List<String> CASE_ROLE_PREFIXES = List.of("PERSON_IN_CASE_", "REPORT_ROLE_");

    public static List<Correlation> detect(List<GraphNode> nodes, List<GraphEdge> edges,
                                           List<GeoPoint> geo, List<TimelineEvent> timeline,
                                           String subjectId) {
        Map<String, GraphNode> byId = new HashMap<>();
        for (GraphNode n : nodes) {
            byId.put(n.getId(), n);
        }
        List<Correlation> out = new ArrayList<>();

        sharedPhones(nodes, edges, byId, out);
        personPatterns(nodes, edges, byId, out);
        recurringLocations(nodes, edges, byId, out);
        recurringVehicles(nodes, edges, byId, out);
        sharedAddresses(nodes, edges, byId, out);
        crossInstitution(edges, byId, subjectId, out);
        temporalCluster(timeline, byId, out);
        geographicCluster(geo, byId, out);
        investigationBridges(nodes, edges, byId, out);

        // Strongest first, then largest — the investigator reads top-down.
        out.sort(Comparator.comparingInt(Correlation::strengthRank)
                .thenComparing(c -> -c.nodeIds().size()));
        return out.size() > MAX_CORRELATIONS ? out.subList(0, MAX_CORRELATIONS) : out;
    }

    // ── 1. One telephone number, several people ────────────────────────────

    private static void sharedPhones(List<GraphNode> nodes, List<GraphEdge> edges,
                                     Map<String, GraphNode> byId, List<Correlation> out) {
        for (GraphNode node : nodes) {
            if (!NodeIds.PHONE.equals(node.getType()) || node.isRestricted()) {
                continue;
            }
            Set<String> users = new LinkedHashSet<>();
            Set<String> records = new LinkedHashSet<>();
            List<Provenance> provs = new ArrayList<>();

            for (GraphEdge e : edges) {
                String other = otherEnd(e, node.getId());
                if (other == null) {
                    continue;
                }
                GraphNode p = visible(byId, other);
                if (p == null || !NodeIds.PERSON.equals(p.getType())) {
                    continue;
                }
                users.add(other);
                records.add(e.provenance().dedupeKey());
                provs.add(e.provenance());
            }

            if (users.size() >= 2) {
                Set<String> caseRefs = new LinkedHashSet<>();
                for (Provenance p : provs) {
                    if (p.reference() != null) {
                        caseRefs.add(p.reference());
                    }
                }
                out.add(new Correlation(
                        "corr:phone:" + node.getId(),
                        "SHARED_PHONE",
                        "This telephone number appears in " + records.size() + " record"
                                + plural(records.size()) + " associated with " + users.size()
                                + " individuals"
                                + (caseRefs.isEmpty() ? "" : " across " + caseRefs.size()
                                        + " case" + plural(caseRefs.size())) + ".",
                        node.getLabel() + " is recorded against: " + labels(byId, users)
                                + ". A shared number can mean a shared household, a shared handset, "
                                + "a reused contact field, or a genuine association — it is a lead to "
                                + "verify, not a finding.",
                        users.size() >= 3 ? Correlation.HIGH : Correlation.MEDIUM,
                        withNode(node.getId(), users),
                        dedupeProv(provs)));
            }
        }
    }

    // ── 2/3. One person across several cases, and in conflicting roles ─────

    private static void personPatterns(List<GraphNode> nodes, List<GraphEdge> edges,
                                       Map<String, GraphNode> byId, List<Correlation> out) {
        for (GraphNode node : nodes) {
            if (!NodeIds.PERSON.equals(node.getType()) || node.isRestricted()) {
                continue;
            }
            Set<String> caseIds = new LinkedHashSet<>();
            Map<String, Set<String>> roles = new LinkedHashMap<>();
            List<Provenance> provs = new ArrayList<>();

            for (GraphEdge e : edges) {
                if (!isCaseRole(e.type())) {
                    continue;
                }
                String other = otherEnd(e, node.getId());
                if (other == null) {
                    continue;
                }
                GraphNode c = visible(byId, other);
                if (c == null || !NodeIds.CASE.equals(c.getType())) {
                    continue;
                }
                caseIds.add(other);
                roles.computeIfAbsent(roleOf(e.type()), k -> new LinkedHashSet<>()).add(other);
                provs.add(e.provenance());
            }

            if (caseIds.size() >= 2) {
                Set<String> institutions = new LinkedHashSet<>();
                for (String cid : caseIds) {
                    GraphNode c = visible(byId, cid);
                    if (c != null) {
                        institutions.addAll(c.getInstitutions());
                    }
                }
                out.add(new Correlation(
                        "corr:multicase:" + node.getId(),
                        "MULTIPLE_CASES",
                        node.getLabel() + " appears in " + caseIds.size() + " separate case files"
                                + (institutions.size() > 1
                                        ? " held by " + institutions.size() + " institutions" : "")
                                + ".",
                        "Cases: " + labelsSemicolon(byId, caseIds) + "."
                                + (institutions.size() > 1
                                        ? " Recorded independently by " + String.join(", ", institutions)
                                          + " — the connection between these files may not have been "
                                          + "visible to either institution on its own." : ""),
                        caseIds.size() >= 4 ? Correlation.HIGH
                                : caseIds.size() >= 3 ? Correlation.MEDIUM : Correlation.LOW,
                        withNode(node.getId(), caseIds),
                        dedupeProv(provs)));
            }

            if (roles.size() >= 2) {
                List<String> names = roles.keySet().stream()
                        .map(r -> r.toLowerCase(Locale.ROOT).replace('_', ' ')).toList();
                Set<String> related = new LinkedHashSet<>();
                roles.values().forEach(related::addAll);
                out.add(new Correlation(
                        "corr:roles:" + node.getId(),
                        "MULTIPLE_ROLES",
                        node.getLabel() + " is recorded in " + roles.size()
                                + " different roles across case files: " + String.join(", ", names) + ".",
                        "A person appearing as " + String.join(" and ", names)
                                + " in different investigations is a common and often innocent pattern "
                                + "— recurring victims and recurring witnesses both exist. It is flagged "
                                + "so the investigator can decide whether the pattern is meaningful.",
                        roles.size() >= 3 ? Correlation.MEDIUM : Correlation.LOW,
                        withNode(node.getId(), related),
                        dedupeProv(provs)));
            }
        }
    }

    // ── 4. One location, several cases ─────────────────────────────────────

    private static void recurringLocations(List<GraphNode> nodes, List<GraphEdge> edges,
                                           Map<String, GraphNode> byId, List<Correlation> out) {
        for (GraphNode node : nodes) {
            if (!NodeIds.LOCATION.equals(node.getType()) || node.isRestricted()) {
                continue;
            }
            Set<String> caseIds = new LinkedHashSet<>();
            List<Provenance> provs = new ArrayList<>();
            for (GraphEdge e : edges) {
                String other = otherEnd(e, node.getId());
                if (other == null) {
                    continue;
                }
                GraphNode c = visible(byId, other);
                if (c == null) {
                    continue;
                }
                if (NodeIds.CASE.equals(c.getType()) || NodeIds.CRIME.equals(c.getType())) {
                    caseIds.add(other);
                    provs.add(e.provenance());
                }
            }
            if (caseIds.size() >= 2) {
                out.add(new Correlation(
                        "corr:location:" + node.getId(),
                        "RECURRING_LOCATION",
                        caseIds.size() + " case records are linked to " + node.getLabel() + ".",
                        "Linked records: " + labelsSemicolon(byId, caseIds)
                                + ". Recurring locations often reflect population density or a "
                                + "station's catchment area as much as anything else — check the "
                                + "administrative level before reading it as a hotspot.",
                        caseIds.size() >= 4 ? Correlation.HIGH : Correlation.MEDIUM,
                        withNode(node.getId(), caseIds),
                        dedupeProv(provs)));
            }
        }
    }

    // ── 5. One vehicle across several records ──────────────────────────────

    private static void recurringVehicles(List<GraphNode> nodes, List<GraphEdge> edges,
                                          Map<String, GraphNode> byId, List<Correlation> out) {
        for (GraphNode node : nodes) {
            if (!NodeIds.VEHICLE.equals(node.getType()) || node.isRestricted()) {
                continue;
            }
            Set<String> linked = new LinkedHashSet<>();
            List<Provenance> provs = new ArrayList<>();
            for (GraphEdge e : edges) {
                String other = otherEnd(e, node.getId());
                if (other == null) {
                    continue;
                }
                if (visible(byId, other) != null) {
                    linked.add(other);
                    provs.add(e.provenance());
                }
            }
            if (linked.size() >= 2) {
                out.add(new Correlation(
                        "corr:vehicle:" + node.getId(),
                        "RECURRING_VEHICLE",
                        "Vehicle " + node.getLabel() + " appears in " + linked.size()
                                + " separate records.",
                        "Linked to: " + labels(byId, linked)
                                + ". Every vehicle association in this system is extracted from "
                                + "free-text fields and is unverified — confirm against the vehicle "
                                + "registry before acting on it.",
                        linked.size() >= 3 ? Correlation.MEDIUM : Correlation.LOW,
                        withNode(node.getId(), linked),
                        dedupeProv(provs)));
            }
        }
    }

    // ── 6. Shared address between people ───────────────────────────────────

    private static void sharedAddresses(List<GraphNode> nodes, List<GraphEdge> edges,
                                        Map<String, GraphNode> byId, List<Correlation> out) {
        for (GraphNode node : nodes) {
            if (!NodeIds.LOCATION.equals(node.getType()) || node.isRestricted()) {
                continue;
            }
            Set<String> residents = new LinkedHashSet<>();
            List<Provenance> provs = new ArrayList<>();
            for (GraphEdge e : edges) {
                if (!"RESIDES_AT".equals(e.type()) || !e.target().equals(node.getId())) {
                    continue;
                }
                if (visible(byId, e.source()) != null) {
                    residents.add(e.source());
                    provs.add(e.provenance());
                }
            }
            if (residents.size() >= 2) {
                out.add(new Correlation(
                        "corr:address:" + node.getId(),
                        "SHARED_ADDRESS",
                        residents.size() + " individuals are recorded at " + node.getLabel() + ".",
                        "Recorded residents: " + labels(byId, residents)
                                + ". Shared addresses are usually families or neighbours; the "
                                + "connection is only investigative if the records were filed "
                                + "independently.",
                        residents.size() >= 3 ? Correlation.MEDIUM : Correlation.LOW,
                        withNode(node.getId(), residents),
                        dedupeProv(provs)));
            }
        }
    }

    // ── 7. Cross-institution convergence on the subject ────────────────────

    private static void crossInstitution(List<GraphEdge> edges, Map<String, GraphNode> byId,
                                         String subjectId, List<Correlation> out) {
        if (subjectId == null) {
            return;
        }
        GraphNode subject = visible(byId, subjectId);
        if (subject == null) {
            return;
        }
        Set<String> institutions = new LinkedHashSet<>();
        List<Provenance> provs = new ArrayList<>();
        for (Provenance p : subject.getProvenance()) {
            if (p.sourceInstitution() != null) {
                institutions.add(p.sourceInstitution());
            }
        }
        for (GraphEdge e : edges) {
            if (otherEnd(e, subject.getId()) == null) {
                continue;
            }
            if (e.provenance().sourceInstitution() != null) {
                institutions.add(e.provenance().sourceInstitution());
                provs.add(e.provenance());
            }
        }
        if (institutions.size() >= 2) {
            out.add(new Correlation(
                    "corr:crossinst:" + subject.getId(),
                    "CROSS_INSTITUTION",
                    institutions.size() + " institutions hold records on " + subject.getLabel()
                            + ": " + String.join(", ", institutions) + ".",
                    "These records were created independently by each institution. This view is the "
                            + "first place they appear together — confirm the identity match with each "
                            + "owning institution before relying on the combined picture.",
                    institutions.size() >= 3 ? Correlation.HIGH : Correlation.MEDIUM,
                    List.of(subject.getId()),
                    dedupeProv(provs)));
        }
    }

    // ── 8. Temporal clustering ─────────────────────────────────────────────

    private static void temporalCluster(List<TimelineEvent> timeline, Map<String, GraphNode> byId,
                                        List<Correlation> out) {
        List<TimelineEvent> dated = new ArrayList<>();
        for (TimelineEvent t : timeline) {
            GraphNode n = byId.get(t.nodeId());
            if (n != null && n.isRestricted()) {
                continue;
            }
            if (t.at() != null) {
                dated.add(t);
            }
        }
        if (dated.size() < 3) {
            return;
        }
        dated.sort(Comparator.comparing(TimelineEvent::at));

        List<TimelineEvent> bestRun = List.of();
        for (int i = 0; i < dated.size(); i++) {
            long start = epoch(dated.get(i).at());
            if (start == Long.MIN_VALUE) {
                continue;
            }
            List<TimelineEvent> run = new ArrayList<>();
            run.add(dated.get(i));
            for (int j = i + 1; j < dated.size(); j++) {
                long at = epoch(dated.get(j).at());
                if (at == Long.MIN_VALUE) {
                    continue;
                }
                if ((at - start) / 86_400_000d > TEMPORAL_WINDOW_DAYS) {
                    break;
                }
                run.add(dated.get(j));
            }
            if (run.size() > bestRun.size()) {
                bestRun = run;
            }
        }

        if (bestRun.size() >= 3) {
            String from = bestRun.get(0).at().substring(0, 10);
            String to = bestRun.get(bestRun.size() - 1).at().substring(0, 10);
            List<String> lines = new ArrayList<>();
            List<Provenance> provs = new ArrayList<>();
            Set<String> nodeIds = new LinkedHashSet<>();
            for (TimelineEvent e : bestRun) {
                lines.add(e.at().substring(0, 10) + " — " + e.title());
                provs.add(e.provenance());
                nodeIds.add(e.nodeId());
            }
            out.add(new Correlation(
                    "corr:temporal:" + from,
                    "TEMPORAL_CLUSTER",
                    bestRun.size() + " recorded events fall within " + TEMPORAL_WINDOW_DAYS
                            + " days (" + from + " to " + to + ").",
                    String.join("; ", lines)
                            + ". Clustering may reflect an actual burst of activity or simply a batch "
                            + "of records entered at the same time.",
                    bestRun.size() >= 5 ? Correlation.MEDIUM : Correlation.LOW,
                    List.copyOf(nodeIds),
                    dedupeProv(provs)));
        }
    }

    // ── 9. Geographic clustering ───────────────────────────────────────────

    private static void geographicCluster(List<GeoPoint> geo, Map<String, GraphNode> byId,
                                          List<Correlation> out) {
        Map<String, List<GeoPoint>> districts = new LinkedHashMap<>();
        for (GeoPoint g : geo) {
            GraphNode n = byId.get(g.nodeId());
            if (n != null && n.isRestricted()) {
                continue;
            }
            String key = g.district() != null ? g.district() : g.province();
            if (key == null) {
                continue;
            }
            districts.computeIfAbsent(key, k -> new ArrayList<>()).add(g);
        }
        for (Map.Entry<String, List<GeoPoint>> entry : districts.entrySet()) {
            List<GeoPoint> points = entry.getValue();
            if (points.size() < 3) {
                continue;
            }
            Set<String> kinds = new LinkedHashSet<>();
            Set<String> nodeIds = new LinkedHashSet<>();
            List<Provenance> provs = new ArrayList<>();
            for (GeoPoint p : points) {
                kinds.add(p.kind().toLowerCase(Locale.ROOT).replace('_', ' '));
                nodeIds.add(p.nodeId());
                provs.add(p.provenance());
            }
            out.add(new Correlation(
                    "corr:geo:" + entry.getKey(),
                    "GEOGRAPHIC_CLUSTER",
                    points.size() + " mapped locations linked to this subject fall in "
                            + entry.getKey() + ".",
                    "Location types present: " + String.join(", ", kinds)
                            + ". Concentration in one district frequently just reflects where the "
                            + "subject lives — compare against the subject's recorded address before "
                            + "treating it as an operating area.",
                    points.size() >= 5 ? Correlation.MEDIUM : Correlation.LOW,
                    List.copyOf(nodeIds),
                    dedupeProv(provs)));
        }
    }

    // ── 10. Separate investigations joined by a shared entity ──────────────

    private static void investigationBridges(List<GraphNode> nodes, List<GraphEdge> edges,
                                             Map<String, GraphNode> byId, List<Correlation> out) {
        Set<String> bridgeTypes = Set.of(NodeIds.PHONE, NodeIds.EMAIL, NodeIds.NID,
                NodeIds.VEHICLE, NodeIds.LOCATION);

        for (GraphNode node : nodes) {
            if (node.isRestricted() || !bridgeTypes.contains(node.getType())) {
                continue;
            }
            Map<String, Set<String>> caseInstitutions = new LinkedHashMap<>();

            for (GraphEdge e : edges) {
                String other = otherEnd(e, node.getId());
                if (other == null) {
                    continue;
                }
                GraphNode n = visible(byId, other);
                if (n == null) {
                    continue;
                }
                // Walk one hop further: which cases does the neighbour belong to?
                for (GraphEdge e2 : edges) {
                    if (!isCaseRole(e2.type())) {
                        continue;
                    }
                    String cid = otherEnd(e2, n.getId());
                    if (cid == null) {
                        continue;
                    }
                    GraphNode c = visible(byId, cid);
                    if (c == null || !NodeIds.CASE.equals(c.getType())) {
                        continue;
                    }
                    caseInstitutions.computeIfAbsent(cid, k -> new LinkedHashSet<>())
                            .addAll(c.getInstitutions());
                }
            }

            Set<String> institutionSet = new LinkedHashSet<>();
            caseInstitutions.values().forEach(institutionSet::addAll);

            if (caseInstitutions.size() >= 2 && institutionSet.size() >= 2) {
                List<Provenance> provs = node.getProvenance().size() > 4
                        ? node.getProvenance().subList(0, 4)
                        : List.copyOf(node.getProvenance());
                out.add(new Correlation(
                        "corr:bridge:" + node.getId(),
                        "INVESTIGATION_BRIDGE",
                        node.getLabel() + " connects " + caseInstitutions.size()
                                + " case files held by " + institutionSet.size()
                                + " different institutions.",
                        "Connected cases: " + labelsSemicolon(byId, caseInstitutions.keySet())
                                + ". Neither institution's own case file shows this link — it exists "
                                + "only when the records are read together.",
                        Correlation.HIGH,
                        withNode(node.getId(), caseInstitutions.keySet()),
                        provs));
            }
        }
    }

    // ── Helpers ────────────────────────────────────────────────────────────

    private static boolean isCaseRole(String type) {
        return CASE_ROLE_PREFIXES.stream().anyMatch(type::startsWith);
    }

    private static String roleOf(String type) {
        for (String p : CASE_ROLE_PREFIXES) {
            if (type.startsWith(p)) {
                return type.substring(p.length());
            }
        }
        return type;
    }

    /** The far end of an edge touching {@code id}, or null when it does not touch it. */
    private static String otherEnd(GraphEdge e, String id) {
        if (e.source().equals(id)) {
            return e.target();
        }
        if (e.target().equals(id)) {
            return e.source();
        }
        return null;
    }

    /** Only unrestricted nodes participate — see the class comment. */
    private static GraphNode visible(Map<String, GraphNode> byId, String id) {
        GraphNode n = byId.get(id);
        return n != null && !n.isRestricted() ? n : null;
    }

    private static String labels(Map<String, GraphNode> byId, Set<String> ids) {
        return joinLabels(byId, ids, ", ");
    }

    private static String labelsSemicolon(Map<String, GraphNode> byId, Set<String> ids) {
        return joinLabels(byId, ids, "; ");
    }

    private static String joinLabels(Map<String, GraphNode> byId, Set<String> ids, String sep) {
        List<String> out = new ArrayList<>();
        for (String id : ids) {
            GraphNode n = visible(byId, id);
            out.add(n == null ? "a record" : n.getLabel());
        }
        return String.join(sep, out);
    }

    private static List<String> withNode(String first, Set<String> rest) {
        List<String> out = new ArrayList<>();
        out.add(first);
        out.addAll(rest);
        return out;
    }

    private static String plural(int n) {
        return n == 1 ? "" : "s";
    }

    private static long epoch(String iso) {
        try {
            return Instant.parse(iso).toEpochMilli();
        } catch (RuntimeException e) {
            return Long.MIN_VALUE;
        }
    }

    private static List<Provenance> dedupeProv(List<Provenance> list) {
        Set<String> seen = new LinkedHashSet<>();
        List<Provenance> out = new ArrayList<>();
        for (Provenance p : list) {
            if (!seen.add(p.dedupeKey())) {
                continue;
            }
            out.add(p);
            if (out.size() >= MAX_PROVENANCE) {
                break;
            }
        }
        return out;
    }
}
