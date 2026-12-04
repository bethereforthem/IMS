package rw.gov.ims.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.AuditLog;
import rw.gov.ims.security.AuthPayload;

import java.time.OffsetDateTime;
import java.util.Map;
import java.util.UUID;

/**
 * Builds audit entries and hands them to {@link AuditWriter} to persist.
 *
 * <p>Auditing is fire-and-forget by design: a failure to record an action must never
 * fail the action itself, and must never surface to the operator.
 */
@Service
public class AuditService {

    private final AuditWriter writer;
    private final ObjectMapper objectMapper;

    public AuditService(AuditWriter writer, ObjectMapper objectMapper) {
        this.writer = writer;
        this.objectMapper = objectMapper;
    }

    /** Start an audit entry. Nothing is written until {@link Entry#save()}. */
    public Entry event(String eventType, String action) {
        return new Entry(eventType, action);
    }

    public class Entry {
        private final AuditLog row = new AuditLog();

        private Entry(String eventType, String action) {
            row.setEventType(eventType);
            row.setAction(action);
            row.setEventTimestamp(OffsetDateTime.now());
        }

        public Entry actor(AuthPayload actor) {
            if (actor != null) {
                row.setActorId(actor.userId());
                row.setActorBadge(actor.badgeNumber());
                row.setActorName(actor.fullName());
                row.setActorRole(actor.role());
                row.setActorInstitution(actor.institution());
                row.setSessionId(actor.sessionId());
            }
            return this;
        }

        public Entry target(String type, UUID id) {
            row.setTargetType(type);
            row.setTargetId(id);
            return this;
        }

        /**
         * For targets that are not UUIDs — a badge number on a failed sign-in, say.
         * {@code target_id} is a UUID column, so a non-UUID reference is carried in
         * {@code after_state} rather than silently dropped.
         */
        public Entry targetRef(String type, String reference) {
            row.setTargetType(type);
            if (reference != null) {
                try {
                    row.setTargetId(UUID.fromString(reference));
                } catch (IllegalArgumentException e) {
                    row.setAfterState(objectMapper.valueToTree(Map.of("reference", reference)));
                }
            }
            return this;
        }

        public Entry before(Object state) {
            row.setBeforeState(toJson(state));
            return this;
        }

        public Entry after(Object state) {
            row.setAfterState(toJson(state));
            return this;
        }

        public Entry justification(String justification) {
            row.setJustification(justification);
            return this;
        }

        public Entry classification(String classification) {
            row.setClassification(classification);
            return this;
        }

        public Entry context(RequestContext ctx) {
            if (ctx != null) {
                row.setIpAddress(ctx.ipAddress());
                row.setDeviceInfo(ctx.deviceInfo());
                row.setGpsLat(ctx.gpsLat());
                row.setGpsLng(ctx.gpsLng());
            }
            return this;
        }

        /** Attach the context of the request currently being served. */
        public Entry currentContext() {
            return context(RequestContext.current());
        }

        /** Persist in its own transaction. Never throws. */
        public void save() {
            writer.write(row);
        }

        /** Persist off the request thread, for high-volume read auditing. */
        public void saveAsync() {
            writer.writeAsync(row);
        }

        private JsonNode toJson(Object state) {
            if (state == null) {
                return null;
            }
            try {
                return objectMapper.valueToTree(state);
            } catch (RuntimeException e) {
                return null;
            }
        }
    }
}
