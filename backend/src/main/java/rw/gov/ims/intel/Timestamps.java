package rw.gov.ims.intel;

import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoField;

/**
 * The one place a timestamp becomes a string in the intelligence layer.
 *
 * <p>Everything the graph emits is an ISO-8601 UTC string, because timeline entries,
 * node windows and edge dates are compared with plain string ordering throughout — and
 * that only holds if every one of them was produced the same way.
 */
public final class Timestamps {

    private Timestamps() {
    }

    /** Matches {@code new Date(...).toISOString()} — millisecond precision, trailing Z. */
    private static final DateTimeFormatter ISO_MILLIS = new java.time.format.DateTimeFormatterBuilder()
            .appendInstant(3)
            .toFormatter();

    public static String iso(Instant instant) {
        return instant == null ? null : ISO_MILLIS.format(instant);
    }

    public static String iso(OffsetDateTime value) {
        return value == null ? null : iso(value.toInstant());
    }

    public static String iso(LocalDate value) {
        return value == null ? null : iso(value.atStartOfDay().toInstant(ZoneOffset.UTC));
    }

    public static String now() {
        return iso(Instant.now());
    }

    /**
     * ISO-ify a loose date string, returning null when it cannot be trusted.
     *
     * <p>Free-text date fields in report JSON produce nonsense as readily as dates, so a
     * parse landing outside 1900–2200 is rejected rather than plotted on a timeline.
     */
    public static String parseLoose(String raw) {
        if (raw == null) {
            return null;
        }
        String s = raw.trim();
        if (s.isEmpty()) {
            return null;
        }

        Instant instant = tryInstant(s);
        if (instant == null) {
            return null;
        }
        int year = instant.atOffset(ZoneOffset.UTC).get(ChronoField.YEAR);
        if (year < 1900 || year > 2200) {
            return null;
        }
        return iso(instant);
    }

    private static Instant tryInstant(String s) {
        try {
            return OffsetDateTime.parse(s).toInstant();
        } catch (DateTimeParseException ignored) {
            // fall through
        }
        try {
            return Instant.parse(s);
        } catch (DateTimeParseException ignored) {
            // fall through
        }
        try {
            return java.time.LocalDateTime.parse(s).toInstant(ZoneOffset.UTC);
        } catch (DateTimeParseException ignored) {
            // fall through
        }
        try {
            return LocalDate.parse(s.length() > 10 ? s.substring(0, 10) : s)
                    .atStartOfDay().toInstant(ZoneOffset.UTC);
        } catch (DateTimeParseException | StringIndexOutOfBoundsException ignored) {
            return null;
        }
    }

    /** Lexicographic min, treating null as "unset" rather than as the smallest value. */
    public static String min(String a, String b) {
        if (a == null) {
            return b;
        }
        if (b == null) {
            return a;
        }
        return a.compareTo(b) < 0 ? a : b;
    }

    /** Lexicographic max, treating null as "unset". */
    public static String max(String a, String b) {
        if (a == null) {
            return b;
        }
        if (b == null) {
            return a;
        }
        return a.compareTo(b) > 0 ? a : b;
    }

    /** First ten characters — the date part of an ISO timestamp. */
    public static String dateOnly(String iso) {
        if (iso == null) {
            return null;
        }
        return iso.length() >= 10 ? iso.substring(0, 10) : iso;
    }
}
