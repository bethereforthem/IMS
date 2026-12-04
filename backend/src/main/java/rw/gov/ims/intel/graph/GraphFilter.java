package rw.gov.ims.intel.graph;

import rw.gov.ims.intel.Timestamps;
import rw.gov.ims.intel.model.GeoPoint;
import rw.gov.ims.intel.model.GraphEdge;
import rw.gov.ims.intel.model.GraphNode;
import rw.gov.ims.intel.model.NodeIds;
import rw.gov.ims.intel.model.Provenance;
import rw.gov.ims.intel.model.SearchFilters;
import rw.gov.ims.intel.model.TimelineEvent;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Applies the investigator's filters to an assembled graph — once, at the end.
 *
 * <p>Filtering used to happen during expansion, at the two sites that happened to have a
 * record in hand: the subject's own cases and the subject's own events. Everything else
 * that reaches the graph — a case found through a report, a person two hops out, a
 * location, a document — was never tested, so a case excluded on the direct path simply
 * came back by another one. Measured on one subject, {@code case_status=OPEN} left all 47
 * cases in place while deleting 52 unrelated nodes, and the whole administrative-area set
 * (province, district, sector, cell, village) was passed as {@code null} at both call
 * sites and so could not filter anything at all. {@code entity_types}, {@code
 * record_type} and {@code person_role} were never consulted by the graph.
 *
 * <p>Doing it here instead means a filter is written once and applies to every node
 * however it arrived, and a newly added expansion path cannot forget to honour one. This
 * is the same argument the search accumulator makes for checking access at the single
 * point where hits enter the map rather than at each of its call sites.
 *
 * <p>Two rules govern the whole file:
 *
 * <ul>
 *   <li><strong>The subject always survives.</strong> The caller asked for this subject;
 *       returning a graph without it answers a question nobody posed. A filter narrows
 *       what is shown <em>around</em> the subject.</li>
 *   <li><strong>Absent data never fails a filter.</strong> A telephone number has no
 *       incident date and no district; if a date filter deleted every node that could not
 *       prove a date, an investigator narrowing to last month would lose the subject's
 *       phone numbers, which is not what they asked for. This mirrors the rule already
 *       stated on the search's own filter check.</li>
 * </ul>
 */
public final class GraphFilter {

    private GraphFilter() {
    }

    /** The graph after filtering — same four synchronised views, consistently pruned. */
    public record Result(List<GraphNode> nodes, List<GraphEdge> edges,
                         List<GeoPoint> geo, List<TimelineEvent> timeline) {
    }

    public static Result apply(SearchFilters f, String subjectId,
                               List<GraphNode> nodes, List<GraphEdge> edges,
                               List<GeoPoint> geo, List<TimelineEvent> timeline) {
        if (f == null || f.isEmpty()) {
            return new Result(nodes, edges, geo, timeline);
        }

        // person_role reads off the edges rather than the node: a person's role is a
        // property of their appearance in a case ("named as witness"), not of the person.
        Map<String, Set<String>> rolesByPerson = f.personRole() == null
                ? Map.of() : rolesByPerson(edges);

        Set<String> kept = new HashSet<>();
        List<GraphNode> keptNodes = new ArrayList<>();
        for (GraphNode n : nodes) {
            if (n.getId().equals(subjectId) || passes(f, n, rolesByPerson)) {
                kept.add(n.getId());
                keptNodes.add(n);
            }
        }

        List<GraphEdge> keptEdges = new ArrayList<>();
        for (GraphEdge e : edges) {
            // An edge to a node that is gone would draw a line to nothing.
            if (kept.contains(e.source()) && kept.contains(e.target())) {
                keptEdges.add(e);
            }
        }

        List<GeoPoint> keptGeo = new ArrayList<>();
        for (GeoPoint p : geo) {
            boolean anchored = kept.contains(p.nodeId())
                    || (p.subjectNodeId() != null && kept.contains(p.subjectNodeId()));
            // A map point carries its own administrative chain, date and institution, so
            // it is filtered on its own terms too — narrowing to a district must drop the
            // markers outside it, not merely the nodes.
            if (anchored && pointPasses(f, p)) {
                keptGeo.add(p);
            }
        }

        List<TimelineEvent> keptTimeline = new ArrayList<>();
        for (TimelineEvent t : timeline) {
            if (kept.contains(t.nodeId()) && withinDates(f, t.at())) {
                keptTimeline.add(t);
            }
        }

        return new Result(keptNodes, keptEdges, keptGeo, keptTimeline);
    }

    // ── Node ───────────────────────────────────────────────────────────────

    private static boolean passes(SearchFilters f, GraphNode n,
                                  Map<String, Set<String>> rolesByPerson) {
        // Entity type is the one filter with no "absent" case — every node has a type, so
        // an unlisted type is an answer, not a gap.
        if (f.entityTypes() != null && !f.entityTypes().isEmpty()
                && !f.entityTypes().contains(n.getType())) {
            return false;
        }

        if (f.institution() != null && !n.getInstitutions().isEmpty()
                && !n.getInstitutions().contains(f.institution())) {
            return false;
        }

        // Status and crime type describe a case. Applying them to a telephone number would
        // delete it for failing to be an open homicide.
        if (NodeIds.CASE.equals(n.getType()) || NodeIds.CRIME.equals(n.getType())) {
            if (!matches(f.caseStatus(), prop(n, "status"))) {
                return false;
            }
            // A case spells it `category`, an offence node `crime_type`. Resolve to
            // whichever the node actually carries and test that once — testing both keys
            // and accepting either would let the absent one pass every node, which is
            // exactly how this filter came to do nothing.
            String crime = firstPresent(prop(n, "category"), prop(n, "crime_type"));
            if (!matches(f.crimeType(), crime)) {
                return false;
            }
        }

        if (!withinDates(f, nodeDate(n))) {
            return false;
        }

        if (!matches(f.province(), prop(n, "province"))
                || !matches(f.district(), prop(n, "district"))
                || !matches(f.sector(), prop(n, "sector"))
                || !matches(f.cell(), prop(n, "cell"))
                || !matches(f.village(), prop(n, "village"))) {
            return false;
        }

        if (f.recordType() != null && !n.getProvenance().isEmpty()) {
            boolean any = false;
            for (Provenance p : n.getProvenance()) {
                if (p.recordType() != null && p.recordType().equalsIgnoreCase(f.recordType())) {
                    any = true;
                    break;
                }
            }
            if (!any) {
                return false;
            }
        }

        if (f.personRole() != null && NodeIds.PERSON.equals(n.getType())) {
            Set<String> roles = rolesByPerson.get(n.getId());
            // A person with no recorded role in any case is not evidence that they hold
            // the role being asked for.
            if (roles == null || !roles.contains(f.personRole().toUpperCase(Locale.ROOT))) {
                return false;
            }
        }

        return true;
    }

    /**
     * The date a node is "about".
     *
     * <p>{@code incident_date} where the record has one, otherwise the first time the
     * entity was seen — the same pair the search uses, so a date range means one thing
     * across the whole workspace.
     */
    private static String nodeDate(GraphNode n) {
        String incident = prop(n, "incident_date");
        if (incident != null && !incident.isEmpty()) {
            return incident;
        }
        return n.getFirstSeen();
    }

    // ── Map points ─────────────────────────────────────────────────────────

    private static boolean pointPasses(SearchFilters f, GeoPoint p) {
        if (f.institution() != null && p.institution() != null
                && !p.institution().equals(f.institution())) {
            return false;
        }
        return matches(f.province(), p.province())
                && matches(f.district(), p.district())
                && matches(f.sector(), p.sector())
                && matches(f.cell(), p.cell())
                && matches(f.village(), p.village())
                && withinDates(f, p.occurredAt());
    }

    // ── Shared predicates ──────────────────────────────────────────────────

    private static boolean withinDates(SearchFilters f, String date) {
        if (date == null || date.isEmpty()) {
            return true;
        }
        String day = Timestamps.dateOnly(date);
        if (f.dateFrom() != null && day.compareTo(f.dateFrom()) < 0) {
            return false;
        }
        return f.dateTo() == null || day.compareTo(f.dateTo()) <= 0;
    }

    /** Equality that treats a missing value as "cannot say", never as "does not match". */
    private static boolean matches(String want, String got) {
        if (want == null || got == null || got.isEmpty()) {
            return true;
        }
        return got.equalsIgnoreCase(want);
    }

    private static String firstPresent(String a, String b) {
        return a != null && !a.isEmpty() ? a : b;
    }

    private static String prop(GraphNode n, String key) {
        Object v = n.getProperties().get(key);
        return v == null ? null : v.toString();
    }

    /**
     * Roles per person, read from the edge types that encode one:
     * {@code PERSON_IN_CASE_<ROLE>} for a registry link and {@code REPORT_ROLE_<ROLE>}
     * for a named party in an investigation report.
     */
    private static Map<String, Set<String>> rolesByPerson(List<GraphEdge> edges) {
        Map<String, Set<String>> out = new LinkedHashMap<>();
        for (GraphEdge e : edges) {
            String type = e.type();
            if (type == null) {
                continue;
            }
            String role = null;
            if (type.startsWith("PERSON_IN_CASE_")) {
                role = type.substring("PERSON_IN_CASE_".length());
            } else if (type.startsWith("REPORT_ROLE_")) {
                role = type.substring("REPORT_ROLE_".length());
            }
            if (role == null || role.isEmpty()) {
                continue;
            }
            // The person is whichever end is a person node; the other is the case.
            for (String end : List.of(e.source(), e.target())) {
                if (end.startsWith(NodeIds.PERSON + ":")) {
                    out.computeIfAbsent(end, k -> new HashSet<>())
                            .add(role.toUpperCase(Locale.ROOT));
                }
            }
        }
        return out;
    }
}
