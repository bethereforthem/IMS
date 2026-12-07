package rw.gov.ims.operations;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.operations.OperationAccess.OpView;
import rw.gov.ims.operations.OpsLifecycle.Action;
import rw.gov.ims.operations.OpsLifecycle.EditMode;
import rw.gov.ims.operations.OpsLifecycle.Status;
import rw.gov.ims.operations.OpsModels.BatchRequest;
import rw.gov.ims.operations.OpsModels.Capabilities;
import rw.gov.ims.operations.OpsModels.CreateOperationRequest;
import rw.gov.ims.operations.OpsModels.MapObject;
import rw.gov.ims.operations.OpsModels.ObjectInput;
import rw.gov.ims.operations.OpsModels.Operation;
import rw.gov.ims.operations.OpsModels.OperationList;
import rw.gov.ims.operations.OpsModels.Phase;
import rw.gov.ims.operations.OpsModels.PhaseInput;
import rw.gov.ims.operations.OpsModels.PhasesRequest;
import rw.gov.ims.operations.OpsModels.Plan;
import rw.gov.ims.operations.OpsModels.SaveResult;
import rw.gov.ims.operations.OpsModels.Snapshot;
import rw.gov.ims.operations.OpsModels.UpdateOperationRequest;
import rw.gov.ims.operations.OpsModels.VersionList;
import rw.gov.ims.operations.OpsModels.VersionSnapshot;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.Rbac;
import rw.gov.ims.service.AuditService;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * The operations planning workspace: plans, their lifecycle, their objects and
 * their history.
 *
 * <h2>Every save is a version</h2>
 * Each mutating call runs in one transaction that locks the operation row, applies
 * the change, bumps {@code plan_version} and stores a full snapshot in
 * {@code plan_versions}. Once a plan is approved the same save becomes a numbered
 * amendment (FRAGO) and must carry a reason.
 *
 * <h2>Every action is audited</h2>
 * Into the existing append-only {@code audit_log}, with before and after values,
 * under event types prefixed {@code OPS_}. A refused attempt to open a plan is
 * audited too ({@code OPS_ACCESS_DENIED}), and so is a plan opened with objects the
 * caller was not cleared to see ({@code OPS_OBJECTS_WITHHELD}).
 */
@Service
public class OperationService {

    public static final Set<String> OP_TYPES = Set.of("CORDON_SEARCH", "CHECKPOINT", "ARREST_RAID", "VIP_ESCORT",
            "EVENT_SECURITY", "BORDER_PATROL", "MISSING_PERSON", "PRISONER_TRANSFER", "CUSTOM");
    /** Institutions that run operations. Village leaders and foreign partners do not lead or join one. */
    public static final Set<String> INSTITUTIONS = Set.of("RNP", "RIB", "RDF", "NISS", "RCS");
    private static final Set<String> AFFILIATIONS = Set.of("FRIEND", "HOSTILE", "NEUTRAL", "UNKNOWN");
    private static final Set<String> OBJECT_STATUSES = Set.of("PRESENT", "PLANNED");
    private static final int MAX_BATCH = 500;
    private static final int MAX_JSON_CHARS = 16_000;

    private final OperationRepository repo;
    private final CollaborationRepository collab;
    private final AuditService audit;
    private final ObjectMapper json;
    private final boolean allowSelfApproval;

    public OperationService(OperationRepository repo, CollaborationRepository collab, AuditService audit,
                            ObjectMapper json,
                            @Value("${ims.operations.allow-self-approval:false}") boolean allowSelfApproval) {
        this.repo = repo;
        this.collab = collab;
        this.audit = audit;
        this.json = json;
        this.allowSelfApproval = allowSelfApproval;
    }

    // ------------------------------------------------------------------
    // Read
    // ------------------------------------------------------------------

    public OperationList list(AuthPayload user, String status) {
        String s = status == null || status.isBlank() ? null : OpsLifecycle.parseStatus(status).name();
        // Plans the caller's institution is in, plus plans they were invited to in
        // their own name. Only the caller's own collaborator role matters to canSee.
        Map<UUID, String> mine = collab.rolesForUser(user.userId());
        Map<UUID, Operation> byId = new LinkedHashMap<>();
        if (user.institution() != null) {
            repo.listForInstitution(user.institution(), s).forEach(o -> byId.put(o.id(), o));
        }
        if (!mine.isEmpty()) {
            repo.listByIds(mine.keySet(), s).forEach(o -> byId.putIfAbsent(o.id(), o));
        }
        List<Operation> ops = byId.values().stream()
                .filter(o -> OperationAccess.canSee(user, o.view().withCollaborators(
                        mine.containsKey(o.id()) ? Map.of(user.userId(), mine.get(o.id())) : Map.of())))
                .sorted(Comparator.comparing(Operation::updatedAt, Comparator.nullsLast(Comparator.reverseOrder())))
                .toList();
        return new OperationList(ops);
    }

    public Plan plan(AuthPayload user, UUID id) {
        Operation op = visible(user, id);
        List<MapObject> all = repo.liveObjects(id);
        List<MapObject> shown = filterObjects(user, op, all);
        int withheld = all.size() - shown.size();

        audit.event("OPS_VIEW", "READ").actor(user).target("operation", id)
                .classification(op.classification()).currentContext().saveAsync();
        if (withheld > 0) {
            audit.event("OPS_OBJECTS_WITHHELD", "READ").actor(user).target("operation", id)
                    .after(Map.of("withheld", withheld)).classification(op.classification())
                    .currentContext().saveAsync();
        }
        return new Plan(op, repo.phases(id), shown, withheld, capabilities(user, op));
    }

    /**
     * The plan again for a live refresh while someone else edits. Same rules as
     * {@link #plan}; the open was already audited, so polling for others' changes
     * does not write a view event every few seconds.
     */
    public Plan planLive(AuthPayload user, UUID id) {
        visible(user, id);
        return planAfterSave(user, id);
    }

    /** The plan after a save, by the same rules as {@link #plan} but without logging a view. */
    private Plan planAfterSave(AuthPayload user, UUID id) {
        Operation op = repo.find(id).orElseThrow();
        List<MapObject> all = repo.liveObjects(id);
        List<MapObject> shown = filterObjects(user, op, all);
        return new Plan(op, repo.phases(id), shown, all.size() - shown.size(), capabilities(user, op));
    }

    public VersionList versions(AuthPayload user, UUID id) {
        visible(user, id);
        return new VersionList(repo.versions(id));
    }

    public VersionSnapshot version(AuthPayload user, UUID id, int version) {
        Operation current = visible(user, id);
        OperationRepository.StoredVersion stored = repo.version(id, version)
                .orElseThrow(() -> ApiException.notFound("No such version"));
        Snapshot snap = json.convertValue(stored.snapshot(), Snapshot.class);
        // Visibility is judged against the operation as it is NOW: a partner removed
        // since this version was saved must not be able to read it from history.
        List<MapObject> objects = snap.objects() == null ? List.of() : snap.objects();
        List<MapObject> shown = filterObjects(user, current, objects);
        return new VersionSnapshot(stored.info(), snap.operation(), snap.phases(), shown,
                objects.size() - shown.size());
    }

    // ------------------------------------------------------------------
    // Create and update the operation
    // ------------------------------------------------------------------

    @Transactional
    public Plan create(AuthPayload user, CreateOperationRequest req) {
        if (!user.can(OperationAccess.PLAN)) {
            throw ApiException.forbidden("Your role cannot plan operations.");
        }
        String lead = user.institution();
        if (lead == null || !INSTITUTIONS.contains(lead)) {
            throw ApiException.forbidden("Your institution does not run operations.");
        }
        String codeName = requireText(req.codeName(), "Code name", 120);
        String type = req.opType() == null ? "CUSTOM" : req.opType().trim().toUpperCase();
        if (!OP_TYPES.contains(type)) {
            throw ApiException.badRequest("Unknown operation type: " + req.opType());
        }
        String classification = req.classification() == null ? "CONFIDENTIAL" : req.classification();
        if (!OperationAccess.canClassifyAs(user, classification)) {
            throw ApiException.badRequest("You cannot classify a plan above your own clearance.");
        }
        List<String> partners = institutions(req.participatingInstitutions(), lead);
        if (req.startsAt() != null && req.endsAt() != null && req.endsAt().isBefore(req.startsAt())) {
            throw ApiException.badRequest("The operation ends before it starts.");
        }

        UUID id = UUID.randomUUID();
        repo.insertOperation(id, codeName, type, lead, partners, classification, user.userId(),
                trimTo(req.mission(), 4000), req.startsAt(), req.endsAt(), checklist(req.checklist()), user.userId());

        List<Phase> phases = new ArrayList<>();
        List<String> names = req.phases() == null ? List.of() : req.phases();
        for (int i = 0; i < Math.min(names.size(), 20); i++) {
            phases.add(new Phase(UUID.randomUUID(), requireText(names.get(i), "Phase name", 120), i + 1,
                    null, null, null));
        }
        repo.replacePhases(id, phases);

        Operation op = repo.find(id).orElseThrow();
        repo.insertVersion(id, 1, "operation.create", null, false, null, op.status(), snapshot(id), user.userId());
        audit.event("OPS_CREATE", "CREATE").actor(user).target("operation", id).after(op)
                .classification(classification).currentContext().save();
        return new Plan(op, repo.phases(id), List.of(), 0, capabilities(user, op));
    }

    @Transactional
    public Plan update(AuthPayload user, UUID id, UpdateOperationRequest req) {
        Operation before = lockVisible(user, id);
        if (!OperationAccess.canEditOperation(user, view(before))) {
            throw lockedOrForbidden(before);
        }
        String reason = reasonFor(before, req.reason());

        String classification = req.classification() == null ? before.classification() : req.classification();
        if (!OperationAccess.canClassifyAs(user, classification)) {
            throw ApiException.badRequest("You cannot classify a plan above your own clearance.");
        }
        List<String> partners = req.participatingInstitutions() == null
                ? before.participatingInstitutions()
                : institutions(req.participatingInstitutions(), before.leadInstitution());
        UUID commander = req.commanderId() == null ? before.commanderId() : req.commanderId();
        if (req.commanderId() != null) {
            String inst = repo.userInstitution(commander)
                    .orElseThrow(() -> ApiException.badRequest("No such active user for commander."));
            if (!inst.equals(before.leadInstitution()) && !partners.contains(inst)) {
                throw ApiException.badRequest("The commander must belong to an institution in the operation.");
            }
        }
        var startsAt = req.startsAt() == null ? before.startsAt() : req.startsAt();
        var endsAt = req.endsAt() == null ? before.endsAt() : req.endsAt();
        if (startsAt != null && endsAt != null && endsAt.isBefore(startsAt)) {
            throw ApiException.badRequest("The operation ends before it starts.");
        }
        JsonNode checklist = req.checklist() == null ? before.checklist() : validChecklist(req.checklist());

        repo.updateOperationFields(id,
                req.codeName() == null ? before.codeName() : requireText(req.codeName(), "Code name", 120),
                partners, classification,
                req.mission() == null ? before.mission() : trimTo(req.mission(), 4000),
                commander, startsAt, endsAt, checklist, user.userId());

        saveVersion(user, before, "operation.update", reason);
        Operation after = repo.find(id).orElseThrow();
        audit.event(isAmendment(before) ? "OPS_AMEND" : "OPS_UPDATE", "UPDATE").actor(user)
                .target("operation", id).before(before).after(after).justification(reason)
                .classification(after.classification()).currentContext().save();
        return planAfterSave(user, id);
    }

    @Transactional
    public Plan replacePhases(AuthPayload user, UUID id, PhasesRequest req) {
        Operation op = lockVisible(user, id);
        if (!OperationAccess.canEditOperation(user, view(op))) {
            throw lockedOrForbidden(op);
        }
        String reason = reasonFor(op, req.reason());
        List<PhaseInput> input = req.phases() == null ? List.of() : req.phases();
        if (input.size() > 20) {
            throw ApiException.badRequest("An operation has at most 20 phases.");
        }
        List<Phase> before = repo.phases(id);
        Set<UUID> existing = before.stream().map(Phase::id).collect(Collectors.toSet());
        List<Phase> phases = new ArrayList<>();
        for (int i = 0; i < input.size(); i++) {
            PhaseInput p = input.get(i);
            // A phase id from another operation would let this call rename someone else's phase.
            UUID pid = p.id() != null && existing.contains(p.id()) ? p.id() : UUID.randomUUID();
            if (p.startsAt() != null && p.endsAt() != null && p.endsAt().isBefore(p.startsAt())) {
                throw ApiException.badRequest("Phase \"" + p.name() + "\" ends before it starts.");
            }
            phases.add(new Phase(pid, requireText(p.name(), "Phase name", 120), i + 1, p.startsAt(), p.endsAt(),
                    trimTo(p.description(), 2000)));
        }
        repo.replacePhases(id, phases);
        saveVersion(user, op, "phases.update", reason);
        audit.event(isAmendment(op) ? "OPS_AMEND" : "OPS_PHASES_UPDATE", "UPDATE").actor(user)
                .target("operation", id).before(Map.of("phases", before)).after(Map.of("phases", phases))
                .justification(reason).classification(op.classification()).currentContext().save();
        return planAfterSave(user, id);
    }

    // ------------------------------------------------------------------
    // Map objects
    // ------------------------------------------------------------------

    @Transactional
    public SaveResult saveObjects(AuthPayload user, UUID id, BatchRequest req) {
        Operation op = lockVisible(user, id);
        OpView view = view(op);
        if (!OperationAccess.canEditContent(user, view)) {
            throw lockedOrForbidden(op);
        }
        List<ObjectInput> upserts = req.upserts() == null ? List.of() : req.upserts();
        List<UUID> deletes = req.deletes() == null ? List.of() : req.deletes();
        if (upserts.isEmpty() && deletes.isEmpty()) {
            throw ApiException.badRequest("Nothing to save.");
        }
        if (upserts.size() + deletes.size() > MAX_BATCH) {
            throw ApiException.badRequest("At most " + MAX_BATCH + " changes per save.");
        }
        String reason = reasonFor(op, req.reason());
        Set<UUID> phaseIds = repo.phases(id).stream().map(Phase::id).collect(Collectors.toSet());

        List<Map<String, Object>> changes = new ArrayList<>();
        List<UUID> written = new ArrayList<>();
        Set<UUID> seen = new HashSet<>();

        for (ObjectInput in : upserts) {
            UUID oid = in.id() == null ? UUID.randomUUID() : in.id();
            if (!seen.add(oid)) {
                throw ApiException.badRequest("The same object appears twice in one save.");
            }
            MapObject existing = repo.findObject(oid).orElse(null);
            if (existing != null) {
                if (!existing.operationId().equals(id)) {
                    throw ApiException.badRequest("Object id belongs to another operation.");
                }
                if (!OperationAccess.canEditObject(user, view, existing.view())) {
                    throw ApiException.forbidden("You cannot change an object another institution drew.");
                }
                if (in.baseRev() != null && in.baseRev() != existing.rev()) {
                    throw new ApiException("\"" + nz(existing.label(), existing.kind())
                            + "\" was changed by someone else. Reload and try again.", 409);
                }
            }
            MapObject next = toObject(user, op, oid, in, existing, phaseIds);
            repo.upsertObject(next, user.userId());
            written.add(oid);
            changes.add(change(existing == null ? "create" : "update", oid, existing, next));
            syncAoi(id, next, false);
        }

        for (UUID oid : deletes) {
            if (!seen.add(oid)) {
                throw ApiException.badRequest("The same object appears twice in one save.");
            }
            MapObject existing = repo.findObject(oid)
                    .filter(o -> o.operationId().equals(id) && o.deletedAt() == null)
                    .orElseThrow(() -> ApiException.notFound("No such object on this plan."));
            if (!OperationAccess.canEditObject(user, view, existing.view())) {
                throw ApiException.forbidden("You cannot delete an object another institution drew.");
            }
            repo.softDeleteObject(oid, user.userId(), reason);
            changes.add(change("delete", oid, existing, null));
            syncAoi(id, existing, true);
        }

        String label = req.change() != null && !req.change().isBlank()
                ? trimTo(req.change(), 200) : describe(upserts.size(), deletes.size());
        int[] saved = saveVersion(user, op, label, reason);

        String event = isAmendment(op) ? "OPS_AMEND" : "OPS_OBJECTS_SAVE";
        audit.event(event, deletes.isEmpty() ? "UPDATE" : (upserts.isEmpty() ? "DELETE" : "UPDATE"))
                .actor(user).target("operation", id)
                .before(changes.stream().map(c -> c.get("before")).filter(Objects::nonNull).toList())
                .after(Map.of("plan_version", saved[0], "changes", changes))
                .justification(reason).classification(op.classification()).currentContext().save();

        List<MapObject> objects = written.stream().map(repo::findObject).flatMap(java.util.Optional::stream)
                .filter(o -> OperationAccess.canSeeObject(user, view, o.view())).toList();
        return new SaveResult(saved[0], saved[1] == 0 ? null : saved[1], objects, deletes);
    }

    /** Build the stored object from client input, enforcing ownership and limits. */
    private MapObject toObject(AuthPayload user, Operation op, UUID oid, ObjectInput in, MapObject existing,
                               Set<UUID> phaseIds) {
        String kind = in.kind() == null ? null : in.kind().trim().toLowerCase();
        String geoError = GeoJsonCheck.validate(kind, in.geometry());
        if (geoError != null) {
            throw ApiException.badRequest(geoError);
        }
        if ("circle".equals(kind) && (in.radiusM() == null || in.radiusM() <= 0 || in.radiusM() > 200_000)) {
            throw ApiException.badRequest("A circle needs a radius between 1 m and 200 km.");
        }
        String affiliation = in.affiliation() == null ? "FRIEND" : in.affiliation().toUpperCase();
        if (!AFFILIATIONS.contains(affiliation)) {
            throw ApiException.badRequest("Unknown affiliation: " + in.affiliation());
        }
        String status = in.status() == null ? "PLANNED" : in.status().toUpperCase();
        if (!OBJECT_STATUSES.contains(status)) {
            throw ApiException.badRequest("Unknown status: " + in.status());
        }
        // A new object defaults to the plan's own classification.
        String classification = in.classification() != null ? in.classification()
                : existing != null ? existing.classification() : op.classification();
        if (!OperationAccess.canClassifyAs(user, classification)) {
            throw ApiException.badRequest("You cannot classify an object above your own clearance.");
        }
        if (in.phaseId() != null && !phaseIds.contains(in.phaseId())) {
            throw ApiException.badRequest("That phase is not part of this operation.");
        }
        List<String> releasable = null;
        if (in.releasableTo() != null) {
            Set<String> members = new HashSet<>(op.participatingInstitutions());
            members.add(op.leadInstitution());
            releasable = new ArrayList<>(new LinkedHashSet<>(in.releasableTo()));
            if (!members.containsAll(releasable)) {
                throw ApiException.badRequest("An object can only be released to institutions in the operation.");
            }
        }
        JsonNode style = jsonOrEmpty(in.style(), "Style");
        JsonNode props = jsonOrEmpty(in.properties(), "Properties");
        String owner = existing != null ? existing.ownerInstitution() : user.institution();

        return new MapObject(oid, op.id(), in.phaseId(), kind, trimTo(in.graphicType(), 40),
                trimTo(in.symbolCode(), 60), affiliation, status, trimTo(in.label(), 200), in.geometry(),
                "circle".equals(kind) ? in.radiusM() : null, style, props, classification, owner, releasable,
                existing == null ? 1 : existing.rev() + 1,
                existing == null ? user.userId() : existing.createdBy(), null, null, user.userId(), null, null, null);
    }

    /** The AOI graphic is mirrored onto the operation so it can be queried spatially. */
    private void syncAoi(UUID opId, MapObject obj, boolean deleted) {
        if (!"AOI".equals(obj.graphicType()) || !"polygon".equals(obj.kind()) && !"rectangle".equals(obj.kind())) {
            return;
        }
        if (!deleted) {
            repo.setAoi(opId, obj.geometry());
            return;
        }
        repo.setAoi(opId, repo.liveObjects(opId).stream()
                .filter(o -> "AOI".equals(o.graphicType()))
                .map(MapObject::geometry).findFirst().orElse(null));
    }

    // ------------------------------------------------------------------
    // Lifecycle
    // ------------------------------------------------------------------

    @Transactional
    public Plan transition(AuthPayload user, UUID id, String actionName, String reason) {
        Action action = OpsLifecycle.parseAction(actionName)
                .orElseThrow(() -> ApiException.badRequest("Unknown action: " + actionName));
        Operation op = lockVisible(user, id);
        Status from = OpsLifecycle.parseStatus(op.status());
        Status to = OpsLifecycle.next(from, action).orElseThrow(() -> ApiException.badRequest(
                "Cannot " + action.name().toLowerCase() + " a plan that is " + from.name().toLowerCase() + "."));
        if (!OperationAccess.canPerform(user, view(op), action, allowSelfApproval)) {
            if ((action == Action.APPROVE || action == Action.RETURN)
                    && user.can(OperationAccess.APPROVE) && Objects.equals(op.submittedBy(), user.userId())) {
                throw ApiException.forbidden("A plan must be approved by someone other than the person who submitted it.");
            }
            throw ApiException.forbidden("You are not authorised to " + action.name().toLowerCase() + " this plan.");
        }
        if (OpsLifecycle.requiresReason(action) && (reason == null || reason.isBlank())) {
            throw ApiException.badRequest("Say why the plan is being returned.");
        }
        repo.setStatus(id, to.name(), user.userId());
        Operation after = repo.find(id).orElseThrow();
        saveVersionUnchecked(user, after, "status:" + from.name() + "->" + to.name(), trimTo(reason, 2000), false);

        audit.event("OPS_" + action.name(), "UPDATE").actor(user).target("operation", id)
                .before(Map.of("status", from.name())).after(Map.of("status", to.name()))
                .justification(trimTo(reason, 2000)).classification(op.classification()).currentContext().save();
        return planAfterSave(user, id);
    }

    @Transactional
    public Plan restore(AuthPayload user, UUID id, int version, String reasonIn) {
        Operation op = lockVisible(user, id);
        if (!OperationAccess.canEditOperation(user, view(op))) {
            throw lockedOrForbidden(op);
        }
        String reason = reasonFor(op, reasonIn);
        OperationRepository.StoredVersion stored = repo.version(id, version)
                .orElseThrow(() -> ApiException.notFound("No such version"));
        Snapshot snap = json.convertValue(stored.snapshot(), Snapshot.class);
        OpView view = view(op);

        // Phases come back as they were.
        repo.replacePhases(id, snap.phases() == null ? List.of() : snap.phases());
        Set<UUID> phaseIds = repo.phases(id).stream().map(Phase::id).collect(Collectors.toSet());

        // Objects: only those the restorer may edit. An object another institution
        // keeps private is neither resurrected nor removed by someone who cannot see it.
        Map<UUID, MapObject> target = (snap.objects() == null ? List.<MapObject>of() : snap.objects()).stream()
                .collect(Collectors.toMap(MapObject::id, Function.identity(), (a, b) -> a, HashMap::new));
        int restored = 0;
        int removed = 0;
        for (MapObject live : repo.liveObjects(id)) {
            if (!target.containsKey(live.id()) && OperationAccess.canEditObject(user, view, live.view())) {
                repo.softDeleteObject(live.id(), user.userId(), "Restored to version " + version);
                removed++;
            }
        }
        for (MapObject old : target.values()) {
            MapObject current = repo.findObject(old.id()).orElse(old);
            if (!OperationAccess.canEditObject(user, view, current.view())) {
                continue;
            }
            UUID phase = old.phaseId() != null && phaseIds.contains(old.phaseId()) ? old.phaseId() : null;
            repo.upsertObject(new MapObject(old.id(), id, phase, old.kind(), old.graphicType(), old.symbolCode(),
                    old.affiliation(), old.status(), old.label(), old.geometry(), old.radiusM(),
                    jsonOrEmpty(old.style(), "Style"), jsonOrEmpty(old.properties(), "Properties"),
                    old.classification(), current.ownerInstitution(), old.releasableTo(), old.rev(),
                    old.createdBy(), null, null, user.userId(), null, null, null), user.userId());
            restored++;
        }
        repo.setAoi(id, repo.liveObjects(id).stream().filter(o -> "AOI".equals(o.graphicType()))
                .map(MapObject::geometry).findFirst().orElse(null));

        saveVersion(user, op, "restore:" + version, reason);
        audit.event("OPS_RESTORE", "UPDATE").actor(user).target("operation", id)
                .after(Map.of("restored_version", version, "objects_restored", restored, "objects_removed", removed))
                .justification(reason).classification(op.classification()).currentContext().save();
        return planAfterSave(user, id);
    }

    // ------------------------------------------------------------------
    // Internals
    // ------------------------------------------------------------------

    /** Load an operation the caller may see; otherwise 404, and audit the attempt. */
    private Operation visible(AuthPayload user, UUID id) {
        return check(user, id, repo.find(id).orElse(null));
    }

    private Operation lockVisible(AuthPayload user, UUID id) {
        return check(user, id, repo.findForUpdate(id).orElse(null));
    }

    /** The access view of an operation, with its named collaborators. */
    public OpView view(Operation op) {
        return op.view().withCollaborators(collab.roles(op.id()));
    }

    private Operation check(AuthPayload user, UUID id, Operation op) {
        if (op == null) {
            throw ApiException.notFound("No such operation");
        }
        if (!OperationAccess.canSee(user, view(op))) {
            audit.event("OPS_ACCESS_DENIED", "READ").actor(user).target("operation", id)
                    .classification(op.classification()).currentContext().save();
            // 404, not 403: whether an operation exists is itself not for everyone to know.
            throw ApiException.notFound("No such operation");
        }
        return op;
    }

    private List<MapObject> filterObjects(AuthPayload user, Operation op, List<MapObject> objects) {
        OpView view = view(op);
        return objects.stream().filter(o -> OperationAccess.canSeeObject(user, view, o.view())).toList();
    }

    private Capabilities capabilities(AuthPayload user, Operation op) {
        OpView view = view(op);
        String access = OperationAccess.isMember(user, view) ? "MEMBER" : OperationAccess.collaboratorRole(user, view);
        return new Capabilities(
                OperationAccess.canEditContent(user, view),
                OperationAccess.canEditOperation(user, view),
                OpsLifecycle.editMode(view.status()).name(),
                OperationAccess.allowedActions(user, view, allowSelfApproval).stream().map(Enum::name).toList(),
                OperationAccess.canManageSharing(user, view),
                access);
    }

    private static boolean isAmendment(Operation op) {
        return OpsLifecycle.editMode(OpsLifecycle.parseStatus(op.status())) == EditMode.AMENDMENT;
    }

    private static String reasonFor(Operation op, String reason) {
        String r = trimTo(reason, 2000);
        if (isAmendment(op) && (r == null || r.isBlank())) {
            throw ApiException.badRequest("This plan is approved. Every change is an amendment and needs a reason.");
        }
        return r;
    }

    private static ApiException lockedOrForbidden(Operation op) {
        if (OpsLifecycle.editMode(OpsLifecycle.parseStatus(op.status())) == EditMode.LOCKED) {
            return new ApiException("The plan is " + op.status().toLowerCase() + " and cannot be changed.", 409);
        }
        return ApiException.forbidden("You are not authorised to change this plan.");
    }

    /** Store a new version after a content change. @return {version, amendmentNo or 0} */
    private int[] saveVersion(AuthPayload user, Operation opBefore, String change, String reason) {
        return saveVersionUnchecked(user, opBefore, change, reason, isAmendment(opBefore));
    }

    private int[] saveVersionUnchecked(AuthPayload user, Operation op, String change, String reason, boolean amendment) {
        Operation fresh = repo.find(op.id()).orElseThrow();
        int version = fresh.planVersion() + 1;
        int amendments = fresh.amendmentCount() + (amendment ? 1 : 0);
        repo.bumpVersion(op.id(), version, amendments, user.userId());
        repo.insertVersion(op.id(), version, change, reason, amendment, amendment ? amendments : null,
                fresh.status(), snapshot(op.id()), user.userId());
        return new int[]{version, amendment ? amendments : 0};
    }

    private JsonNode snapshot(UUID id) {
        return json.valueToTree(new Snapshot(repo.find(id).orElseThrow(), repo.phases(id), repo.liveObjects(id)));
    }

    private static Map<String, Object> change(String op, UUID id, MapObject before, MapObject after) {
        Map<String, Object> m = new HashMap<>();
        m.put("op", op);
        m.put("object_id", id);
        m.put("before", before);
        m.put("after", after);
        return m;
    }

    private static String describe(int upserts, int deletes) {
        if (deletes == 0) {
            return upserts == 1 ? "object.save" : "objects.save:" + upserts;
        }
        if (upserts == 0) {
            return deletes == 1 ? "object.delete" : "objects.delete:" + deletes;
        }
        return "objects.save:" + upserts + ",delete:" + deletes;
    }

    private List<String> institutions(List<String> requested, String lead) {
        List<String> out = new ArrayList<>();
        for (String inst : requested == null ? List.<String>of() : requested) {
            String i = inst == null ? "" : inst.trim().toUpperCase();
            if (!INSTITUTIONS.contains(i)) {
                throw ApiException.badRequest("Unknown institution: " + inst);
            }
            if (!i.equals(lead) && !out.contains(i)) {
                out.add(i);
            }
        }
        return out;
    }

    private JsonNode checklist(List<String> keys) {
        ArrayNode arr = JsonNodeFactory.instance.arrayNode();
        for (String k : keys == null ? List.<String>of() : keys.stream().limit(50).toList()) {
            arr.addObject().put("key", requireText(k, "Checklist item", 80)).put("done", false);
        }
        return arr;
    }

    private JsonNode validChecklist(JsonNode node) {
        if (!node.isArray() || node.size() > 50 || node.toString().length() > MAX_JSON_CHARS) {
            throw ApiException.badRequest("Malformed checklist.");
        }
        return node;
    }

    private JsonNode jsonOrEmpty(JsonNode node, String what) {
        if (node == null || node.isNull()) {
            return JsonNodeFactory.instance.objectNode();
        }
        if (!node.isObject()) {
            throw ApiException.badRequest(what + " must be an object.");
        }
        if (node.toString().length() > MAX_JSON_CHARS) {
            throw ApiException.badRequest(what + " is too large.");
        }
        return node;
    }

    private static String requireText(String value, String what, int max) {
        if (value == null || value.isBlank()) {
            throw ApiException.badRequest(what + " is required.");
        }
        String v = value.trim();
        if (v.length() > max) {
            throw ApiException.badRequest(what + " is longer than " + max + " characters.");
        }
        return v;
    }

    private static String trimTo(String value, int max) {
        if (value == null) {
            return null;
        }
        String v = value.trim();
        return v.length() > max ? v.substring(0, max) : v;
    }

    private static String nz(String a, String b) {
        return a == null || a.isBlank() ? b : a;
    }

    /** Exposed for the clearance list on the create form. */
    public static List<String> classifications(AuthPayload user) {
        return Rbac.allowedClearances(user.clearance());
    }
}
