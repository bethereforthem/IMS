package rw.gov.ims.operations;

import rw.gov.ims.operations.OpsLifecycle.Action;
import rw.gov.ims.operations.OpsLifecycle.EditMode;
import rw.gov.ims.operations.OpsLifecycle.Status;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.Rbac;

import java.util.EnumSet;
import java.util.List;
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
 */
public final class OperationAccess {

    private OperationAccess() {
    }

    public static final String READ = "ops:read";
    public static final String PLAN = "ops:plan";
    public static final String APPROVE = "ops:approve";

    /** The fields of an operation these rules need. */
    public record OpView(UUID id, Status status, String leadInstitution,
                         List<String> participatingInstitutions, String classification,
                         UUID commanderId, UUID submittedBy) {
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

    public static boolean isLead(AuthPayload user, OpView op) {
        return user.institution() != null && user.institution().equals(op.leadInstitution());
    }

    public static boolean cleared(AuthPayload user, String classification) {
        return user.clearanceRank() >= Rbac.clearanceRank(classification == null ? "TOP_SECRET" : classification);
    }

    public static boolean canSee(AuthPayload user, OpView op) {
        return user.can(READ) && isMember(user, op) && cleared(user, op.classification());
    }

    /** May the caller change plan content at all (objects they own, phases, checklist)? */
    public static boolean canEditContent(AuthPayload user, OpView op) {
        return canSee(user, op) && user.can(PLAN) && OpsLifecycle.editMode(op.status()) != EditMode.LOCKED;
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
        if (!canSee(user, op) || OpsLifecycle.next(op.status(), action).isEmpty()) {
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
        return obj.releasableTo() == null ? isMember(user, op) : obj.releasableTo().contains(inst);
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
