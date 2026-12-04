package rw.gov.ims.intel;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.intel.model.SearchFilters;
import rw.gov.ims.security.AuthPayload;

import java.util.List;

/**
 * Records investigative activity (spec §12).
 *
 * <p>{@code audit_log} answers "who read record X". This answers the question an
 * oversight body actually asks about an intelligence system: who searched for whom, how
 * deep they expanded the result, how many records were withheld from them, and what they
 * exported. Those are investigative acts in their own right and none of them map onto a
 * single record read.
 *
 * <p>Logging is fire-and-forget: an investigation must never fail because the log table
 * is unavailable. The actual insert is delegated to {@link IntelActivityWriter} so its
 * {@code REQUIRES_NEW} boundary is real — see that class for why.
 */
@Service
public class IntelActivityLogger {

    public static final String SEARCH = "SEARCH";
    public static final String GRAPH = "GRAPH";
    public static final String ENTITY = "ENTITY";
    public static final String MAP = "MAP";
    public static final String EXPAND = "EXPAND";
    public static final String EXPORT = "EXPORT";
    public static final String REPORT = "REPORT";

    private final IntelActivityWriter writer;
    private final ObjectMapper objectMapper;

    public IntelActivityLogger(IntelActivityWriter writer, ObjectMapper objectMapper) {
        this.writer = writer;
        this.objectMapper = objectMapper;
    }

    /** Fluent entry point. Nothing is written until {@link Entry#save()}. */
    public Entry activity(String activity, AuthPayload actor) {
        return new Entry(activity, actor);
    }

    public final class Entry {
        private final String activity;
        private final AuthPayload actor;
        private String query;
        private List<String> queryKinds;
        private String subjectNodeId;
        private SearchFilters filters;
        private Integer resultCount;
        private Integer restrictedCount;
        private Integer depth;

        private Entry(String activity, AuthPayload actor) {
            this.activity = activity;
            this.actor = actor;
        }

        public Entry query(String value) {
            this.query = value;
            return this;
        }

        public Entry queryKinds(List<String> value) {
            this.queryKinds = value;
            return this;
        }

        public Entry subject(String value) {
            this.subjectNodeId = value;
            return this;
        }

        public Entry filters(SearchFilters value) {
            this.filters = value;
            return this;
        }

        public Entry results(int total, int restricted) {
            this.resultCount = total;
            this.restrictedCount = restricted;
            return this;
        }

        public Entry results(int total) {
            this.resultCount = total;
            return this;
        }

        public Entry depth(Integer value) {
            this.depth = value;
            return this;
        }

        public void save() {
            RequestContext ctx = RequestContext.current();
            writer.write(new IntelActivityWriter.Row(
                    activity,
                    actor == null ? null : actor.userId(),
                    actor == null ? null : actor.badgeNumber(),
                    actor == null ? null : actor.fullName(),
                    actor == null ? null : actor.role(),
                    actor == null ? null : actor.institution(),
                    query,
                    toPgArray(queryKinds),
                    subjectNodeId,
                    toJson(filters),
                    resultCount,
                    restrictedCount,
                    depth,
                    ctx.ipAddress(),
                    ctx.deviceInfo(),
                    ctx.gpsLat() == null ? null : ctx.gpsLat().doubleValue(),
                    ctx.gpsLng() == null ? null : ctx.gpsLng().doubleValue(),
                    actor == null ? null : actor.sessionId()));
        }
    }

    /**
     * A Postgres array literal, e.g. {@code {name,phone}}.
     *
     * <p>Query kinds are a closed vocabulary of lower-case identifiers with no commas,
     * braces or quotes in them, so the literal needs no escaping — but anything that ever
     * fails that assumption is dropped rather than concatenated blind.
     */
    private static String toPgArray(List<String> values) {
        if (values == null || values.isEmpty()) {
            return null;
        }
        List<String> safe = values.stream()
                .filter(v -> v != null && v.matches("[a-z_]+"))
                .toList();
        return safe.isEmpty() ? null : "{" + String.join(",", safe) + "}";
    }

    private String toJson(SearchFilters filters) {
        if (filters == null || filters.isEmpty()) {
            return null;
        }
        try {
            return objectMapper.writeValueAsString(filters);
        } catch (Exception e) {
            return null;
        }
    }
}
