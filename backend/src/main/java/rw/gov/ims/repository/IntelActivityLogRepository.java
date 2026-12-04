package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import rw.gov.ims.domain.IntelActivityLog;

import java.time.OffsetDateTime;
import java.util.UUID;

/** Append-only investigative activity log (spec §12). */
public interface IntelActivityLogRepository extends JpaRepository<IntelActivityLog, Long> {

    /**
     * Native insert rather than {@code save()}.
     *
     * <p>Two columns make the entity path unreliable here. {@code query_kinds} is a
     * Postgres array, and {@code stringtype=unspecified} — which this datasource needs for
     * its enum columns — does not extend to arrays, so the driver's array binding is the
     * dependable route. {@code filters} is JSONB and arrives as a serialised string.
     * Passing the array as a Postgres array literal with an explicit
     * {@code cast(… as text[])} sidesteps both.
     */
    @Modifying
    @Query(value = """
            insert into intel_activity_log
              (activity, actor_id, actor_badge, actor_name, actor_role, actor_institution,
               query, query_kinds, subject_node_id, filters, result_count, restricted_count,
               depth, ip_address, device_info, gps_lat, gps_lng, session_id, event_timestamp)
            values
              (:activity, :actorId, :actorBadge, :actorName, :actorRole, :actorInstitution,
               cast(:query as text), cast(:queryKinds as text[]), cast(:subjectNodeId as text),
               cast(cast(:filters as text) as jsonb), :resultCount, :restrictedCount,
               :depth, cast(:ipAddress as text), cast(:deviceInfo as text), :gpsLat, :gpsLng,
               :sessionId, :eventTimestamp)
            """, nativeQuery = true)
    void insert(@Param("activity") String activity,
                @Param("actorId") UUID actorId,
                @Param("actorBadge") String actorBadge,
                @Param("actorName") String actorName,
                @Param("actorRole") String actorRole,
                @Param("actorInstitution") String actorInstitution,
                @Param("query") String query,
                @Param("queryKinds") String queryKinds,
                @Param("subjectNodeId") String subjectNodeId,
                @Param("filters") String filters,
                @Param("resultCount") Integer resultCount,
                @Param("restrictedCount") Integer restrictedCount,
                @Param("depth") Integer depth,
                @Param("ipAddress") String ipAddress,
                @Param("deviceInfo") String deviceInfo,
                @Param("gpsLat") Double gpsLat,
                @Param("gpsLng") Double gpsLng,
                @Param("sessionId") UUID sessionId,
                @Param("eventTimestamp") OffsetDateTime eventTimestamp);
}
