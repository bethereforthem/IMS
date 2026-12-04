package rw.gov.ims.common;

import java.time.Instant;
import java.util.Map;

/**
 * The error body every failing endpoint returns.
 *
 * <p>Shape is fixed by the existing clients: {@code lib/api.ts} reads
 * {@code response.data.error} and the Flutter client reads the same key, so the
 * field name is a compatibility constraint, not a style choice. {@code fields} is
 * additive and only appears for validation failures.
 */
public record ErrorResponse(String error, String timestamp, Map<String, String> fields) {

    public static ErrorResponse of(String message) {
        return new ErrorResponse(message, Instant.now().toString(), null);
    }

    public static ErrorResponse of(String message, Map<String, String> fields) {
        return new ErrorResponse(message, Instant.now().toString(),
                fields == null || fields.isEmpty() ? null : fields);
    }
}
