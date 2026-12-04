package rw.gov.ims.operations;

import java.util.EnumSet;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * The operation lifecycle, as a pure table: which action moves which status where,
 * and how the plan may be edited in each status.
 *
 * <pre>
 *   DRAFT ──submit──► SUBMITTED ──approve──► APPROVED ──activate──► ACTIVE ──complete──► COMPLETED ──archive──► ARCHIVED
 *     ▲                   │
 *     └──────return───────┘          DRAFT ──archive──► ARCHIVED   (abandoned plan)
 * </pre>
 *
 * <p>No I/O and no Spring: who may perform an action is {@link OperationAccess}'s
 * question; this class only knows the shape of the state machine.
 */
public final class OpsLifecycle {

    private OpsLifecycle() {
    }

    public enum Status { DRAFT, SUBMITTED, APPROVED, ACTIVE, COMPLETED, ARCHIVED }

    public enum Action { SUBMIT, RETURN, APPROVE, ACTIVATE, COMPLETE, ARCHIVE }

    /**
     * How the plan's content (objects, phases, metadata) may change in a status.
     *
     * <ul>
     *   <li>{@code FREE}: edit at will; every save is still a version.</li>
     *   <li>{@code AMENDMENT}: the plan is approved and locked, so every change is a
     *       numbered amendment (FRAGO) and must carry a reason.</li>
     *   <li>{@code LOCKED}: no content changes at all, either because the plan is
     *       awaiting a decision or because the operation is over.</li>
     * </ul>
     */
    public enum EditMode { FREE, AMENDMENT, LOCKED }

    private static final Map<Action, Set<Status>> FROM = Map.of(
            Action.SUBMIT, EnumSet.of(Status.DRAFT),
            Action.RETURN, EnumSet.of(Status.SUBMITTED),
            Action.APPROVE, EnumSet.of(Status.SUBMITTED),
            Action.ACTIVATE, EnumSet.of(Status.APPROVED),
            Action.COMPLETE, EnumSet.of(Status.ACTIVE),
            Action.ARCHIVE, EnumSet.of(Status.COMPLETED, Status.DRAFT));

    private static final Map<Action, Status> TO = Map.of(
            Action.SUBMIT, Status.SUBMITTED,
            Action.RETURN, Status.DRAFT,
            Action.APPROVE, Status.APPROVED,
            Action.ACTIVATE, Status.ACTIVE,
            Action.COMPLETE, Status.COMPLETED,
            Action.ARCHIVE, Status.ARCHIVED);

    /** The status {@code action} leads to from {@code from}, or empty if it is not allowed. */
    public static Optional<Status> next(Status from, Action action) {
        if (from == null || action == null || !FROM.get(action).contains(from)) {
            return Optional.empty();
        }
        return Optional.of(TO.get(action));
    }

    /** Actions the state machine allows from {@code from}, before any permission check. */
    public static Set<Action> actionsFrom(Status from) {
        Set<Action> out = EnumSet.noneOf(Action.class);
        for (Action a : Action.values()) {
            if (FROM.get(a).contains(from)) {
                out.add(a);
            }
        }
        return out;
    }

    public static EditMode editMode(Status status) {
        return switch (status) {
            case DRAFT -> EditMode.FREE;
            case APPROVED, ACTIVE -> EditMode.AMENDMENT;
            case SUBMITTED, COMPLETED, ARCHIVED -> EditMode.LOCKED;
        };
    }

    /** Returning a plan to its author without saying why is not a decision anyone can act on. */
    public static boolean requiresReason(Action action) {
        return action == Action.RETURN;
    }

    public static Status parseStatus(String value) {
        return Status.valueOf(value.trim().toUpperCase(Locale.ROOT));
    }

    public static Optional<Action> parseAction(String value) {
        if (value == null) {
            return Optional.empty();
        }
        try {
            return Optional.of(Action.valueOf(value.trim().toUpperCase(Locale.ROOT)));
        } catch (IllegalArgumentException e) {
            return Optional.empty();
        }
    }
}
