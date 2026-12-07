package rw.gov.ims.operations;

import rw.gov.ims.operations.OpsLifecycle.Action;
import rw.gov.ims.operations.OpsLifecycle.EditMode;
import rw.gov.ims.operations.OpsLifecycle.Status;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.Rbac;

import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/**
 * Who may see and change what in an operation. Pure functions over the caller and
 * the records, so every rule here is unit-tested without a database.
 *
 * <h2>The three gates</h2>
 * <ol>
 *   <li><b>Permission</b>: {@code ops:read} to open a plan, {@code ops:plan} to edit
 *       one, {@code ops:approve} to decide on one.</li>
 *   <li><b>Institution</b>: the caller's institution must be the lead or a
 *       participating institution of the operation.</li>
 *   <li><b>Clearance</b>: the caller's clearance must be at or above the
 *       classification of the operation, and separately of each object.</li>
 * </ol>
 *
 * <h2>Object releasability</h2>
 * Each object is owned by the institution that drew it. Its {@code releasable_to}
 * list names the other institutions that may see it; {@code null} means every
 * institution in the operation. This is how a joint operation shares one picture
 * while NISS, say, keeps a source location to itself. Being the lead institution
 * does not override it.
 *
 * <h2>Collaborators</h2>
 * A plan can also be opened to named people: invited, or holding a share link and
 * its key. A collaborator passes the institution gate in their own name only;
 * the permission and clearance gates still apply to them unchanged. A
 * {@code VIEWER} reads, an {@code EDITOR} also draws, within the same object
 * rules as everyone else. Collaboration never confers a lifecycle action: only
 * the institutions in the operation submit, approve or run it.
 */
public final class OperationAccess {

    private OperationAccess() {
    }

    public static final String READ = "ops:read";
    public static final String PLAN = "ops:plan";
    public static final String APPROVE = "ops:approve";

    public static final String VIEWER = "VIEWER";
    public static final String EDITOR = "EDITOR";

    /**
     * The fields of an operation these rules need.
     *
     * @param collaborators user id to {@code VIEWER} or {@code EDITOR}
     */
    public record OpView(UUID id, Status status, String leadInstitution,
                         List<String> participatingInstitutions, String classification,
                         UUID commanderId, UUID submittedBy, Map<UUID, String> collaborators) {

        public OpView {
            collaborators = collaborators == null ? Map.of() : Map.copyOf(collaborators);
        }

        public OpView(UUID id, Status status, String leadInstitution, List<String> participatingInstitutions,
                      String classification, UUID commanderId, UUID submittedBy) {
            this(id, status, leadInstitution, participatingInstitutions, classification, commanderId, submittedBy,
                    Map.of());
        }

        public OpView withCollaborators(Map<UUID, String> collaborators) {
            return new OpView(id, status, leadInstitution, participatingInstitutions, classification, commanderId,
                    submittedBy, collaborators);
        }
    }

    /** The fields of a map object these rules need. */
    public record ObjView(String ownerInstitution, List<String> releasableTo, String classification) {
    }

    // ------------------------------------------------------------------
    // Operation level
    // ------------------------------------------------------------------

    public static boolean isMember(AuthPayload user, OpView op) {
        String inst = user.institution();
        return inst != null && (inst.equals(op.leadInstitution())
                || (op.participatingInstitutions() != null && op.participatingInstitutions().contains(inst)));
    }

    /** {@code VIEWER}, {@code EDITOR}, or null when the caller is not a named collaborator. */
    public static String collaboratorRole(AuthPayload user, OpView op) {
        return user.userId() == null ? null : op.collaborators().get(user.userId());
    }

    /** Through their institution or in their own name. */
    public static boolean hasAccess(AuthPayload user, OpView op) {
        return isMember(user, op) || collaboratorRole(user, op) != null;
    }

    public static boolean isLead(AuthPayload user, OpView op) {
        return user.institution() != null && user.institution().equals(op.leadInstitution());
    }

    public static boolean cleared(AuthPayload user, String classification) {
        return user.clearanceRank() >= Rbac.clearanceRank(classification == null ? "TOP_SECRET" : classification);
    }

    public static boolean canSee(AuthPayload user, OpView op) {
        return user.can(READ) && hasAccess(user, op) && cleared(user, op.classification());
    }

    /** May the caller change plan content at all (objects they own, phases, checklist)? */
    public static boolean canEditContent(AuthPayload user, OpView op) {
        return canSee(user, op) && user.can(PLAN) && OpsLifecycle.editMode(op.status()) != EditMode.LOCKED
                && (isMember(user, op) || EDITOR.equals(collaboratorRole(user, op)));
    }

    /**
     * Invite people, issue share links, change or remove collaborators: the lead
     * institution's planners and the commander, until the plan is archived.
     */
    public static boolean canManageSharing(AuthPayload user, OpView op) {
        boolean commander = op.commanderId() != null && op.commanderId().equals(user.userId());
        return canSee(user, op) && op.status() != Status.ARCHIVED
                && ((user.can(PLAN) && isLead(user, op)) || commander);
    }

    /** Operation-wide fields (name, partners, classification, phases) belong to the lead institution. */
    public static boolean canEditOperation(AuthPayload user, OpView op) {
        return canEditContent(user, op) && isLead(user, op);
    }

    /**
     * May the caller perform {@code action} now? Checks the state machine and the
     * caller; the reason requirement is checked by the service.
     *
     * @param allowSelfApproval when false (the default) the person who submitted a
     *                          plan cannot approve or return it: two people must
     *                          agree before an operation is authorised
     */
    public static boolean canPerform(AuthPayload user, OpView op, Action action, boolean allowSelfApproval) {
        // Lifecycle actions belong to the institutions in the operation, never to a
        // collaborator: an outside approver invited to look must not authorise it.
        if (!canSee(user, op) || !isMember(user, op) || OpsLifecycle.next(op.status(), action).isEmpty()) {
            return false;
        }
        boolean commander = op.commanderId() != null && op.commanderId().equals(user.userId());
        return switch (action) {
            case SUBMIT -> user.can(PLAN) && isLead(user, op);
            case APPROVE, RETURN -> user.can(APPROVE)
                    && (allowSelfApproval || !Objects.equals(op.submittedBy(), user.userId()));
            case ACTIVATE, COMPLETE -> (user.can(APPROVE) && isLead(user, op)) || commander;
            case ARCHIVE -> op.status() == Status.DRAFT
                    ? user.can(PLAN) && isLead(user, op)
                    : (user.can(APPROVE) && isLead(user, op)) || commander;
        };
    }

    public static Set<Action> allowedActions(AuthPayload user, OpView op, boolean allowSelfApproval) {
        Set<Action> out = EnumSet.noneOf(Action.class);
        for (Action a : OpsLifecycle.actionsFrom(op.status())) {
            if (canPerform(user, op, a, allowSelfApproval)) {
                out.add(a);
            }
        }
        return out;
    }

    // ------------------------------------------------------------------
    // Object level
    // ------------------------------------------------------------------

    public static boolean canSeeObject(AuthPayload user, OpView op, ObjView obj) {
        if (!canSee(user, op) || !cleared(user, obj.classification())) {
            return false;
        }
        String inst = user.institution();
        if (inst.equals(obj.ownerInstitution())) {
            return true;
        }
        return obj.releasableTo() == null ? hasAccess(user, op) : obj.releasableTo().contains(inst);
    }

    /** Edit or delete an existing object: visible, editable plan, and drawn by your institution or you lead. */
    public static boolean canEditObject(AuthPayload user, OpView op, ObjView obj) {
        return canEditContent(user, op) && canSeeObject(user, op, obj)
                && (user.institution().equals(obj.ownerInstitution()) || isLead(user, op));
    }

    /** No one may label an object above their own clearance: they could not read it back. */
    public static boolean canClassifyAs(AuthPayload user, String classification) {
        return Rbac.CLEARANCE_RANK.containsKey(classification) && cleared(user, classification);
    }
}
