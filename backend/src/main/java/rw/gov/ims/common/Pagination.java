package rw.gov.ims.common;

import jakarta.servlet.http.HttpServletRequest;

/**
 * Page / page size / offset resolution, ported from {@code getPagination()}.
 *
 * <p>{@code limit} and {@code offset} are accepted as aliases. The whole client
 * library sends {@code limit}, which the original helper ignored for a while — so
 * every caller silently received the 20-row default, truncating the Wanted Suspects
 * list to 20 of 99 and making every client-side stat card count a fraction of the
 * table. Preserving the alias is a behavioural requirement, not a convenience.
 */
public record Pagination(int page, int pageSize, int offset) {

    public static final int MAX_PAGE_SIZE = 200;
    public static final int DEFAULT_PAGE_SIZE = 20;

    /**
     * Parse a positive integer query param, falling back when absent or malformed.
     *
     * <p>{@code Number('')} is 0 and {@code parseInt('12abc')} is 12 — neither is a
     * valid page size, so a clean integer is required rather than salvaging whatever
     * prefix parses.
     */
    private static int intParam(HttpServletRequest req, String name, int fallback) {
        String raw = req.getParameter(name);
        if (raw == null || raw.isBlank()) {
            return fallback;
        }
        try {
            return Integer.parseInt(raw.trim());
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    private static boolean has(HttpServletRequest req, String name) {
        String raw = req.getParameter(name);
        return raw != null && !raw.isBlank();
    }

    public static Pagination from(HttpServletRequest req) {
        int page = Math.max(1, intParam(req, "page", 1));

        int requested = has(req, "page_size")
                ? intParam(req, "page_size", DEFAULT_PAGE_SIZE)
                : intParam(req, "limit", DEFAULT_PAGE_SIZE);
        int pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, requested));

        // An explicit `offset` wins over the page-derived one so cursor-style callers
        // and page-style callers can share these routes.
        int offset = has(req, "offset")
                ? Math.max(0, intParam(req, "offset", 0))
                : (page - 1) * pageSize;

        return new Pagination(page, pageSize, offset);
    }

    /** Convenience for repositories that take Spring Data pageables. */
    public org.springframework.data.domain.Pageable toPageable() {
        return org.springframework.data.domain.PageRequest.of(offset / pageSize, pageSize);
    }
}
