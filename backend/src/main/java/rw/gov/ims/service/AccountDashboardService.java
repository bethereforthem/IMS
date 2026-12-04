package rw.gov.ims.service;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.Rbac;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * The signed-in officer's own dashboard.
 *
 * <p>Answers two questions side by side, and keeps them visibly apart:
 *
 * <ul>
 *   <li><strong>Mine</strong> — what this account has personally put into the system:
 *       records they registered, cases they lead, reports they filed, amendments they
 *       raised. Keyed on the user's own id, so two officers of the same institution see
 *       genuinely different numbers.</li>
 *   <li><strong>System</strong> — the whole picture, clearance-scoped. Every person
 *       counter here excludes files the caller could not open, for the reason
 *       {@link DashboardService} documents at length: a total that counts rows you
 *       cannot reach tells you those rows exist.</li>
 * </ul>
 *
 * <p>All aggregation happens in SQL. Pulling rows back to count them in Java would
 * stream the registry over the wire on every dashboard load, and would make the
 * clearance filter a client-side concern — which is to say, not a filter.
 */
@Service
public class AccountDashboardService {

    private final JdbcTemplate jdbc;

    public AccountDashboardService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public record Slice(String name, long value) {
    }

    public record TrendPoint(String date,
                             @com.fasterxml.jackson.annotation.JsonProperty("mine") long mine,
                             @com.fasterxml.jackson.annotation.JsonProperty("institution") long institution) {
    }

    public record RecentAction(String at, String action,
                               @com.fasterxml.jackson.annotation.JsonProperty("target_type") String targetType,
                               String reference) {
    }

    public record AccountDashboard(
            Map<String, Object> account,
            Map<String, Long> mine,
            Map<String, Long> system,
            @com.fasterxml.jackson.annotation.JsonProperty("activity_trend") List<TrendPoint> activityTrend,
            @com.fasterxml.jackson.annotation.JsonProperty("case_status") List<Slice> caseStatus,
            @com.fasterxml.jackson.annotation.JsonProperty("suspect_status") List<Slice> suspectStatus,
            @com.fasterxml.jackson.annotation.JsonProperty("alert_severity") List<Slice> alertSeverity,
            @com.fasterxml.jackson.annotation.JsonProperty("institution_split") List<Slice> institutionSplit,
            @com.fasterxml.jackson.annotation.JsonProperty("recent_actions") List<RecentAction> recentActions) {
    }

    @Transactional(readOnly = true)
    public AccountDashboard load(AuthPayload user) {
        UUID uid = user.userId();
        String institution = user.institution();

        // A caller who can classify sees everything; everyone else sees only the
        // clearances their own level reaches. Passed as a Postgres text[] literal so a
        // single parameter serves every "visible to me" predicate below.
        String clearances = user.can("suspects:classify")
                ? null
                : "{" + String.join(",", Rbac.allowedClearances(user.clearance())) + "}";

        Map<String, Object> account = new java.util.LinkedHashMap<>();
        account.put("full_name", user.fullName());
        account.put("badge_number", user.badgeNumber());
        account.put("role", user.role());
        account.put("institution", institution);
        account.put("clearance_level", user.clearance());
        account.putAll(firstRow("""
                SELECT to_char(created_at, 'YYYY-MM-DD') AS member_since,
                       to_char(last_login_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_login_at
                  FROM users WHERE id = ?
                """, uid));

        Map<String, Long> mine = new java.util.LinkedHashMap<>();
        mine.put("suspects_registered", count(
                "SELECT count(*) FROM suspects WHERE created_by = ?", uid));
        mine.put("cases_led", count(
                "SELECT count(*) FROM cases WHERE lead_officer_id = ?", uid));
        mine.put("cases_open", count("""
                SELECT count(*) FROM cases
                 WHERE lead_officer_id = ? AND status::text IN ('OPEN','UNDER_INVESTIGATION')
                """, uid));
        mine.put("reports_filed", count(
                "SELECT count(*) FROM field_reports WHERE agent_id = ?", uid));
        mine.put("events_recorded", count(
                "SELECT count(*) FROM intelligence_events WHERE officer_id = ?", uid));
        mine.put("amendments_pending", count("""
                SELECT count(*) FROM suspect_edit_requests
                 WHERE requested_by = ? AND status = 'PENDING'
                """, uid));
        mine.put("actions_30d", count("""
                SELECT count(*) FROM audit_log
                 WHERE actor_id = ? AND event_timestamp >= now() - interval '30 days'
                """, uid));
        // The reviewer's inbox. Zero — and absent from the UI — for every role that does
        // not review, which is what makes this tile meaningful when it is not zero.
        mine.put("amendments_to_review", user.can("suspects:amend:approve")
                ? count("""
                        SELECT count(*) FROM suspect_edit_requests r
                          JOIN suspects s ON s.id = r.suspect_id
                         WHERE r.status = 'PENDING'
                           AND (cast(? as text) IS NULL OR s.owning_institution::text = cast(? as text))
                        """, user.can("suspects:classify") ? null : institution,
                        user.can("suspects:classify") ? null : institution)
                : 0L);

        Map<String, Long> system = new java.util.LinkedHashMap<>();
        system.put("suspects", count(visible("SELECT count(*) FROM suspects s"), clearances));
        system.put("wanted", count(
                visible("SELECT count(*) FROM suspects s") + " AND s.status::text = 'WANTED'", clearances));
        system.put("in_custody", count(
                visible("SELECT count(*) FROM suspects s") + " AND s.status::text = 'IN_CUSTODY'", clearances));
        system.put("cases", count("SELECT count(*) FROM cases"));
        system.put("cases_open", count(
                "SELECT count(*) FROM cases WHERE status::text IN ('OPEN','UNDER_INVESTIGATION')"));
        system.put("active_warrants", count("SELECT count(*) FROM warrants WHERE active = true"));
        system.put("alerts_unread", count("SELECT count(*) FROM alerts WHERE is_read = false"));
        system.put("alerts_critical", count(
                "SELECT count(*) FROM alerts WHERE severity::text = 'CRITICAL' AND is_read = false"));
        system.put("in_corrections", count(
                "SELECT count(*) FROM corrections_records WHERE custody_status::text IN ('PRE_TRIAL','SENTENCED')"));
        system.put("field_reports", count("SELECT count(*) FROM field_reports"));
        system.put("events_today", count(
                "SELECT count(*) FROM intelligence_events WHERE created_at >= date_trunc('day', now())"));

        return new AccountDashboard(
                account,
                mine,
                system,
                activityTrend(uid, institution),
                slices("""
                        SELECT status::text AS name, count(*) AS value FROM cases
                         GROUP BY status ORDER BY value DESC
                        """),
                slices(visible("SELECT s.status::text AS name, count(*) AS value FROM suspects s")
                        + " GROUP BY s.status ORDER BY value DESC", clearances),
                slices("""
                        SELECT severity::text AS name, count(*) AS value FROM alerts
                         GROUP BY severity ORDER BY value DESC
                        """),
                slices(visible("SELECT s.owning_institution::text AS name, count(*) AS value FROM suspects s")
                        + " GROUP BY s.owning_institution ORDER BY value DESC", clearances),
                // Oversight only — see recentActions. Hiding the panel in the browser
                // would leave the rows in this response for anyone who opened the
                // network tab, so the filter has to be here rather than there.
                user.can("admin:read") ? recentActions(uid) : List.of());
    }

    /**
     * Append the clearance predicate.
     *
     * <p>{@code cast(? as text[]) IS NULL} carries the "sees everything" case in the same
     * statement as the filtered one. The cast is not optional: the JDBC URL sets
     * {@code stringtype=unspecified}, which leaves Postgres unable to type a bare
     * parameter in a null test — the same trap every optional native-query parameter in
     * this codebase has to work around.
     */
    private static String visible(String head) {
        return head + " WHERE (cast(? as text[]) IS NULL"
                + " OR s.clearance_level::text = ANY(cast(? as text[])))";
    }

    /**
     * Fourteen days of activity: this officer's own actions against their institution's.
     *
     * <p>Built from a generated date series left-joined to the audit log, so days on
     * which nothing happened come back as zero rather than as gaps. A chart that simply
     * omits quiet days compresses time and makes a lull look like continuous activity.
     */
    private List<TrendPoint> activityTrend(UUID uid, String institution) {
        return jdbc.query("""
                SELECT to_char(d.day, 'Mon DD') AS label,
                       count(*) FILTER (WHERE a.actor_id = ?)            AS mine,
                       count(*) FILTER (WHERE a.actor_institution::text = ?)   AS institution
                  FROM generate_series(date_trunc('day', now()) - interval '13 days',
                                       date_trunc('day', now()), interval '1 day') AS d(day)
                  LEFT JOIN audit_log a
                         ON a.event_timestamp >= d.day
                        AND a.event_timestamp <  d.day + interval '1 day'
                 GROUP BY d.day
                 ORDER BY d.day
                """,
                (rs, i) -> new TrendPoint(rs.getString("label"), rs.getLong("mine"),
                        rs.getLong("institution")),
                uid, institution);
    }

    /**
     * The caller's own last twelve audited actions.
     *
     * <p><strong>Oversight data, not personal data.</strong> The audit log exists so that
     * someone other than the actor can review what the actor did; showing an officer
     * their own trail hands the one person with a motive to work around it a live view
     * of exactly what it captured. It is therefore gated on {@code admin:read}, which in
     * the matrix is {@code SYSTEM_ADMIN} and nothing else, and every other caller gets an
     * empty list rather than a filtered one — there is no partial version of this that
     * makes sense.
     *
     * <p>The full log, across all actors and with filters, is
     * {@code /admin/audit}; this is the same data narrowed to one actor.
     */
    private List<RecentAction> recentActions(UUID uid) {
        return jdbc.query("""
                SELECT to_char(event_timestamp AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at,
                       event_type, target_type, target_id
                  FROM audit_log
                 WHERE actor_id = ?
                 ORDER BY event_timestamp DESC
                 LIMIT 12
                """,
                (rs, i) -> new RecentAction(rs.getString("at"), rs.getString("event_type"),
                        rs.getString("target_type"), rs.getString("target_id")),
                uid);
    }

    // ------------------------------------------------------------------
    // Small helpers
    // ------------------------------------------------------------------

    private long count(String sql, Object... args) {
        Long v = jdbc.queryForObject(sql, Long.class, args);
        return v == null ? 0L : v;
    }

    /** Clearance-scoped count — the predicate names the parameter twice. */
    private long count(String sql, String clearances) {
        return count(sql, clearances, clearances);
    }

    private List<Slice> slices(String sql, Object... args) {
        List<Slice> out = new ArrayList<>();
        jdbc.query(sql, rs -> {
            String name = rs.getString("name");
            out.add(new Slice(name == null ? "Unspecified" : name, rs.getLong("value")));
        }, args);
        return out;
    }

    private List<Slice> slices(String sql, String clearances) {
        return slices(sql, clearances, clearances);
    }

    private Map<String, Object> firstRow(String sql, Object... args) {
        List<Map<String, Object>> rows = jdbc.queryForList(sql, args);
        return rows.isEmpty() ? Map.of() : rows.get(0);
    }
}
