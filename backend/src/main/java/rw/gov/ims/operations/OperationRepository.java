package rw.gov.ims.operations;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;
import rw.gov.ims.operations.OpsModels.MapObject;
import rw.gov.ims.operations.OpsModels.Operation;
import rw.gov.ims.operations.OpsModels.Phase;
import rw.gov.ims.operations.OpsModels.VersionInfo;

import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.Arrays;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Plain JDBC over the operations tables.
 *
 * <p>JDBC rather than JPA because every interesting column is Postgres-specific:
 * JSONB, enum arrays, and a PostGIS geometry generated from GeoJSON. The SQL casts
 * each value to its column type explicitly, so nothing depends on driver inference.
 * Geometry is only ever read and written as GeoJSON text; PostGIS derives the real
 * geometry itself (see 20261204_operations_map.sql).
 */
@Repository
public class OperationRepository {

    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    public OperationRepository(JdbcTemplate jdbc, ObjectMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    // ------------------------------------------------------------------
    // Operations
    // ------------------------------------------------------------------

    private static final String OP_SELECT = """
            SELECT o.id, o.code_name, o.op_type, o.status, o.lead_institution::text AS lead_institution,
                   o.participating_institutions::text[] AS partners, o.classification::text AS classification,
                   o.commander_id, cu.full_name AS commander_name, o.mission, o.aoi_json::text AS aoi_json,
                   o.starts_at, o.ends_at, o.checklist::text AS checklist, o.plan_version, o.amendment_count,
                   o.created_by, cb.full_name AS created_by_name, o.created_at, o.updated_at,
                   o.submitted_by, o.submitted_at, o.approved_by, ab.full_name AS approved_by_name,
                   o.approved_at, o.activated_at, o.completed_at, o.archived_at
              FROM public.operations o
              LEFT JOIN public.users cu ON cu.id = o.commander_id
              LEFT JOIN public.users cb ON cb.id = o.created_by
              LEFT JOIN public.users ab ON ab.id = o.approved_by
            """;

    private final RowMapper<Operation> opMapper = (rs, i) -> new Operation(
            uuid(rs, "id"), rs.getString("code_name"), rs.getString("op_type"), rs.getString("status"),
            rs.getString("lead_institution"), strings(rs.getArray("partners")), rs.getString("classification"),
            uuid(rs, "commander_id"), rs.getString("commander_name"), rs.getString("mission"),
            node(rs.getString("aoi_json")), ts(rs, "starts_at"), ts(rs, "ends_at"),
            node(rs.getString("checklist")), rs.getInt("plan_version"), rs.getInt("amendment_count"),
            uuid(rs, "created_by"), rs.getString("created_by_name"), ts(rs, "created_at"), ts(rs, "updated_at"),
            uuid(rs, "submitted_by"), ts(rs, "submitted_at"), uuid(rs, "approved_by"),
            rs.getString("approved_by_name"), ts(rs, "approved_at"), ts(rs, "activated_at"),
            ts(rs, "completed_at"), ts(rs, "archived_at"));

    /** Operations the institution leads or takes part in. Clearance is filtered by the caller. */
    public List<Operation> listForInstitution(String institution, String status) {
        String sql = OP_SELECT + """
                 WHERE (o.lead_institution = ?::institution_type
                        OR ?::institution_type = ANY (o.participating_institutions))
                """ + (status == null ? "" : " AND o.status = ?") + " ORDER BY o.updated_at DESC LIMIT 500";
        return status == null
                ? jdbc.query(sql, opMapper, institution, institution)
                : jdbc.query(sql, opMapper, institution, institution, status);
    }

    /** Operations by id: the plans a user collaborates on in their own name. */
    public List<Operation> listByIds(Collection<UUID> ids, String status) {
        if (ids.isEmpty()) {
            return List.of();
        }
        String sql = OP_SELECT + " WHERE o.id = ANY (?::uuid[])" + (status == null ? "" : " AND o.status = ?")
                + " ORDER BY o.updated_at DESC LIMIT 500";
        String arr = "{" + String.join(",", ids.stream().map(UUID::toString).toList()) + "}";
        return status == null ? jdbc.query(sql, opMapper, arr) : jdbc.query(sql, opMapper, arr, status);
    }

    public Optional<Operation> find(UUID id) {
        return jdbc.query(OP_SELECT + " WHERE o.id = ?", opMapper, id).stream().findFirst();
    }

    /** Row lock for the duration of the transaction: saves to one plan are serialised. */
    public Optional<Operation> findForUpdate(UUID id) {
        jdbc.query("SELECT id FROM public.operations WHERE id = ? FOR UPDATE", rs -> { }, id);
        return find(id);
    }

    public void insertOperation(UUID id, String codeName, String opType, String lead, List<String> partners,
                                String classification, UUID commanderId, String mission,
                                OffsetDateTime startsAt, OffsetDateTime endsAt, JsonNode checklist, UUID createdBy) {
        jdbc.update("""
                INSERT INTO public.operations (id, code_name, op_type, lead_institution, participating_institutions,
                    classification, commander_id, mission, starts_at, ends_at, checklist, created_by, updated_by)
                VALUES (?, ?, ?, ?::institution_type, ?::institution_type[], ?::clearance_level, ?, ?, ?, ?, ?::jsonb, ?, ?)
                """, id, codeName, opType, lead, pgArray(partners), classification, commanderId, mission,
                startsAt, endsAt, write(checklist), createdBy, createdBy);
    }

    public void updateOperationFields(UUID id, String codeName, List<String> partners, String classification,
                                      String mission, UUID commanderId, OffsetDateTime startsAt,
                                      OffsetDateTime endsAt, JsonNode checklist, UUID by) {
        jdbc.update("""
                UPDATE public.operations SET code_name = ?, participating_institutions = ?::institution_type[],
                       classification = ?::clearance_level, mission = ?, commander_id = ?, starts_at = ?, ends_at = ?,
                       checklist = ?::jsonb, updated_by = ?, updated_at = NOW()
                 WHERE id = ?
                """, codeName, pgArray(partners), classification, mission, commanderId, startsAt, endsAt,
                write(checklist), by, id);
    }

    public void setAoi(UUID id, JsonNode aoi) {
        jdbc.update("UPDATE public.operations SET aoi_json = ?::jsonb WHERE id = ?", write(aoi), id);
    }

    public void setStatus(UUID id, String status, UUID by) {
        String stamp = switch (status) {
            case "SUBMITTED" -> ", submitted_by = ?, submitted_at = NOW()";
            case "APPROVED" -> ", approved_by = ?, approved_at = NOW()";
            case "ACTIVE" -> ", activated_at = NOW()";
            case "COMPLETED" -> ", completed_at = NOW()";
            case "ARCHIVED" -> ", archived_at = NOW()";
            // Returned to draft: the earlier submission no longer stands.
            case "DRAFT" -> ", submitted_by = NULL, submitted_at = NULL";
            default -> "";
        };
        String sql = "UPDATE public.operations SET status = ?, updated_by = ?, updated_at = NOW()" + stamp + " WHERE id = ?";
        if (stamp.contains("?")) {
            jdbc.update(sql, status, by, by, id);
        } else {
            jdbc.update(sql, status, by, id);
        }
    }

    public void bumpVersion(UUID id, int version, int amendmentCount, UUID by) {
        jdbc.update("""
                UPDATE public.operations SET plan_version = ?, amendment_count = ?, updated_by = ?, updated_at = NOW()
                 WHERE id = ?
                """, version, amendmentCount, by, id);
    }

    /** Is this user real, and which institution do they belong to? */
    public Optional<String> userInstitution(UUID userId) {
        return jdbc.query("""
                SELECT u.institution::text FROM public.users u
                 WHERE u.id = ? AND u.active AND u.institution IS NOT NULL
                """, (rs, i) -> rs.getString(1), userId).stream().findFirst();
    }

    // ------------------------------------------------------------------
    // Phases
    // ------------------------------------------------------------------

    private final RowMapper<Phase> phaseMapper = (rs, i) -> new Phase(uuid(rs, "id"), rs.getString("name"),
            rs.getInt("ord"), ts(rs, "starts_at"), ts(rs, "ends_at"), rs.getString("description"));

    public List<Phase> phases(UUID operationId) {
        return jdbc.query("""
                SELECT id, name, ord, starts_at, ends_at, description FROM public.operation_phases
                 WHERE operation_id = ? ORDER BY ord
                """, phaseMapper, operationId);
    }

    /** Replace the phase list. Objects in a removed phase fall back to "all phases" (FK SET NULL). */
    public void replacePhases(UUID operationId, List<Phase> phases) {
        List<UUID> keep = phases.stream().map(Phase::id).toList();
        if (keep.isEmpty()) {
            jdbc.update("DELETE FROM public.operation_phases WHERE operation_id = ?", operationId);
        } else {
            jdbc.update("DELETE FROM public.operation_phases WHERE operation_id = ? AND NOT (id = ANY (?::uuid[]))",
                    operationId, "{" + String.join(",", keep.stream().map(UUID::toString).toList()) + "}");
        }
        for (Phase p : phases) {
            jdbc.update("""
                    INSERT INTO public.operation_phases (id, operation_id, name, ord, starts_at, ends_at, description)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, ord = EXCLUDED.ord,
                        starts_at = EXCLUDED.starts_at, ends_at = EXCLUDED.ends_at, description = EXCLUDED.description
                     WHERE operation_phases.operation_id = EXCLUDED.operation_id
                    """, p.id(), operationId, p.name(), p.ord(), p.startsAt(), p.endsAt(), p.description());
        }
    }

    // ------------------------------------------------------------------
    // Map objects
    // ------------------------------------------------------------------

    private static final String OBJ_SELECT = """
            SELECT m.id, m.operation_id, m.phase_id, m.kind, m.graphic_type, m.symbol_code, m.affiliation, m.status,
                   m.label, m.geometry_json::text AS geometry_json, m.radius_m, m.style::text AS style,
                   m.properties::text AS properties, m.classification::text AS classification,
                   m.owner_institution::text AS owner_institution, m.releasable_to::text[] AS releasable_to,
                   m.rev, m.created_by, cb.full_name AS created_by_name, m.created_at,
                   m.updated_by, ub.full_name AS updated_by_name, m.updated_at, m.deleted_at
              FROM public.map_objects m
              LEFT JOIN public.users cb ON cb.id = m.created_by
              LEFT JOIN public.users ub ON ub.id = m.updated_by
            """;

    private final RowMapper<MapObject> objMapper = (rs, i) -> {
        double radius = rs.getDouble("radius_m");
        Double radiusM = rs.wasNull() ? null : radius;
        Array rel = rs.getArray("releasable_to");
        return new MapObject(uuid(rs, "id"), uuid(rs, "operation_id"), uuid(rs, "phase_id"), rs.getString("kind"),
                rs.getString("graphic_type"), rs.getString("symbol_code"), rs.getString("affiliation"),
                rs.getString("status"), rs.getString("label"), node(rs.getString("geometry_json")), radiusM,
                node(rs.getString("style")), node(rs.getString("properties")), rs.getString("classification"),
                rs.getString("owner_institution"), rel == null ? null : strings(rel), rs.getInt("rev"),
                uuid(rs, "created_by"), rs.getString("created_by_name"), ts(rs, "created_at"),
                uuid(rs, "updated_by"), rs.getString("updated_by_name"), ts(rs, "updated_at"), ts(rs, "deleted_at"));
    };

    /** Live (not deleted) objects of an operation. */
    public List<MapObject> liveObjects(UUID operationId) {
        return jdbc.query(OBJ_SELECT + " WHERE m.operation_id = ? AND m.deleted_at IS NULL ORDER BY m.created_at",
                objMapper, operationId);
    }

    /** One object, deleted or not. */
    public Optional<MapObject> findObject(UUID id) {
        return jdbc.query(OBJ_SELECT + " WHERE m.id = ?", objMapper, id).stream().findFirst();
    }

    /**
     * Insert, or replace and undelete. The owner and creator of an existing object
     * never change; {@code rev} counts every write.
     */
    public void upsertObject(MapObject o, UUID by) {
        jdbc.update("""
                INSERT INTO public.map_objects (id, operation_id, phase_id, kind, graphic_type, symbol_code, affiliation,
                    status, label, geometry_json, radius_m, style, properties, classification, owner_institution,
                    releasable_to, created_by, updated_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?::jsonb, ?::jsonb, ?::clearance_level,
                        ?::institution_type, ?::institution_type[], ?, ?)
                ON CONFLICT (id) DO UPDATE SET
                    phase_id = EXCLUDED.phase_id, kind = EXCLUDED.kind, graphic_type = EXCLUDED.graphic_type,
                    symbol_code = EXCLUDED.symbol_code, affiliation = EXCLUDED.affiliation, status = EXCLUDED.status,
                    label = EXCLUDED.label, geometry_json = EXCLUDED.geometry_json, radius_m = EXCLUDED.radius_m,
                    style = EXCLUDED.style, properties = EXCLUDED.properties,
                    classification = EXCLUDED.classification, releasable_to = EXCLUDED.releasable_to,
                    rev = map_objects.rev + 1, updated_by = EXCLUDED.updated_by, updated_at = NOW(),
                    deleted_at = NULL, deleted_by = NULL, delete_reason = NULL
                 WHERE map_objects.operation_id = EXCLUDED.operation_id
                """, o.id(), o.operationId(), o.phaseId(), o.kind(), o.graphicType(), o.symbolCode(), o.affiliation(),
                o.status(), o.label(), write(o.geometry()), o.radiusM(), write(o.style()), write(o.properties()),
                o.classification(), o.ownerInstitution(), o.releasableTo() == null ? null : pgArray(o.releasableTo()),
                by, by);
    }

    public void softDeleteObject(UUID id, UUID by, String reason) {
        jdbc.update("""
                UPDATE public.map_objects SET deleted_at = NOW(), deleted_by = ?, delete_reason = ?,
                       rev = rev + 1, updated_by = ?, updated_at = NOW()
                 WHERE id = ? AND deleted_at IS NULL
                """, by, reason, by, id);
    }

    // ------------------------------------------------------------------
    // Versions
    // ------------------------------------------------------------------

    private static final String VERSION_COLS = """
            v.version, v.change, v.reason, v.is_amendment, v.amendment_no, v.status_at_save, v.created_by,
            u.full_name AS created_by_name, v.created_at
            """;

    private final RowMapper<VersionInfo> versionMapper = (rs, i) -> {
        int no = rs.getInt("amendment_no");
        Integer amendmentNo = rs.wasNull() ? null : no;
        return new VersionInfo(rs.getInt("version"), rs.getString("change"), rs.getString("reason"),
                rs.getBoolean("is_amendment"), amendmentNo, rs.getString("status_at_save"),
                uuid(rs, "created_by"), rs.getString("created_by_name"), ts(rs, "created_at"));
    };

    public void insertVersion(UUID operationId, int version, String change, String reason, boolean amendment,
                              Integer amendmentNo, String status, JsonNode snapshot, UUID by) {
        jdbc.update("""
                INSERT INTO public.plan_versions (operation_id, version, change, reason, is_amendment, amendment_no,
                    status_at_save, snapshot, created_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?)
                """, operationId, version, change, reason, amendment, amendmentNo, status, write(snapshot), by);
    }

    public List<VersionInfo> versions(UUID operationId) {
        return jdbc.query("SELECT " + VERSION_COLS + """
                 FROM public.plan_versions v LEFT JOIN public.users u ON u.id = v.created_by
                 WHERE v.operation_id = ? ORDER BY v.version DESC LIMIT 1000
                """, versionMapper, operationId);
    }

    public record StoredVersion(VersionInfo info, JsonNode snapshot) {
    }

    public Optional<StoredVersion> version(UUID operationId, int version) {
        return jdbc.query("SELECT " + VERSION_COLS + """
                , v.snapshot::text AS snapshot
                 FROM public.plan_versions v LEFT JOIN public.users u ON u.id = v.created_by
                 WHERE v.operation_id = ? AND v.version = ?
                """, (rs, i) -> new StoredVersion(versionMapper.mapRow(rs, i), node(rs.getString("snapshot"))),
                operationId, version).stream().findFirst();
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    private static UUID uuid(ResultSet rs, String col) throws SQLException {
        return rs.getObject(col, UUID.class);
    }

    private static OffsetDateTime ts(ResultSet rs, String col) throws SQLException {
        return rs.getObject(col, OffsetDateTime.class);
    }

    private static List<String> strings(Array array) throws SQLException {
        if (array == null) {
            return List.of();
        }
        Object[] values = (Object[]) array.getArray();
        return Arrays.stream(values).map(String::valueOf).toList();
    }

    /** Postgres array literal. Values are enum names validated by the service, never free text. */
    static String pgArray(List<String> values) {
        return values == null ? "{}" : "{" + String.join(",", values) + "}";
    }

    private JsonNode node(String text) {
        if (text == null) {
            return null;
        }
        try {
            return json.readTree(text);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Stored JSON is unreadable", e);
        }
    }

    private String write(JsonNode node) {
        return node == null || node.isNull() ? null : node.toString();
    }
}
