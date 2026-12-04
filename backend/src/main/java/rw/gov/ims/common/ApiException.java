package rw.gov.ims.common;

import org.springframework.http.HttpStatus;

/**
 * A deliberate, client-facing failure carrying the status the caller should see.
 *
 * <p>The message is rendered straight into the response body, so it must stay
 * operator-readable and must never leak internals — the web client surfaces it
 * verbatim through {@code apiErrorMessage()}.
 */
public class ApiException extends RuntimeException {

    private final int status;

    public ApiException(String message, int status) {
        super(message);
        this.status = status;
    }

    public ApiException(String message, HttpStatus status) {
        this(message, status.value());
    }

    public int getStatus() {
        return status;
    }

    public static ApiException badRequest(String message) {
        return new ApiException(message, HttpStatus.BAD_REQUEST);
    }

    public static ApiException unauthorized(String message) {
        return new ApiException(message, HttpStatus.UNAUTHORIZED);
    }

    public static ApiException forbidden(String message) {
        return new ApiException(message, HttpStatus.FORBIDDEN);
    }

    public static ApiException notFound(String message) {
        return new ApiException(message, HttpStatus.NOT_FOUND);
    }

    public static ApiException conflict(String message) {
        return new ApiException(message, HttpStatus.CONFLICT);
    }

    /**
     * The caller is authorised but has asked too often.
     *
     * <p>Distinct from {@link #forbidden} on purpose: a clearance check refused for
     * volume is a temporary condition the officer can retry, and a client that saw 403
     * would reasonably conclude the officer had lost the permission.
     */
    public static ApiException tooManyRequests(String message) {
        return new ApiException(message, HttpStatus.TOO_MANY_REQUESTS);
    }

    public static ApiException unavailable(String message) {
        return new ApiException(message, HttpStatus.SERVICE_UNAVAILABLE);
    }
}
