package rw.gov.ims.intel;

import java.sql.SQLException;

/**
 * Detects "this migration has not been applied yet".
 *
 * <p>Three of this system's migrations are applied by hand in the Supabase SQL editor,
 * so a deployment can legitimately be running against a schema that lacks
 * {@code person_profiles}, {@code intel_reports} or {@code intel_activity_log}. The
 * intelligence layer degrades around each of them rather than failing — an investigator
 * who cannot search by telephone is inconvenienced; one who gets a 500 is blocked.
 *
 * <p>{@code 42P01} is {@code undefined_table} and {@code 42703} is
 * {@code undefined_column}; both mean the same thing here.
 */
public final class MissingTable {

    private MissingTable() {
    }

    private static final String UNDEFINED_TABLE = "42P01";
    private static final String UNDEFINED_COLUMN = "42703";

    public static boolean is(Throwable error) {
        for (Throwable t = error; t != null; t = t.getCause()) {
            if (t instanceof SQLException sql) {
                String state = sql.getSQLState();
                if (UNDEFINED_TABLE.equals(state) || UNDEFINED_COLUMN.equals(state)) {
                    return true;
                }
            }
            if (t.getCause() == t) {
                break;
            }
        }
        return false;
    }
}
