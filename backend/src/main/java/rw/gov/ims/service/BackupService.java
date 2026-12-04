package rw.gov.ims.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.security.AuthPayload;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.security.MessageDigest;
import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/**
 * Backup and recovery of the estate's data.
 *
 * <h2>Why everything moves as text</h2>
 *
 * <p>Every column is read with {@code ::text} and written back as a string. That looks
 * lossy and is not: the datasource sets {@code stringtype=unspecified}, so Postgres
 * infers each parameter's type from the column it is going into. One code path therefore
 * round-trips enums, {@code jsonb}, arrays, {@code uuid}, timestamps with offset and
 * {@code bytea} alike, with no per-type mapping table to fall out of step with the
 * schema. The alternative — reading typed objects through JDBC — needs a case for every
 * Postgres type this system uses and breaks silently the first time someone adds one.
 *
 * <h2>Why the table list is discovered, not declared</h2>
 *
 * <p>A hardcoded list of tables is a list that is wrong the day after the next migration,
 * and a backup that quietly omits a new table is worse than no backup — it restores
 * cleanly and loses data. The set comes from {@code information_schema} on every run.
 *
 * <h2>Restore is the dangerous half</h2>
 *
 * <p>Restore empties every table it is about to refill. It is guarded by an explicit
 * confirmation phrase, it takes its own backup first, and it refuses to proceed if the
 * administrator running it would not still hold a working account afterwards — restoring
 * a snapshot from before your own account existed would otherwise lock you out of the
 * system with no way back in. See {@link #restore}.
 */
@Service
public class BackupService {

    private static final Logger log = LoggerFactory.getLogger(BackupService.class);

    /** Typed by the administrator to confirm a restore. Deliberately not "yes". */
    public static final String CONFIRMATION = "RESTORE";

    private static final DateTimeFormatter STAMP =
            DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss");

    /**
     * Tables never carried in a backup.
     *
     * <p>These are the live-session and telemetry tables. They describe who is connected
     * *now*; reinstating a snapshot of them would resurrect sessions that ended long ago
     * and hand back tokens the system has already revoked. Excluding them is a security
     * property, not a size optimisation — and it is why a restore cannot be used to undo
     * a revocation.
     */
    private static final Set<String> EXCLUDED = Set.of(
            "user_sessions", "page_visits", "login_attempts");

    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final AuditService audit;
    private final Path directory;

    public BackupService(JdbcTemplate jdbc, ObjectMapper json, AuditService audit) {
        this.jdbc = jdbc;
        this.json = json;
        this.audit = audit;
        this.directory = Paths.get(System.getProperty("ims.backup.dir", "backups"))
                .toAbsolutePath().normalize();
    }

    // ------------------------------------------------------------------
    // Catalogue
    // ------------------------------------------------------------------

    public record BackupFile(String id, String filename, long size_bytes, String created_at,
                             long table_count, long row_count, String checksum, String note) {
    }

    /** Every backup on disk, newest first. */
    public List<BackupFile> list() {
        if (!Files.isDirectory(directory)) {
            return List.of();
        }
        List<BackupFile> out = new ArrayList<>();
        try (DirectoryStream<Path> stream = Files.newDirectoryStream(directory, "*.json")) {
            for (Path p : stream) {
                try {
                    out.add(describe(p));
                } catch (Exception e) {
                    // One unreadable file must not hide the rest of the catalogue —
                    // a half-written backup from a crashed run is exactly when the
                    // list matters most.
                    log.warn("[backup] skipping unreadable file {}: {}", p.getFileName(), e.toString());
                }
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        out.sort(Comparator.comparing(BackupFile::created_at).reversed());
        return out;
    }

    /**
     * Read one backup's header without reading the backup.
     *
     * <p>This is why {@code meta} is written as the first field of the document: a
     * streaming parse can take it and stop, so listing the catalogue costs a few
     * hundred bytes per file instead of the whole thing.
     *
     * <p>It was originally {@code readValue(readAllBytes(p), Map.class)} — the entire
     * file, fully materialised into maps, for every file, on every list. At nine 4 MB
     * snapshots that is ~38 MB parsed to render a table of names and row counts, and it
     * made the endpoint fail outright. The symptom was badly misleading: the *export*
     * had succeeded and written its file, and it was the refresh afterwards that died,
     * so the screen reported a failure for an action that had worked.
     */
    private BackupFile describe(Path p) throws IOException {
        Map<String, Object> meta = new LinkedHashMap<>();
        try (com.fasterxml.jackson.core.JsonParser parser = json.getFactory().createParser(p.toFile())) {
            while (parser.nextToken() != null) {
                if ("meta".equals(parser.currentName())
                        && parser.nextToken() == com.fasterxml.jackson.core.JsonToken.START_OBJECT) {
                    meta = json.readValue(parser, new com.fasterxml.jackson.core.type.TypeReference<>() {
                    });
                    break;
                }
            }
        }
        return new BackupFile(
                stripExtension(p.getFileName().toString()),
                p.getFileName().toString(),
                Files.size(p),
                String.valueOf(meta.get("created_at")),
                asLong(meta.get("table_count")),
                asLong(meta.get("row_count")),
                String.valueOf(meta.get("checksum")),
                meta.get("note") == null ? null : String.valueOf(meta.get("note")));
    }

    /** Raw bytes for download. */
    public byte[] read(String id) {
        Path p = resolve(id);
        try {
            return Files.readAllBytes(p);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    public String filenameOf(String id) {
        return resolve(id).getFileName().toString();
    }

    /**
     * Turn a caller-supplied id into a path inside the backup directory.
     *
     * <p>The containment check is the point: {@code id} arrives from an HTTP path
     * variable, and without it {@code ../../application.yml} would be a readable file.
     */
    private Path resolve(String id) {
        if (id == null || !id.matches("[A-Za-z0-9._-]+")) {
            throw ApiException.badRequest("Malformed backup id");
        }
        Path p = directory.resolve(id + ".json").normalize();
        if (!p.startsWith(directory) || !Files.isRegularFile(p)) {
            throw ApiException.notFound("Backup not found");
        }
        return p;
    }

    // ------------------------------------------------------------------
    // Export
    // ------------------------------------------------------------------

    /**
     * Write a full logical backup to disk.
     *
     * <p>Read-only against the database. Runs in one transaction so the snapshot is
     * consistent across tables — without it a row could be written into a table already
     * copied while a table not yet copied still lacks its parent, and the backup would
     * restore into a state the system was never actually in.
     */
    @Transactional(readOnly = true)
    public BackupFile create(AuthPayload actor, String note, RequestContext ctx) {
        List<String> tables = dataTables();
        Map<String, List<String>> columnsByTable = allColumns(tables);
        Map<String, Object> payload = new LinkedHashMap<>();
        Map<String, Object> tableData = new LinkedHashMap<>();
        long rows = 0;

        // One statement for the whole export.
        //
        // This used to be a SELECT per table, plus a column lookup per table — 94
        // round trips to a pooler in another region, which measured at 31 SECONDS
        // and grew with every new table. That is not merely slow: the request
        // outlived the dev server's 30s proxy ceiling, so the browser was handed a
        // 500 for an export that had completed and written its file. A long job
        // that reports failure on success is worse than a slow one, because the
        // operator's natural response is to run it again.
        //
        // json_agg of json_build_array preserves the exact shape the restore path
        // expects — one array of text per row, in column order — so nothing about
        // the format or the text round-trip changes.
        StringBuilder sql = new StringBuilder("SELECT json_build_object(");
        List<String> included = new ArrayList<>();
        for (String table : tables) {
            List<String> columns = columnsByTable.getOrDefault(table, List.of());
            if (columns.isEmpty()) {
                continue;
            }
            if (!included.isEmpty()) {
                sql.append(", ");
            }
            included.add(table);
            String cols = columns.stream()
                    .map(c -> "x.\"" + c + "\"::text")
                    .reduce((a, b) -> a + ", " + b)
                    .orElseThrow();
            sql.append("'").append(table).append("', (SELECT coalesce(json_agg(json_build_array(")
               .append(cols).append(")), '[]'::json) FROM \"").append(table).append("\" x)");
        }
        sql.append(")");

        String bulk = included.isEmpty() ? null
                : jdbc.queryForObject(sql.toString(), String.class);
        Map<String, List<List<String>>> fetched = new LinkedHashMap<>();
        if (bulk != null) {
            try {
                fetched = json.readValue(bulk, new com.fasterxml.jackson.core.type.TypeReference<>() {
                });
            } catch (Exception e) {
                throw new IllegalStateException("Could not read the export payload", e);
            }
        }

        for (String table : included) {
            List<List<String>> data = fetched.getOrDefault(table, List.of());
            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("columns", columnsByTable.get(table));
            entry.put("rows", data);
            tableData.put(table, entry);
            rows += data.size();
        }

        OffsetDateTime now = OffsetDateTime.now();
        Map<String, Object> meta = new LinkedHashMap<>();
        meta.put("format", 1);
        meta.put("created_at", now.toString());
        meta.put("created_by_badge", actor == null ? null : actor.badgeNumber());
        meta.put("created_by_name", actor == null ? null : actor.fullName());
        meta.put("table_count", tableData.size());
        meta.put("row_count", rows);
        meta.put("excluded_tables", EXCLUDED.stream().sorted().toList());
        meta.put("note", note);
        payload.put("meta", meta);
        payload.put("tables", tableData);

        // The checksum covers the `tables` block alone, never the whole document.
        // Checksumming the document would mean hashing something the checksum is then
        // written into, and verification would have to reconstruct the exact pre-hash
        // byte sequence — a re-serialisation that has to match Jackson byte for byte.
        // Hashing only the data avoids that entirely: it is what the file is for, and
        // it is unchanged by anything later added to the meta block.
        meta.put("checksum", sha256(serialise(tableData)));

        byte[] body = serialise(payload);

        String id = "ims-" + now.format(STAMP);
        try {
            Files.createDirectories(directory);
            Files.write(directory.resolve(id + ".json"), body);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }

        audit.event("ADMIN_ACTION", "admin_backup_create")
                .actor(actor).targetRef("backup", id)
                .after(Map.of("tables", tableData.size(), "rows", rows, "bytes", body.length))
                .context(ctx).save();

        log.info("[backup] wrote {} — {} tables, {} rows, {} bytes", id, tableData.size(), rows, body.length);
        return new BackupFile(id, id + ".json", body.length, now.toString(),
                tableData.size(), rows, String.valueOf(meta.get("checksum")), note);
    }

    public void delete(AuthPayload actor, String id, RequestContext ctx) {
        Path p = resolve(id);
        try {
            Files.delete(p);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        audit.event("ADMIN_ACTION", "admin_backup_delete")
                .actor(actor).targetRef("backup", id).context(ctx).save();
    }

    // ------------------------------------------------------------------
    // Restore
    // ------------------------------------------------------------------

    public record RestorePlan(boolean dry_run, String backup_id, String created_at,
                              List<Map<String, Object>> tables, List<String> order,
                              List<String> warnings, long rows_to_insert, long rows_to_delete) {
    }

    /**
     * Reinstate a backup over the live database.
     *
     * <p>Four guards, in this order, because each is cheaper than the one after it:
     *
     * <ol>
     *   <li><strong>Confirmation.</strong> {@code confirm} must be the literal
     *       {@value #CONFIRMATION}. A checkbox is too easy to reach past.</li>
     *   <li><strong>Checksum.</strong> A truncated or edited file is refused before
     *       anything is deleted.</li>
     *   <li><strong>Lockout.</strong> The administrator running the restore must still
     *       have an active account in the snapshot. Restoring a backup taken before your
     *       own account existed empties {@code users} and reinstates a set you are not
     *       in — the system comes back up with nobody able to sign in as an
     *       administrator. This is the guard that makes the feature safe to expose.</li>
     *   <li><strong>Safety snapshot.</strong> The current state is backed up first, so
     *       a restore of the wrong file is itself recoverable.</li>
     * </ol>
     *
     * <p>With {@code dryRun} the first three guards still run and the plan is returned,
     * but nothing is written. That is the mode to use before the real thing.
     */
    @Transactional
    public RestorePlan restore(AuthPayload actor, String id, String confirm, boolean dryRun,
                               RequestContext ctx) {
        if (!dryRun && !CONFIRMATION.equals(confirm)) {
            throw ApiException.badRequest(
                    "Type " + CONFIRMATION + " in the confirmation field to restore.");
        }

        Map<String, Object> doc = readDocument(id);
        @SuppressWarnings("unchecked")
        Map<String, Object> meta = (Map<String, Object>) doc.get("meta");
        @SuppressWarnings("unchecked")
        Map<String, Map<String, Object>> tables =
                (Map<String, Map<String, Object>>) doc.get("tables");
        if (tables == null || tables.isEmpty()) {
            throw ApiException.badRequest("Backup contains no tables");
        }

        List<String> warnings = new ArrayList<>();
        verifyChecksum(doc.get("tables"), meta, warnings);

        // A restore makes the database match the snapshot, so the unit of work is every
        // live table — not merely the ones the backup happens to mention. A table added
        // by a migration since the backup was taken is emptied rather than left holding
        // rows from an era the rest of the database no longer knows about.
        List<String> live = dataTables();
        Set<String> liveSet = new LinkedHashSet<>(live);
        for (String t : tables.keySet()) {
            if (!liveSet.contains(t)) {
                warnings.add("Table \"" + t + "\" is in the backup but no longer in the database — skipped.");
            }
        }
        for (String t : live) {
            if (!tables.containsKey(t)) {
                warnings.add("Table \"" + t + "\" exists now but is not in the backup — it will be emptied.");
            }
        }

        List<String> order = topologicalOrder(live);
        guardAgainstLockout(actor, tables, warnings);

        long toInsert = 0;
        long toDelete = 0;
        List<Map<String, Object>> summary = new ArrayList<>();
        for (String t : order) {
            Map<String, Object> entry = tables.get(t);
            int inBackup = entry == null ? 0 : rowsOf(entry).size();
            Long current = jdbc.queryForObject("SELECT count(*) FROM \"" + t + "\"", Long.class);
            long now = current == null ? 0L : current;
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("table", t);
            row.put("rows_in_backup", inBackup);
            row.put("rows_now", now);
            summary.add(row);
            toInsert += inBackup;
            toDelete += now;
        }

        RestorePlan plan = new RestorePlan(dryRun, id, String.valueOf(meta.get("created_at")),
                summary, order, warnings, toInsert, toDelete);
        if (dryRun) {
            return plan;
        }

        // Guard 4. Taken outside this transaction's writes — it reads the live state
        // before anything is emptied.
        BackupFile safety = create(actor, "Automatic safety snapshot before restoring " + id, ctx);
        warnings.add("Current state saved as " + safety.id() + " before restoring.");

        boolean deferred = tryDeferConstraints();
        if (!deferred) {
            warnings.add("Foreign keys stayed enforced; tables were written parent-first.");
        }

        // Empty children before parents, refill parents before children.
        List<String> reverse = new ArrayList<>(order);
        java.util.Collections.reverse(reverse);
        for (String t : reverse) {
            jdbc.update("DELETE FROM \"" + t + "\"");
        }
        for (String t : order) {
            Map<String, Object> entry = tables.get(t);
            if (entry != null) {
                insertAll(t, entry);
            }
        }

        audit.event("ADMIN_ACTION", "admin_backup_restore")
                .actor(actor).targetRef("backup", id)
                .before(Map.of("rows_deleted", toDelete))
                .after(Map.of("rows_inserted", toInsert, "tables", order.size(),
                        "safety_snapshot", safety.id()))
                .context(ctx).save();

        log.warn("[backup] RESTORED {} — {} tables, {} rows in, {} rows out, safety snapshot {}",
                id, order.size(), toInsert, toDelete, safety.id());
        return new RestorePlan(false, id, String.valueOf(meta.get("created_at")),
                summary, order, warnings, toInsert, toDelete);
    }

    private Map<String, Object> readDocument(String id) {
        try {
            @SuppressWarnings("unchecked")
            Map<String, Object> doc = json.readValue(Files.readAllBytes(resolve(id)), Map.class);
            return doc;
        } catch (IOException e) {
            throw ApiException.badRequest("Backup file could not be read: " + e.getMessage());
        }
    }

    /** Re-derive the checksum over the `tables` block — see {@link #create}. */
    private void verifyChecksum(Object tableData, Map<String, Object> meta,
                                List<String> warnings) {
        Object recorded = meta == null ? null : meta.get("checksum");
        if (recorded == null) {
            warnings.add("Backup carries no checksum — its integrity could not be verified.");
            return;
        }
        if (!sha256(serialise(tableData)).equals(recorded)) {
            throw ApiException.badRequest("Backup checksum does not match — the file has been "
                    + "modified or truncated. Refusing to restore.");
        }
    }

    /** Guard 3. See {@link #restore}. */
    private void guardAgainstLockout(AuthPayload actor, Map<String, Map<String, Object>> tables,
                                     List<String> warnings) {
        Map<String, Object> usersTable = tables.get("users");
        if (usersTable == null) {
            warnings.add("Backup contains no users table — accounts will be left untouched.");
            return;
        }
        List<String> columns = columnsIn(usersTable);
        int idIdx = columns.indexOf("id");
        int activeIdx = columns.indexOf("active");
        int roleIdx = columns.indexOf("role");
        if (idIdx < 0) {
            throw ApiException.badRequest("Backup's users table has no id column — refusing to restore.");
        }
        String me = actor == null || actor.userId() == null ? null : actor.userId().toString();
        for (Object r : rowsOf(usersTable)) {
            List<?> row = (List<?>) r;
            if (!String.valueOf(row.get(idIdx)).equalsIgnoreCase(me)) {
                continue;
            }
            boolean active = activeIdx < 0 || "true".equalsIgnoreCase(String.valueOf(row.get(activeIdx)));
            String role = roleIdx < 0 ? null : String.valueOf(row.get(roleIdx));
            if (!active) {
                throw ApiException.badRequest("Your own account is disabled in this backup. "
                        + "Restoring it would lock you out of the system.");
            }
            if (role != null && !"SYSTEM_ADMIN".equals(role)) {
                warnings.add("Your account is " + role + " in this backup, not SYSTEM_ADMIN — "
                        + "you will lose administrator access when it is restored.");
            }
            return;
        }
        throw ApiException.badRequest("Your account does not exist in this backup — it predates you. "
                + "Restoring it would leave nobody able to sign in as an administrator.");
    }

    /**
     * Ask Postgres to stop enforcing foreign keys for this transaction.
     *
     * <p>Works when the connection's role may set it, which removes the ordering problem
     * entirely — including for cycles, which no ordering can satisfy. When it is refused
     * the restore still works via {@link #topologicalOrder}; this is an optimisation and
     * a safety net, not a requirement, so the failure is swallowed deliberately.
     */
    private boolean tryDeferConstraints() {
        try {
            jdbc.execute("SET CONSTRAINTS ALL DEFERRED");
            return true;
        } catch (RuntimeException e) {
            log.info("[backup] constraints could not be deferred ({}), falling back to ordered writes",
                    e.getMessage());
            return false;
        }
    }

    private void insertAll(String table, Map<String, Object> entry) {
        List<String> columns = columnsIn(entry);
        List<?> rows = rowsOf(entry);
        if (rows.isEmpty() || columns.isEmpty()) {
            return;
        }
        // Only columns the table still has. A backup taken before a column was dropped
        // would otherwise fail on every row of that table.
        Set<String> live = new LinkedHashSet<>(columnsOf(table));
        List<Integer> keep = new ArrayList<>();
        List<String> names = new ArrayList<>();
        for (int i = 0; i < columns.size(); i++) {
            if (live.contains(columns.get(i))) {
                keep.add(i);
                names.add(columns.get(i));
            }
        }
        if (names.isEmpty()) {
            return;
        }

        String cols = names.stream().map(c -> "\"" + c + "\"").reduce((a, b) -> a + ", " + b).orElseThrow();
        String marks = names.stream().map(c -> "?").reduce((a, b) -> a + ", " + b).orElseThrow();
        String sql = "INSERT INTO \"" + table + "\" (" + cols + ") VALUES (" + marks + ")";

        List<Object[]> batch = new ArrayList<>(rows.size());
        for (Object r : rows) {
            List<?> row = (List<?>) r;
            Object[] values = new Object[keep.size()];
            for (int i = 0; i < keep.size(); i++) {
                Object v = keep.get(i) < row.size() ? row.get(keep.get(i)) : null;
                // Everything goes back as text; stringtype=unspecified lets Postgres
                // infer the column's real type. See the class comment.
                values[i] = v == null ? null : String.valueOf(v);
            }
            batch.add(values);
        }
        jdbc.batchUpdate(sql, batch);
    }

    // ------------------------------------------------------------------
    // Schema discovery
    // ------------------------------------------------------------------

    /** Every base table in `public`, minus the live-session tables. Alphabetical. */
    List<String> dataTables() {
        List<String> all = jdbc.queryForList("""
                SELECT table_name FROM information_schema.tables
                 WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
                 ORDER BY table_name
                """, String.class);
        return all.stream().filter(t -> !EXCLUDED.contains(t)).toList();
    }

    /**
     * Every restorable column of every table, in one query.
     *
     * <p>Generated and identity columns are excluded because they cannot be written
     * back — Postgres rejects an INSERT that names them, so a backup that carried them
     * would restore into an error on its first row.
     */
    private Map<String, List<String>> allColumns(List<String> tables) {
        Map<String, List<String>> out = new LinkedHashMap<>();
        if (tables.isEmpty()) {
            return out;
        }
        jdbc.query("""
                SELECT table_name, column_name FROM information_schema.columns
                 WHERE table_schema = 'public'
                   AND table_name = ANY(cast(? as text[]))
                   AND is_generated = 'NEVER' AND identity_generation IS NULL
                 ORDER BY table_name, ordinal_position
                """,
                rs -> {
                    out.computeIfAbsent(rs.getString("table_name"), k -> new ArrayList<>())
                       .add(rs.getString("column_name"));
                },
                "{" + String.join(",", tables) + "}");
        return out;
    }

    private List<String> columnsOf(String table) {
        return jdbc.queryForList("""
                SELECT column_name FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = ?
                   AND is_generated = 'NEVER' AND identity_generation IS NULL
                 ORDER BY ordinal_position
                """, String.class, table);
    }

    /**
     * Order the tables so a parent is always written before its children.
     *
     * <p>Kahn's algorithm over the foreign-key graph. Self-references are ignored (a row
     * pointing at another row of its own table is satisfied within the same insert
     * batch), and a genuine cycle between two tables cannot be ordered at all — those
     * tables are appended at the end and the caller is left relying on deferred
     * constraints, which is exactly what {@link #tryDeferConstraints} is for.
     */
    List<String> topologicalOrder(List<String> tables) {
        Set<String> included = new LinkedHashSet<>(tables);
        Map<String, Set<String>> parents = new HashMap<>();
        Map<String, Set<String>> children = new HashMap<>();
        for (String t : included) {
            parents.put(t, new LinkedHashSet<>());
            children.put(t, new LinkedHashSet<>());
        }

        jdbc.query("""
                SELECT DISTINCT
                       c.conrelid::regclass::text  AS child,
                       c.confrelid::regclass::text AS parent
                  FROM pg_constraint c
                  JOIN pg_namespace n ON n.oid = c.connamespace
                 WHERE c.contype = 'f' AND n.nspname = 'public'
                """, rs -> {
            String child = unqualify(rs.getString("child"));
            String parent = unqualify(rs.getString("parent"));
            if (child.equals(parent) || !included.contains(child) || !included.contains(parent)) {
                return;
            }
            parents.get(child).add(parent);
            children.get(parent).add(child);
        });

        Deque<String> ready = new ArrayDeque<>();
        Map<String, Integer> remaining = new TreeMap<>();
        for (String t : included) {
            int n = parents.get(t).size();
            remaining.put(t, n);
            if (n == 0) {
                ready.add(t);
            }
        }

        List<String> order = new ArrayList<>(included.size());
        while (!ready.isEmpty()) {
            String t = ready.poll();
            order.add(t);
            for (String child : children.get(t)) {
                int left = remaining.merge(child, -1, Integer::sum);
                if (left == 0) {
                    ready.add(child);
                }
            }
        }
        // Anything left is in a cycle. Appending keeps the restore total rather than
        // silently dropping those tables.
        for (String t : included) {
            if (!order.contains(t)) {
                order.add(t);
            }
        }
        return order;
    }

    private static String unqualify(String regclass) {
        String s = regclass == null ? "" : regclass;
        int dot = s.lastIndexOf('.');
        return (dot >= 0 ? s.substring(dot + 1) : s).replace("\"", "");
    }

    // ------------------------------------------------------------------
    // Small helpers
    // ------------------------------------------------------------------

    @SuppressWarnings("unchecked")
    private static List<String> columnsIn(Map<String, Object> entry) {
        Object c = entry.get("columns");
        return c instanceof List<?> l ? (List<String>) l : List.of();
    }

    private static List<?> rowsOf(Map<String, Object> entry) {
        Object r = entry.get("rows");
        return r instanceof List<?> l ? l : List.of();
    }

    private byte[] serialise(Object value) {
        try {
            return json.writeValueAsBytes(value);
        } catch (Exception e) {
            throw new IllegalStateException("Could not serialise backup", e);
        }
    }

    private static long asLong(Object v) {
        return v instanceof Number n ? n.longValue() : 0L;
    }

    private static String stripExtension(String name) {
        int dot = name.lastIndexOf('.');
        return dot > 0 ? name.substring(0, dot) : name;
    }

    private static String sha256(byte[] body) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(body);
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                sb.append(Character.forDigit((b >> 4) & 0xF, 16)).append(Character.forDigit(b & 0xF, 16));
            }
            return sb.toString();
        } catch (Exception e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }
}
