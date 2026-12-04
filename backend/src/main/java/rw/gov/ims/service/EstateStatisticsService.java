package rw.gov.ims.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Estate-wide statistics for the administrator's dashboard.
 *
 * <h2>Every figure is a live count</h2>
 *
 * <p>Nothing here is seeded, estimated, cached or derived on the client. Each number is
 * a {@code count(*)} against the table it names, taken at request time. That is a
 * deliberate constraint on an administration screen: a security system whose dashboard
 * invents plausible numbers is worse than one with no dashboard, because the invented
 * ones get quoted.
 *
 * <h2>Five round trips, not eighty</h2>
 *
 * <p>The first version issued a query per count, each preceded by an existence check —
 * about eighty round trips to a pooler in another region, which measured at <strong>35
 * seconds</strong>. Every count is now folded into one statement of scalar subqueries,
 * every breakdown into one {@code UNION ALL}, and the schema is read once up front. The
 * database does the same work; the latency is paid once.
 *
 * <h2>Degrading instead of failing</h2>
 *
 * <p>Several registers arrived in migrations a given deployment may not have applied,
 * and column names drift (this file was first written against {@code cases.owning_institution},
 * which does not exist — the column is {@code lead_institution}). Anything absent
 * contributes zero and is reported as absent, rather than taking the dashboard down.
 *
 * <p>That guarantee is why nothing here runs in a transaction. Postgres aborts a
 * transaction on the first failed statement and refuses every statement after it, so
 * inside one, a single missing column turns a graceful zero into a 500 for the whole
 * payload. The cost is that the counts are not one instant's snapshot; for a dashboard
 * of magnitudes that is the right trade.
 */
@Service
public class EstateStatisticsService {

    private static final Logger log = LoggerFactory.getLogger(EstateStatisticsService.class);

    /** How far back the usage series and its trend line look. */
    private static final int USAGE_DAYS = 30;

    /**
     * The operational registers, in the order an administrator reads them.
     *
     * <p>Label first, then table. Keeping the pairing here rather than in the frontend
     * means the dashboard cannot show a register the database does not have, and a new
     * register is one line rather than a change on both sides.
     */
    private static final String[][] REGISTERS = {
            {"Suspects",             "suspects"},
            {"Cases",                "cases"},
            {"Warrants",             "warrants"},
            {"Custody records",      "corrections_records"},
            {"Field reports",        "field_reports"},
            {"Intelligence events",  "intelligence_events"},
            {"Convocations",         "convocation_records"},
            {"Desertions",           "service_desertions"},
            {"Transit records",      "transit_records"},
            {"Border verifications", "border_verifications"},
            {"INTERPOL notices",     "interpol_notices"},
            {"Alerts",               "alerts"},
    };

    /**
     * The headline counters: key, table, and an optional filter.
     *
     * <p>Declared as data so they can all be issued as one statement. Note
     * {@code warrants.active} and {@code alerts.is_read} — neither register carries a
     * {@code status} column, and assuming a shared status vocabulary across registers is
     * what produced this file's first 500.
     */
    private static final String[][] COUNTERS = {
            {"users_total",         "users",               null},
            {"users_active",        "users",               "active = true"},
            {"users_disabled",      "users",               "active = false"},
            {"users_locked",        "users",               "locked = true"},
            {"cases_total",         "cases",               null},
            {"cases_open",          "cases",               "status::text IN ('OPEN','UNDER_INVESTIGATION')"},
            {"cases_closed",        "cases",               "status::text = 'CLOSED'"},
            {"suspects_total",      "suspects",            null},
            {"suspects_wanted",     "suspects",            "status::text = 'WANTED'"},
            {"suspects_in_custody", "suspects",            "status::text = 'IN_CUSTODY'"},
            {"warrants_active",     "warrants",            "active = true"},
            {"alerts_unread",       "alerts",              "is_read = false"},
            {"alerts_critical",     "alerts",              "severity::text = 'CRITICAL'"},
            {"audit_events_total",  "audit_log",           null},
            {"audit_events_24h",    "audit_log",           "event_timestamp >= now() - interval '24 hours'"},
            {"audit_events_7d",     "audit_log",           "event_timestamp >= now() - interval '7 days'"},
    };

    /** The breakdowns: key, table, column, optional filter. */
    private static final String[][] BREAKDOWNS = {
            {"users_by_institution",    "users",    "institution",     "active = true"},
            {"users_by_role",           "users",    "role",            "active = true"},
            {"users_by_clearance",      "users",    "clearance_level", "active = true"},
            {"cases_by_status",         "cases",    "status",          null},
            {"cases_by_category",       "cases",    "category",        null},
            {"cases_by_institution",    "cases",    "lead_institution", null},
            {"suspects_by_status",      "suspects", "status",          null},
            {"suspects_by_institution", "suspects", "owning_institution", null},
            {"alerts_by_severity",      "alerts",   "severity",        null},
    };

    private final JdbcTemplate jdbc;

    public EstateStatisticsService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Map<String, Object> statistics() {
        Schema schema = readSchema();

        Map<String, Long> counts = scalarCounts(schema);
        Map<String, List<Map<String, Object>>> breakdowns = breakdowns(schema);

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("summary", summary(counts, schema));
        out.put("registers", registers(counts, schema));
        for (Map.Entry<String, List<Map<String, Object>>> e : breakdowns.entrySet()) {
            out.put(e.getKey(), e.getValue());
        }
        out.put("records_by_institution", recordsByInstitution(schema));

        Map<String, Object> usage = usage();
        out.put("usage_daily", usage.get("series"));
        out.put("usage_trend", usage.get("trend"));
        return out;
    }

    // ------------------------------------------------------------------
    // Schema, read once
    // ------------------------------------------------------------------

    /** Which tables exist and what columns each has. One query for the whole run. */
    private record Schema(Map<String, Set<String>> columns) {
        boolean has(String table) {
            return columns.containsKey(table);
        }

        /**
         * Whether every bare identifier in a WHERE fragment is a real column.
         *
         * <p>The fragments are written in this file, never supplied by a caller, so this
         * guards against schema drift rather than injection. Keywords, literals and type
         * names are skipped; what is left should be column names.
         */
        boolean canFilter(String table, String where) {
            if (where == null) {
                return true;
            }
            Set<String> cols = columns.get(table);
            if (cols == null) {
                return false;
            }
            for (String word : where.split("[^A-Za-z_]+")) {
                String w = word.toLowerCase();
                if (!w.isEmpty() && !SQL_WORDS.contains(w) && !cols.contains(w)) {
                    return false;
                }
            }
            return true;
        }
    }

    private static final Set<String> SQL_WORDS = Set.of(
            "is", "not", "null", "true", "false", "and", "or", "in", "text", "interval",
            "now", "hours", "days", "open", "under_investigation", "closed", "wanted",
            "in_custody", "critical", "active");

    private Schema readSchema() {
        Map<String, Set<String>> map = new HashMap<>();
        jdbc.query("""
                SELECT table_name, column_name FROM information_schema.columns
                 WHERE table_schema = 'public'
                """, rs -> {
            map.computeIfAbsent(rs.getString("table_name"), k -> new LinkedHashSet<>())
               .add(rs.getString("column_name"));
        });
        return new Schema(map);
    }

    // ------------------------------------------------------------------
    // Counts, in one statement
    // ------------------------------------------------------------------

    private Map<String, Long> scalarCounts(Schema schema) {
        Map<String, Long> out = new LinkedHashMap<>();
        List<String> selects = new ArrayList<>();
        List<String> keys = new ArrayList<>();

        for (String[] c : COUNTERS) {
            String key = c[0], table = c[1], where = c[2];
            if (!schema.has(table) || !schema.canFilter(table, where)) {
                log.warn("[statistics] {} unavailable ({}{}) — reporting 0",
                        key, table, where == null ? "" : " where " + where);
                out.put(key, 0L);
                continue;
            }
            keys.add(key);
            selects.add("(SELECT count(*) FROM \"" + table + "\""
                    + (where == null ? "" : " WHERE " + where) + ") AS \"" + key + "\"");
        }
        // Each register's own size, counted in the same statement.
        for (String[] r : REGISTERS) {
            String key = "register_" + r[1];
            if (!schema.has(r[1])) {
                out.put(key, 0L);
                continue;
            }
            keys.add(key);
            selects.add("(SELECT count(*) FROM \"" + r[1] + "\") AS \"" + key + "\"");
        }
        if (schema.has("users")) {
            keys.add("institutions");
            selects.add("(SELECT count(DISTINCT institution) FROM users WHERE active = true) AS institutions");
        } else {
            out.put("institutions", 0L);
        }

        if (selects.isEmpty()) {
            return out;
        }
        try {
            jdbc.query("SELECT " + String.join(", ", selects), rs -> {
                for (String key : keys) {
                    out.put(key, rs.getLong(key));
                }
            });
        } catch (RuntimeException e) {
            // One malformed fragment must not blank the whole dashboard.
            log.error("[statistics] bulk count failed, falling back to zeros: {}", e.toString());
            for (String key : keys) {
                out.putIfAbsent(key, 0L);
            }
        }
        return out;
    }

    private Map<String, Object> summary(Map<String, Long> c, Schema schema) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (String[] counter : COUNTERS) {
            m.put(counter[0], c.getOrDefault(counter[0], 0L));
        }
        // An institution is only real here if somebody is posted to it — a lookup row
        // with no accounts behind it is not an operating service.
        m.put("institutions", c.getOrDefault("institutions", 0L));

        long records = 0;
        for (String[] r : REGISTERS) {
            records += c.getOrDefault("register_" + r[1], 0L);
        }
        m.put("records_total", records);
        m.put("registers_present", java.util.Arrays.stream(REGISTERS)
                .filter(r -> schema.has(r[1])).count());
        return m;
    }

    private List<Map<String, Object>> registers(Map<String, Long> c, Schema schema) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (String[] r : REGISTERS) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("name", r[0]);
            m.put("table", r[1]);
            m.put("count", c.getOrDefault("register_" + r[1], 0L));
            m.put("present", schema.has(r[1]));
            out.add(m);
        }
        return out;
    }

    // ------------------------------------------------------------------
    // Breakdowns, in one statement
    // ------------------------------------------------------------------

    /**
     * Every grouped count as a single {@code UNION ALL}.
     *
     * <p>Returned per key as a list of {name, value} ordered largest first — a list, not
     * a map, because JSON object key order is not guaranteed, so a map would force the
     * frontend to re-sort what SQL already ordered and the two would eventually disagree.
     */
    private Map<String, List<Map<String, Object>>> breakdowns(Schema schema) {
        Map<String, List<Map<String, Object>>> out = new LinkedHashMap<>();
        List<String> parts = new ArrayList<>();

        for (String[] b : BREAKDOWNS) {
            String key = b[0], table = b[1], column = b[2], where = b[3];
            out.put(key, new ArrayList<>());
            Set<String> cols = schema.columns().get(table);
            if (cols == null || !cols.contains(column) || !schema.canFilter(table, where)) {
                log.warn("[statistics] breakdown {} unavailable ({}.{}) — reporting empty",
                        key, table, column);
                continue;
            }
            parts.add("SELECT '" + key + "' AS bucket, \"" + column + "\"::text AS name, count(*) AS value"
                    + " FROM \"" + table + "\"" + (where == null ? "" : " WHERE " + where)
                    + " GROUP BY \"" + column + "\"");
        }
        if (parts.isEmpty()) {
            return out;
        }
        try {
            jdbc.query(String.join(" UNION ALL ", parts) + " ORDER BY bucket, value DESC", rs -> {
                Map<String, Object> row = new LinkedHashMap<>();
                String name = rs.getString("name");
                row.put("name", name == null ? "UNKNOWN" : name);
                row.put("value", rs.getLong("value"));
                out.get(rs.getString("bucket")).add(row);
            });
        } catch (RuntimeException e) {
            log.error("[statistics] breakdowns failed: {}", e.toString());
        }
        return out;
    }

    /**
     * Total operational records held by each institution.
     *
     * <p>Only the registers that genuinely carry an owning institution are summed —
     * suspects, cases, and warrants through the suspect they name. Attributing tables
     * with no institution column by guessing one would produce a chart that looks
     * complete and credits records to the wrong service.
     */
    private List<Map<String, Object>> recordsByInstitution(Schema schema) {
        if (!schema.has("suspects") || !schema.has("cases")) {
            return List.of();
        }
        List<String> parts = new ArrayList<>();
        parts.add("SELECT owning_institution::text AS inst, count(*) AS suspects, 0 AS cases, 0 AS warrants"
                + " FROM suspects GROUP BY owning_institution");
        parts.add("SELECT lead_institution::text, 0, count(*), 0 FROM cases GROUP BY lead_institution");
        if (schema.has("warrants")) {
            parts.add("SELECT s.owning_institution::text, 0, 0, count(*)"
                    + " FROM warrants w JOIN suspects s ON s.id = w.suspect_id"
                    + " GROUP BY s.owning_institution");
        }
        String sql = "SELECT inst AS name, sum(suspects) AS suspects, sum(cases) AS cases,"
                + " sum(warrants) AS warrants FROM (" + String.join(" UNION ALL ", parts) + ") t"
                + " WHERE inst IS NOT NULL GROUP BY inst"
                + " ORDER BY (sum(suspects) + sum(cases) + sum(warrants)) DESC";
        try {
            return jdbc.query(sql, (rs, i) -> {
                long suspects = rs.getLong("suspects");
                long cases = rs.getLong("cases");
                long warrants = rs.getLong("warrants");
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("name", rs.getString("name"));
                m.put("suspects", suspects);
                m.put("cases", cases);
                m.put("warrants", warrants);
                m.put("total", suspects + cases + warrants);
                return m;
            });
        } catch (RuntimeException e) {
            log.warn("[statistics] records_by_institution unavailable: {}", e.toString());
            return List.of();
        }
    }

    // ------------------------------------------------------------------
    // Usage over time, and its trend
    // ------------------------------------------------------------------

    /**
     * Daily audited activity for the last {@value #USAGE_DAYS} days, with a least-squares
     * line fitted through it.
     *
     * <p>The audit log is the right source for "is the system being used": it records an
     * entry for every action any operator takes, so it measures work done rather than
     * sessions opened — an operator can hold a session open all day and do nothing.
     *
     * <p>Built from a generated date series left-joined to the log, so a day on which
     * nothing happened comes back as a zero rather than a gap. Dropping quiet days would
     * compress the axis and make a lull look like steady activity — and it would bias the
     * fit, which is over day index.
     */
    private Map<String, Object> usage() {
        List<Map<String, Object>> series;
        try {
            series = jdbc.query("""
                    SELECT to_char(d.day, 'YYYY-MM-DD') AS day,
                           to_char(d.day, 'Mon DD')     AS label,
                           count(a.id)                  AS events,
                           count(DISTINCT a.actor_id)   AS actors
                      FROM generate_series(date_trunc('day', now()) - make_interval(days => ?),
                                           date_trunc('day', now()), interval '1 day') AS d(day)
                      LEFT JOIN audit_log a
                             ON a.event_timestamp >= d.day
                            AND a.event_timestamp <  d.day + interval '1 day'
                     GROUP BY d.day
                     ORDER BY d.day
                    """,
                    (rs, i) -> {
                        Map<String, Object> m = new LinkedHashMap<>();
                        m.put("day", rs.getString("day"));
                        m.put("label", rs.getString("label"));
                        m.put("events", rs.getLong("events"));
                        m.put("actors", rs.getLong("actors"));
                        return m;
                    },
                    USAGE_DAYS - 1);
        } catch (RuntimeException e) {
            log.warn("[statistics] usage series unavailable: {}", e.toString());
            series = List.of();
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("series", series);
        out.put("trend", fit(series));
        return out;
    }

    /**
     * Ordinary least squares of daily action count on day index, reported in full.
     *
     * <p>The model is {@code y = a + bx}, where <em>x</em> is the day index (0 = the
     * oldest day in the window, n−1 = today) and <em>y</em> is the number of audited
     * actions on that day. Regressing on the index rather than on a timestamp is what
     * makes the slope directly readable as "actions per day".
     *
     * <p>Everything a reader needs to judge the fit is returned, not just the line:
     *
     * <ul>
     *   <li><strong>r²</strong> — the share of the variance in daily activity the line
     *       explains. A trend line without it invites the reader to believe a slope
     *       drawn through noise.</li>
     *   <li><strong>r</strong> — Pearson correlation, signed, so the direction is
     *       readable without inspecting the slope.</li>
     *   <li><strong>Standard error of the slope</strong>, its <strong>t statistic</strong>
     *       and a two-tailed <strong>p value</strong> on n−2 degrees of freedom, so the
     *       question "is this slope distinguishable from zero?" has a real answer rather
     *       than an impression. The p value is computed from the regularised incomplete
     *       beta function, not approximated from a table.</li>
     *   <li><strong>Residual standard error</strong> — the typical distance between a
     *       day's actual count and the line, in the same unit as the data.</li>
     *   <li>A <strong>95% confidence interval</strong> on the slope.</li>
     * </ul>
     *
     * <p>Fewer than three days yields no line at all rather than a meaningless one
     * through two points.
     */
    private Map<String, Object> fit(List<Map<String, Object>> series) {
        Map<String, Object> trend = new LinkedHashMap<>();
        int n = series.size();
        if (n < 3) {
            trend.put("available", false);
            trend.put("reason", "Not enough days of activity to fit a trend.");
            return trend;
        }

        double sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
        for (int i = 0; i < n; i++) {
            double y = ((Number) series.get(i).get("events")).doubleValue();
            sumX += i;
            sumY += y;
            sumXY += i * y;
            sumXX += (double) i * i;
        }
        double denom = n * sumXX - sumX * sumX;
        if (denom == 0) {
            trend.put("available", false);
            trend.put("reason", "Trend could not be computed.");
            return trend;
        }
        double slope = (n * sumXY - sumX * sumY) / denom;
        double intercept = (sumY - slope * sumX) / n;

        double meanX = sumX / n;
        double meanY = sumY / n;
        double ssTot = 0, ssRes = 0, sxx = 0;
        double minY = Double.MAX_VALUE, maxY = -Double.MAX_VALUE;
        for (int i = 0; i < n; i++) {
            double y = ((Number) series.get(i).get("events")).doubleValue();
            double predicted = intercept + slope * i;
            ssTot += (y - meanY) * (y - meanY);
            ssRes += (y - predicted) * (y - predicted);
            sxx += (i - meanX) * (i - meanX);
            minY = Math.min(minY, y);
            maxY = Math.max(maxY, y);
        }
        // A perfectly flat series has zero variance: the fit is exact and meaningless,
        // so it is reported as 1.0 rather than dividing by zero.
        double r2 = ssTot == 0 ? 1.0 : 1 - (ssRes / ssTot);
        double r = Math.copySign(Math.sqrt(Math.max(0, Math.min(1, r2))), slope);

        int df = n - 2;
        double residualSe = df > 0 ? Math.sqrt(ssRes / df) : 0;
        double slopeSe = (df > 0 && sxx > 0) ? residualSe / Math.sqrt(sxx) : 0;
        double t = slopeSe > 0 ? slope / slopeSe : 0;
        double p = slopeSe > 0 ? twoTailedP(t, df) : 1.0;
        // t(0.975) on df, close enough across the range this window can produce.
        double tCrit = studentTCritical95(df);

        trend.put("available", true);
        trend.put("model", "y = a + b·x");
        trend.put("x_meaning", "Day index (0 = " + n + " days ago, " + (n - 1) + " = today)");
        trend.put("y_meaning", "Audited actions recorded that day");
        trend.put("intercept", round(intercept));
        trend.put("slope", round(slope));
        trend.put("r", round(r));
        trend.put("r2", round(r2));
        trend.put("slope_se", round(slopeSe));
        trend.put("t_statistic", round(t));
        trend.put("df", df);
        trend.put("p_value", p < 0.0001 ? 0.0001 : Math.round(p * 10000.0) / 10000.0);
        trend.put("p_below_threshold", p < 0.0001);
        trend.put("significant_at_05", p < 0.05);
        trend.put("residual_se", round(residualSe));
        trend.put("slope_ci_low", round(slope - tCrit * slopeSe));
        trend.put("slope_ci_high", round(slope + tCrit * slopeSe));
        trend.put("mean_per_day", round(meanY));
        trend.put("min_per_day", round(minY));
        trend.put("max_per_day", round(maxY));
        trend.put("total_events", Math.round(sumY));
        trend.put("days", n);
        trend.put("direction", slope > 0.5 ? "RISING" : slope < -0.5 ? "FALLING" : "STEADY");
        trend.put("start", round(intercept));
        trend.put("end", round(intercept + slope * (n - 1)));
        return trend;
    }

    // ------------------------------------------------------------------
    // Just enough of a statistics library
    // ------------------------------------------------------------------
    //
    // Spring Boot ships no distribution functions and the project has no stats
    // dependency. These are the two standard routines needed to turn a t statistic
    // into a p value: the continued-fraction expansion of the incomplete beta
    // function and the log-gamma it needs. Both are the textbook formulations.

    /** Two-tailed p for Student's t on {@code df} degrees of freedom. */
    private static double twoTailedP(double t, int df) {
        if (df <= 0) {
            return 1.0;
        }
        double x = df / (df + t * t);
        return regularisedIncompleteBeta(df / 2.0, 0.5, x);
    }

    /**
     * t critical value at 95% two-tailed.
     *
     * <p>Solved by bisection on the p-value function rather than read from a table, so it
     * stays correct for any window length rather than only the ones somebody tabulated.
     */
    private static double studentTCritical95(int df) {
        if (df <= 0) {
            return 0;
        }
        double lo = 0, hi = 100;
        for (int i = 0; i < 200; i++) {
            double mid = (lo + hi) / 2;
            if (twoTailedP(mid, df) > 0.05) {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        return (lo + hi) / 2;
    }

    private static double regularisedIncompleteBeta(double a, double b, double x) {
        if (x <= 0) {
            return 0;
        }
        if (x >= 1) {
            return 1;
        }
        double front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b)
                + a * Math.log(x) + b * Math.log(1 - x));
        // The continued fraction converges quickly for x < (a+1)/(a+b+2); outside that
        // range the symmetric form does, so swap and complement.
        if (x < (a + 1) / (a + b + 2)) {
            return front * betaContinuedFraction(a, b, x) / a;
        }
        return 1 - Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b)
                + b * Math.log(1 - x) + a * Math.log(x))
                * betaContinuedFraction(b, a, 1 - x) / b;
    }

    private static double betaContinuedFraction(double a, double b, double x) {
        final double tiny = 1e-30;
        double qab = a + b, qap = a + 1, qam = a - 1;
        double c = 1, d = 1 - qab * x / qap;
        if (Math.abs(d) < tiny) {
            d = tiny;
        }
        d = 1 / d;
        double h = d;
        for (int m = 1; m <= 200; m++) {
            int m2 = 2 * m;
            double aa = m * (b - m) * x / ((qam + m2) * (a + m2));
            d = 1 + aa * d;
            if (Math.abs(d) < tiny) {
                d = tiny;
            }
            c = 1 + aa / c;
            if (Math.abs(c) < tiny) {
                c = tiny;
            }
            d = 1 / d;
            h *= d * c;
            aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
            d = 1 + aa * d;
            if (Math.abs(d) < tiny) {
                d = tiny;
            }
            c = 1 + aa / c;
            if (Math.abs(c) < tiny) {
                c = tiny;
            }
            d = 1 / d;
            double del = d * c;
            h *= del;
            if (Math.abs(del - 1) < 3e-7) {
                break;
            }
        }
        return h;
    }

    /** Lanczos approximation. */
    private static double logGamma(double x) {
        double[] cof = {76.18009172947146, -86.50532032941677, 24.01409824083091,
                -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5};
        double y = x, tmp = x + 5.5;
        tmp -= (x + 0.5) * Math.log(tmp);
        double ser = 1.000000000190015;
        for (int j = 0; j < 6; j++) {
            ser += cof[j] / ++y;
        }
        return -tmp + Math.log(2.5066282746310005 * ser / x);
    }

    private static double round(double v) {
        return Math.round(v * 100.0) / 100.0;
    }
}
