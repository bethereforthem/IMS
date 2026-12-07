package rw.gov.ims.operations;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.JsonNode;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/**
 * Request and response shapes for the operations map. Snake-case on the wire, like
 * every other endpoint; the explicit {@code @JsonProperty} names keep that true even
 * where a record's naming-strategy handling would differ.
 */
public final class OpsModels {

    private OpsModels() {
    }

    // ------------------------------------------------------------------
    // Responses
    // ------------------------------------------------------------------

    public record Operation(
            UUID id,
            @JsonProperty("code_name") String codeName,
            @JsonProperty("op_type") String opType,
            String status,
            @JsonProperty("lead_institution") String leadInstitution,
            @JsonProperty("participating_institutions") List<String> participatingInstitutions,
            String classification,
            @JsonProperty("commander_id") UUID commanderId,
            @JsonProperty("commander_name") String commanderName,
            String mission,
            JsonNode aoi,
            @JsonProperty("starts_at") OffsetDateTime startsAt,
            @JsonProperty("ends_at") OffsetDateTime endsAt,
            JsonNode checklist,
            @JsonProperty("plan_version") int planVersion,
            @JsonProperty("amendment_count") int amendmentCount,
            @JsonProperty("created_by") UUID createdBy,
            @JsonProperty("created_by_name") String createdByName,
            @JsonProperty("created_at") OffsetDateTime createdAt,
            @JsonProperty("updated_at") OffsetDateTime updatedAt,
            @JsonProperty("submitted_by") UUID submittedBy,
            @JsonProperty("submitted_at") OffsetDateTime submittedAt,
            @JsonProperty("approved_by") UUID approvedBy,
            @JsonProperty("approved_by_name") String approvedByName,
            @JsonProperty("approved_at") OffsetDateTime approvedAt,
            @JsonProperty("activated_at") OffsetDateTime activatedAt,
            @JsonProperty("completed_at") OffsetDateTime completedAt,
            @JsonProperty("archived_at") OffsetDateTime archivedAt) {

        OperationAccess.OpView view() {
            return new OperationAccess.OpView(id, OpsLifecycle.parseStatus(status), leadInstitution,
                    participatingInstitutions, classification, commanderId, submittedBy);
        }
    }

    public record Phase(
            UUID id,
            String name,
            int ord,
            @JsonProperty("starts_at") OffsetDateTime startsAt,
            @JsonProperty("ends_at") OffsetDateTime endsAt,
            String description) {
    }

    public record MapObject(
            UUID id,
            @JsonProperty("operation_id") UUID operationId,
            @JsonProperty("phase_id") UUID phaseId,
            String kind,
            @JsonProperty("graphic_type") String graphicType,
            @JsonProperty("symbol_code") String symbolCode,
            String affiliation,
            String status,
            String label,
            JsonNode geometry,
            @JsonProperty("radius_m") Double radiusM,
            JsonNode style,
            JsonNode properties,
            String classification,
            @JsonProperty("owner_institution") String ownerInstitution,
            @JsonProperty("releasable_to") List<String> releasableTo,
            int rev,
            @JsonProperty("created_by") UUID createdBy,
            @JsonProperty("created_by_name") String createdByName,
            @JsonProperty("created_at") OffsetDateTime createdAt,
            @JsonProperty("updated_by") UUID updatedBy,
            @JsonProperty("updated_by_name") String updatedByName,
            @JsonProperty("updated_at") OffsetDateTime updatedAt,
            @JsonProperty("deleted_at") OffsetDateTime deletedAt) {

        OperationAccess.ObjView view() {
            return new OperationAccess.ObjView(ownerInstitution, releasableTo, classification);
        }
    }

    /** What the caller may do with the plan they are looking at. */
    public record Capabilities(
            @JsonProperty("can_edit") boolean canEdit,
            @JsonProperty("can_edit_operation") boolean canEditOperation,
            @JsonProperty("edit_mode") String editMode,
            List<String> actions,
            /* May invite people and issue share links. */
            @JsonProperty("can_share") boolean canShare,
            /* MEMBER (through the institution), VIEWER or EDITOR (a named collaborator). */
            String access) {
    }

    public record Plan(
            Operation operation,
            List<Phase> phases,
            List<MapObject> objects,
            /* Objects that exist but that this caller is not cleared or released to see. */
            int withheld,
            Capabilities capabilities) {
    }

    public record OperationList(List<Operation> operations) {
    }

    public record VersionInfo(
            int version,
            String change,
            String reason,
            @JsonProperty("is_amendment") boolean isAmendment,
            @JsonProperty("amendment_no") Integer amendmentNo,
            @JsonProperty("status_at_save") String statusAtSave,
            @JsonProperty("created_by") UUID createdBy,
            @JsonProperty("created_by_name") String createdByName,
            @JsonProperty("created_at") OffsetDateTime createdAt) {
    }

    public record VersionList(List<VersionInfo> versions) {
    }

    /** One stored version, filtered to what the caller may see. */
    public record VersionSnapshot(VersionInfo info, Operation operation, List<Phase> phases,
                                  List<MapObject> objects, int withheld) {
    }

    /** The result of any save. */
    public record SaveResult(
            @JsonProperty("plan_version") int planVersion,
            @JsonProperty("amendment_no") Integer amendmentNo,
            List<MapObject> objects,
            @JsonProperty("deleted_ids") List<UUID> deletedIds) {
    }

    /** What a stored version holds. Unfiltered: it is the server's record of the plan. */
    public record Snapshot(Operation operation, List<Phase> phases, List<MapObject> objects) {
    }

    // ------------------------------------------------------------------
    // Requests
    // ------------------------------------------------------------------

    public record CreateOperationRequest(
            @JsonProperty("code_name") String codeName,
            @JsonProperty("op_type") String opType,
            @JsonProperty("participating_institutions") List<String> participatingInstitutions,
            String classification,
            String mission,
            @JsonProperty("starts_at") OffsetDateTime startsAt,
            @JsonProperty("ends_at") OffsetDateTime endsAt,
            /* Phase names in order, usually from the template. */
            List<String> phases,
            /* Checklist item keys, usually from the template. */
            List<String> checklist) {
    }

    /** Every field optional; only those present change. */
    public record UpdateOperationRequest(
            @JsonProperty("code_name") String codeName,
            @JsonProperty("participating_institutions") List<String> participatingInstitutions,
            String classification,
            String mission,
            @JsonProperty("commander_id") UUID commanderId,
            @JsonProperty("starts_at") OffsetDateTime startsAt,
            @JsonProperty("ends_at") OffsetDateTime endsAt,
            JsonNode checklist,
            String reason) {
    }

    public record PhaseInput(UUID id, String name,
                             @JsonProperty("starts_at") OffsetDateTime startsAt,
                             @JsonProperty("ends_at") OffsetDateTime endsAt,
                             String description) {
    }

    public record PhasesRequest(List<PhaseInput> phases, String reason) {
    }

    public record ObjectInput(
            UUID id,
            @JsonProperty("phase_id") UUID phaseId,
            String kind,
            @JsonProperty("graphic_type") String graphicType,
            @JsonProperty("symbol_code") String symbolCode,
            String affiliation,
            String status,
            String label,
            JsonNode geometry,
            @JsonProperty("radius_m") Double radiusM,
            JsonNode style,
            JsonNode properties,
            String classification,
            @JsonProperty("releasable_to") List<String> releasableTo,
            /* The rev the client last saw; a mismatch is a 409 rather than a lost update. */
            @JsonProperty("base_rev") Integer baseRev) {
    }

    /**
     * Any number of object changes saved as ONE version: a cordon pair, a search
     * grid, an undo. {@code reason} is mandatory once the plan is approved.
     */
    public record BatchRequest(
            List<ObjectInput> upserts,
            List<UUID> deletes,
            String reason,
            /* Short label for the version list, e.g. "Add cordons". */
            String change) {
    }

    public record TransitionRequest(String action, String reason) {
    }

    public record RestoreRequest(String reason) {
    }
}
