package rw.gov.ims.service;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.Pagination;
import rw.gov.ims.domain.AuditLog;
import rw.gov.ims.repository.AuditLogRepository;
import rw.gov.ims.security.AuthPayload;

import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;

/**
 * Reading the audit trail.
 *
 * <p>Separate from {@link AuditService}, which writes it. Keeping the reader apart from
 * the writer means the console's query surface cannot accidentally grow a code path
 * that mutates the trail.
 */
@Service
public class AuditQueryService {

    private static final int MAX_PAGE = 200;

    /** An export is a whole-corpus pull, so it is capped far higher than a page. */
    private static final int EXPORT_LIMIT = 5000;

    private static final List<String> CSV_COLUMNS = List.of(
            "id", "event_timestamp", "action", "event_type", "actor_name", "actor_badge",
            "actor_role", "actor_institution", "target_type", "target_id",
            "ip_address", "gps_lat", "gps_lng", "device_info", "justification");

    private final AuditLogRepository repository;

    public AuditQueryService(AuditLogRepository repository) {
        this.repository = repository;
    }

    /** One row as the console renders it. */
    public record Entry(Long id,
                        @com.fasterxml.jackson.annotation.JsonProperty("event_timestamp") OffsetDateTime eventTimestamp,
                        String action,
                        @com.fasterxml.jackson.annotation.JsonProperty("event_type") String eventType,
                        @com.fasterxml.jackson.annotation.JsonProperty("actor_id") UUID actorId,
                        @com.fasterxml.jackson.annotation.JsonProperty("actor_name") String actorName,
                        @com.fasterxml.jackson.annotation.JsonProperty("actor_badge") String actorBadge,
                        @com.fasterxml.jackson.annotation.JsonProperty("actor_role") String actorRole,
                        @com.fasterxml.jackson.annotation.JsonProperty("actor_institution") String actorInstitution,
                        @com.fasterxml.jackson.annotation.JsonProperty("target_type") String targetType,
                        @com.fasterxml.jackson.annotation.JsonProperty("target_id") UUID targetId,
                        @com.fasterxml.jackson.annotation.JsonProperty("ip_address") String ipAddress,
                        @com.fasterxml.jackson.annotation.JsonProperty("device_info") String deviceInfo,
                        @com.fasterxml.jackson.annotation.JsonProperty("gps_lat") java.math.BigDecimal gpsLat,
                        @com.fasterxml.jackson.annotation.JsonProperty("gps_lng") java.math.BigDecimal gpsLng,
                        String justification,
                        String classification) {

        static Entry from(AuditLog a) {
            return new Entry(a.getId(), a.getEventTimestamp(), a.getAction(), a.getEventType(),
                    a.getActorId(), a.getActorName(), a.getActorBadge(), a.getActorRole(),
                    a.getActorInstitution(), a.getTargetType(), a.getTargetId(),
                    a.getIpAddress(), a.getDeviceInfo(), a.getGpsLat(), a.getGpsLng(),
                    a.getJustification(), a.getClassification());
        }
    }

    public record AuditPage(List<Entry> entries,
                            long total,
                            @com.fasterxml.jackson.annotation.JsonProperty("action_counts")
                            Map<String, Long> actionCounts) {
    }

    /** The filters the console sends, resolved from query parameters. */
    public record Filters(UUID actorId,
                          String actorName,
                          String actorBadge,
                          String action,
                          String eventType,
                          String targetType,
                          UUID targetId,
                          String institution,
                          OffsetDateTime from,
                          OffsetDateTime to) {
    }

    @Transactional(readOnly = true)
    public AuditPage search(AuthPayload user, Filters filters, Pagination pagination) {
        Page<AuditLog> page = repository.consoleSearch(
                scopeFor(user), blankToNull(filters.institution()),
                filters.actorId(), blankToNull(filters.actorBadge()), blankToNull(filters.actorName()),
                blankToNull(filters.action()), blankToNull(filters.eventType()),
                blankToNull(filters.targetType()), filters.targetId(),
                filters.from(), filters.to(),
                pageOf(pagination, Math.min(MAX_PAGE, pagination.pageSize())));

        // Counts describe the page in hand, not the whole result set — the console
        // labels them as such, and totalling the corpus would be a second full scan.
        Map<String, Long> counts = new TreeMap<>();
        for (AuditLog row : page.getContent()) {
            counts.merge(row.getAction(), 1L, Long::sum);
        }

        return new AuditPage(
                page.getContent().stream().map(Entry::from).toList(),
                page.getTotalElements(),
                counts);
    }

    /** The same query, rendered as CSV. */
    @Transactional(readOnly = true)
    public String exportCsv(AuthPayload user, Filters filters) {
        Page<AuditLog> page = repository.consoleSearch(
                scopeFor(user), blankToNull(filters.institution()),
                filters.actorId(), blankToNull(filters.actorBadge()), blankToNull(filters.actorName()),
                blankToNull(filters.action()), blankToNull(filters.eventType()),
                blankToNull(filters.targetType()), filters.targetId(),
                filters.from(), filters.to(),
                PageRequest.of(0, EXPORT_LIMIT));

        StringBuilder out = new StringBuilder(String.join(",", CSV_COLUMNS));
        for (AuditLog row : page.getContent()) {
            out.append('\n');
            Map<String, Object> values = asMap(row);
            for (int i = 0; i < CSV_COLUMNS.size(); i++) {
                if (i > 0) {
                    out.append(',');
                }
                out.append(csvCell(values.get(CSV_COLUMNS.get(i))));
            }
        }
        return out.toString();
    }

    /**
     * The institution a caller cannot see past.
     *
     * <p>{@code audit:read} and {@code admin:read} are estate-wide. A role holding only
     * {@code audit:read:own_institution} is pinned to its own, and anything else has no
     * business here at all.
     */
    private static String scopeFor(AuthPayload user) {
        if (user.can("audit:read") || user.can("admin:read")) {
            return null;
        }
        if (user.can("audit:read:own_institution")) {
            return user.institution();
        }
        throw ApiException.forbidden("Insufficient permissions");
    }

    private static PageRequest pageOf(Pagination pagination, int size) {
        int effective = Math.max(1, size);
        return PageRequest.of(pagination.offset() / effective, effective);
    }

    private static Map<String, Object> asMap(AuditLog a) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", a.getId());
        m.put("event_timestamp", a.getEventTimestamp());
        m.put("action", a.getAction());
        m.put("event_type", a.getEventType());
        m.put("actor_name", a.getActorName());
        m.put("actor_badge", a.getActorBadge());
        m.put("actor_role", a.getActorRole());
        m.put("actor_institution", a.getActorInstitution());
        m.put("target_type", a.getTargetType());
        m.put("target_id", a.getTargetId());
        m.put("ip_address", a.getIpAddress());
        m.put("gps_lat", a.getGpsLat());
        m.put("gps_lng", a.getGpsLng());
        m.put("device_info", a.getDeviceInfo());
        m.put("justification", a.getJustification());
        return m;
    }

    /** RFC 4180: double the quotes, and quote anything carrying a comma or newline. */
    private static String csvCell(Object value) {
        if (value == null) {
            return "";
        }
        String s = String.valueOf(value).replace("\"", "\"\"");
        return (s.contains(",") || s.contains("\n") || s.contains("\r")) ? '"' + s + '"' : s;
    }

    private static String blankToNull(String value) {
        return (value == null || value.isBlank()) ? null : value;
    }
}
