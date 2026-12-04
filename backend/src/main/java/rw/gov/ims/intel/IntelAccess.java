package rw.gov.ims.intel;

import rw.gov.ims.intel.model.GraphNode;
import rw.gov.ims.intel.model.NodeIds;
import rw.gov.ims.intel.model.Provenance;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.Rbac;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Intelligence access control.
 *
 * <p>The intelligence layer widens <em>reach</em> — one query now touches records from
 * every institution — so it must not widen <em>rights</em>. Every rule below mirrors
 * the rule the corresponding operational endpoint already enforces:
 *
 * <ul>
 *   <li>suspects — clearance ≥ record clearance, bypassed only by {@code suspects:classify}</li>
 *   <li>cases — NISS and RNP see every institution, everyone else their own</li>
 *   <li>custody — {@code corrections:read}</li>
 *   <li>events — {@code source_attribution:read}</li>
 * </ul>
 *
 * <p>When a record fails a check the node is usually <strong>not</strong> dropped. Spec
 * §12 requires the investigator to learn that a connection exists while being denied its
 * content, so the node is replaced by a restricted stub that keeps the edge intact and
 * carries no identifying detail.
 *
 * <p><strong>TOP_SECRET is the exception</strong> (P06). A stub still announces that a
 * record exists, which for a compartmented national-security file is the disclosure
 * itself — the shape of the graph around a redacted node, its degree and its edges say
 * plenty. So {@link #canRead} answers {@link Decision#hidesExistence()} for those, and
 * every caller drops the node, its edges and its contribution to any count. To a caller
 * below the clearance the record is indistinguishable from one that does not exist.
 *
 * <p>Ported from {@code web/src/lib/intel/access.ts}.
 */
public final class IntelAccess {

    /** The user-facing notice required by spec §12. */
    public static final String RESTRICTED_NOTICE = "Related record exists but access is restricted.";

    /** Institutions whose case files are readable by any institution's officers. */
    private static final Set<String> CROSS_INSTITUTION_READERS = Set.of("NISS", "RNP");

    public enum Kind { SUSPECT, CASE, CUSTODY, EVENT, WARRANT, REPORT }

    private final AuthPayload user;
    private final int clearanceRank;
    /** {@code suspects:classify} — lets holders read above their own clearance. */
    private final boolean bypassClearance;
    private final boolean canSuspects;
    private final boolean canCases;
    private final boolean canCorrections;
    private final boolean canEvents;
    private final boolean canWarrants;
    private final boolean canAudit;
    /** True when the caller may read case files owned by other institutions. */
    private final boolean crossInstitution;
    private final String institution;

    public IntelAccess(AuthPayload user) {
        this.user = user;
        this.clearanceRank = Rbac.clearanceRank(user.clearance());
        this.bypassClearance = user.can("suspects:classify");
        this.canSuspects = user.can("suspects:read");
        this.canCases = user.can("cases:read");
        this.canCorrections = user.can("corrections:read");
        this.canEvents = user.can("source_attribution:read");
        this.canWarrants = user.can("watchlist:read");
        this.canAudit = user.can("audit:read");
        this.crossInstitution = CROSS_INSTITUTION_READERS.contains(user.institution());
        this.institution = user.institution();
    }

    public AuthPayload user() {
        return user;
    }

    public boolean canSuspects() {
        return canSuspects;
    }

    public boolean canCases() {
        return canCases;
    }

    public boolean canCorrections() {
        return canCorrections;
    }

    public boolean canEvents() {
        return canEvents;
    }

    public boolean canWarrants() {
        return canWarrants;
    }

    public boolean canAudit() {
        return canAudit;
    }

    public boolean crossInstitution() {
        return crossInstitution;
    }

    public String institution() {
        return institution;
    }

    /** Does the caller's clearance reach this record's classification? */
    public boolean clearanceAllows(String classification) {
        if (bypassClearance) {
            return true;
        }
        if (classification == null || classification.isBlank()) {
            return true;
        }
        // An unrecognised classification is treated as the most restrictive level
        // rather than the least — an unknown label must never widen access. Note that
        // Rbac.clearanceRank() answers 0 for an unknown level, which would read as
        // UNCLASSIFIED, so membership is tested rather than the rank alone.
        Integer need = Rbac.CLEARANCE_RANK.get(classification);
        if (need == null) {
            return clearanceRank >= Rbac.clearanceRank("TOP_SECRET");
        }
        return clearanceRank >= need;
    }

    /** Is this institution's data in scope for the caller? */
    public boolean institutionAllows(String recordInstitution) {
        if (recordInstitution == null || recordInstitution.isBlank()) {
            return true;
        }
        return crossInstitution || recordInstitution.equals(institution);
    }

    /**
     * A read decision. {@code reason} is non-null exactly when {@code allowed} is
     * false, and is shown to the investigator verbatim.
     *
     * <p>There are three outcomes, not two. {@code denied} withholds a record's content
     * but keeps its stub, which is what spec §12 asks for. {@code hidesExistence} means
     * the record must not appear at all — no stub, no edge, no contribution to any
     * count — because for a compartmented record the stub is itself the disclosure.
     */
    public record Decision(boolean allowed, String reason, boolean hidesExistence) {
        private static final Decision OK = new Decision(true, null, false);

        /**
         * Named {@code ok} rather than {@code allowed} because a record cannot carry a
         * static factory whose name collides with a component accessor. {@code hidden}
         * is named the same way against {@code hidesExistence}.
         */
        public static Decision ok() {
            return OK;
        }

        /** Withhold the content, keep the stub — spec §12. */
        public static Decision denied(String reason) {
            return new Decision(false, reason, false);
        }

        /** Withhold the fact that the record exists — P06. */
        public static Decision hidden(String reason) {
            return new Decision(false, reason, true);
        }
    }

    /**
     * Is a record at this classification hidden outright rather than stubbed?
     *
     * <p>Only TOP_SECRET is compartmented. At SECRET and below the restricted stub
     * remains the right answer: the investigator learns a connection exists and can file
     * a formal request with the owning institution, which is the whole point of §12.
     * At TOP_SECRET that trade is off — P06 requires that the caller not learn the
     * record exists at all, and the only channel that may say otherwise is the P10
     * checkpoint, which returns a status and never a node.
     *
     * <p>An unrecognised label is treated as TOP_SECRET here for the same reason
     * {@link #clearanceAllows} treats it as the most restrictive level: otherwise an
     * unknown value would be a way to downgrade a record from hidden to merely stubbed.
     */
    public static boolean compartmented(String classification) {
        if (classification == null || classification.isBlank()) {
            return false;
        }
        Integer rank = Rbac.CLEARANCE_RANK.get(classification);
        return rank == null || rank >= Rbac.clearanceRank("TOP_SECRET");
    }

    /**
     * Decide whether a source record may contribute its content to the graph.
     *
     * @param kind           selects the permission gate
     * @param classification the row's own clearance level, if it carries one
     * @param recordInstitution the institution that owns the row
     */
    public Decision canRead(Kind kind, String classification, String recordInstitution) {
        // The compartment test runs BEFORE the permission gates, not after them. A
        // caller who fails both would otherwise receive the gate's denial — a stub —
        // and a stub for a compartmented record discloses precisely what the
        // compartment exists to hide. Whichever check fires first decides the shape of
        // the answer, so the strictest one has to go first.
        if (!clearanceAllows(classification)) {
            String reason = "Classified " + classification
                    + " — above your " + user.clearance() + " clearance";
            return compartmented(classification)
                    ? Decision.hidden(reason)
                    : Decision.denied(reason);
        }

        switch (kind) {
            case SUSPECT -> {
                if (!canSuspects) {
                    return Decision.denied("Requires suspect registry access");
                }
            }
            case CASE, REPORT -> {
                if (!canCases) {
                    return Decision.denied("Requires case file access");
                }
                if (!institutionAllows(recordInstitution)) {
                    return Decision.denied("Held by " + recordInstitution
                            + " — outside your institution's access scope");
                }
            }
            case CUSTODY -> {
                if (!canCorrections) {
                    return Decision.denied("Requires corrections records access");
                }
            }
            case EVENT -> {
                if (!canEvents) {
                    return Decision.denied("Requires source attribution access");
                }
            }
            case WARRANT -> {
                if (!canWarrants) {
                    return Decision.denied("Requires warrant/watchlist access");
                }
            }
            default -> {
                // no additional gate
            }
        }

        return Decision.ok();
    }

    /**
     * Strip a node down to the fact that it exists.
     *
     * <p>The label becomes a generic type name, every property is dropped, and
     * provenance keeps only the source institution and record type — enough for the
     * investigator to file a formal request with the owning institution, and not enough
     * to identify anybody.
     */
    public static GraphNode redact(GraphNode node, String reason) {
        GraphNode out = new GraphNode();
        out.setId(node.getId());
        out.setType(node.getType());
        out.setLabel(RESTRICTED_LABELS.getOrDefault(node.getType(), "Restricted record"));
        out.setSublabel("Access restricted");
        out.setInstitutions(new ArrayList<>(node.getInstitutions()));
        out.setClassification(node.getClassification());
        out.setRestricted(true);
        out.setRestrictedReason(reason);
        out.setFirstSeen(null);
        out.setLastSeen(null);
        out.setDegree(node.getDegree());

        List<Provenance> redacted = new ArrayList<>();
        for (Provenance p : node.getProvenance()) {
            redacted.add(new Provenance(p.sourceTable(), "", p.sourceInstitution(),
                    p.recordType(), null, null, null, null, p.classification()));
        }
        out.setProvenance(redacted);
        return out;
    }

    private static final Map<String, String> RESTRICTED_LABELS = Map.ofEntries(
            Map.entry(NodeIds.PERSON, "Restricted person record"),
            Map.entry(NodeIds.CASE, "Restricted case file"),
            Map.entry(NodeIds.CRIME, "Restricted crime record"),
            Map.entry(NodeIds.LOCATION, "Restricted location"),
            Map.entry(NodeIds.PHONE, "Restricted telephone record"),
            Map.entry(NodeIds.EMAIL, "Restricted email record"),
            Map.entry(NodeIds.NID, "Restricted identity record"),
            Map.entry(NodeIds.VEHICLE, "Restricted vehicle record"),
            Map.entry(NodeIds.ORGANIZATION, "Restricted organization"),
            Map.entry(NodeIds.DOCUMENT, "Restricted document"),
            Map.entry(NodeIds.OFFICER, "Restricted officer record"),
            Map.entry(NodeIds.EVENT, "Restricted event"));
}
