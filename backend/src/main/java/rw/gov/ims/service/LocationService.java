package rw.gov.ims.service;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.LocationRecord;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.repository.LocationRecordRepository;
import rw.gov.ims.repository.SuspectRepository;
import rw.gov.ims.security.AuthPayload;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Reading location trails.
 *
 * <p>The most invasive record the system holds, so both endpoints gate on a
 * {@code location:read:*} permission rather than on a general read, and the per-subject
 * trail additionally demands a written justification that is recorded against the
 * reader.
 */
@Service
public class LocationService {

    /** Border node identifier prefixes used by RDF. */
    private static final String BORDER_PREFIXES = "GTN-,RBV-,RSZ-,NYG-";

    private static final int MAX_LIMIT = 100;
    private static final int DEFAULT_LIMIT = 20;
    private static final int MIN_JUSTIFICATION_LENGTH = 5;

    private final LocationRecordRepository records;
    private final SuspectRepository suspects;
    private final AuditService audit;

    public LocationService(LocationRecordRepository records, SuspectRepository suspects,
                           AuditService audit) {
        this.records = records;
        this.suspects = suspects;
        this.audit = audit;
    }

    public record LocationList(List<Map<String, Object>> records, long total) {
    }

    /**
     * Recent sightings, scoped to what the caller's permission allows.
     *
     * <p>Full, own-institution, or border-nodes-only. A caller with none of the three
     * is refused outright.
     */
    @Transactional(readOnly = true)
    public LocationList recent(AuthPayload user, UUID suspectId, Integer limit) {
        String mode = scopeFor(user);
        int capped = Math.min(MAX_LIMIT, Math.max(1, limit == null ? DEFAULT_LIMIT : limit));

        List<LocationRecord> rows = records.recent(
                mode, user.userId(), user.institution(), BORDER_PREFIXES, suspectId, capped);

        return new LocationList(withSubjects(rows), rows.size());
    }

    /**
     * One subject's full trail.
     *
     * <p>Requires a written justification, recorded against the reader. Border-only
     * access is not sufficient here — following one person's movements is a different
     * act from watching a crossing point.
     */
    @Transactional(readOnly = true)
    public LocationList forSuspect(AuthPayload user, UUID suspectId, String justification,
                                   RequestContext ctx) {
        boolean canRead = user.can("location:read:all")
                || user.can("location:read:top_secret")
                || user.can("location:read:limited");
        if (!canRead) {
            throw ApiException.forbidden(
                    "Insufficient permissions — requires location:read:all or location:read:limited");
        }

        if (justification == null || justification.trim().length() < MIN_JUSTIFICATION_LENGTH) {
            throw ApiException.badRequest(
                    "A justification is required to access suspect location records");
        }

        List<LocationRecord> rows = records.findBySuspectIdOrderByDetectionTimestampDesc(suspectId);

        audit.event("LOCATION_RECORD_READ", "READ")
                .actor(user).target("suspect", suspectId)
                .justification(justification)
                .context(ctx).save();

        return new LocationList(withSubjects(rows), rows.size());
    }

    /** Which scope the caller's permissions grant, most permissive first. */
    private static String scopeFor(AuthPayload user) {
        if (user.can("location:read:all") || user.can("location:read:top_secret")) {
            return "ALL";
        }
        if (user.can("location:read:limited")) {
            return "LIMITED";
        }
        if (user.can("location:read:border")) {
            return "BORDER";
        }
        throw ApiException.forbidden(
                "Insufficient permissions — requires a location:read permission");
    }

    private List<Map<String, Object>> withSubjects(List<LocationRecord> rows) {
        List<UUID> ids = rows.stream().map(LocationRecord::getSuspectId).distinct().toList();
        Map<UUID, Suspect> subjects = ids.isEmpty()
                ? Map.of()
                : suspects.findAllById(ids).stream()
                        .collect(Collectors.toMap(Suspect::getId, Function.identity(), (a, b) -> a));

        return rows.stream().map(r -> {
            Suspect s = subjects.get(r.getSuspectId());
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", r.getId());
            m.put("intelligence_event_id", r.getIntelligenceEventId());
            m.put("suspect_id", r.getSuspectId());
            m.put("location_lat", r.getLocationLat());
            m.put("location_lng", r.getLocationLng());
            // The map components bind latitude/longitude, the columns are location_*.
            m.put("latitude", r.getLocationLat());
            m.put("longitude", r.getLocationLng());
            m.put("accuracy_m", r.getAccuracyM());
            m.put("source_tag", r.getSourceTag());
            m.put("detecting_officer_id", r.getDetectingOfficerId());
            m.put("detecting_node_id", r.getDetectingNodeId());
            m.put("classification", r.getClassification());
            m.put("detection_timestamp", r.getDetectionTimestamp());
            m.put("recorded_at", r.getDetectionTimestamp());
            m.put("retention_expires_at", r.getRetentionExpiresAt());
            m.put("created_at", r.getCreatedAt());
            m.put("suspect_name", s == null ? null : s.getFullName());
            m.put("ims_reference", s == null ? null : s.getImsReference());
            if (s != null) {
                Map<String, Object> nested = new LinkedHashMap<>();
                nested.put("full_name", s.getFullName());
                nested.put("ims_reference", s.getImsReference());
                nested.put("status", s.getStatus());
                nested.put("threat_level", s.getThreatLevel());
                m.put("suspects", nested);
            }
            return m;
        }).toList();
    }
}
