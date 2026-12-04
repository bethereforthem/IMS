package rw.gov.ims.repository;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.AuditLog;

import java.time.OffsetDateTime;
import java.util.List;

@Repository
public interface AuditLogRepository extends JpaRepository<AuditLog, Long> {

    /**
     * Filtered audit search. Every filter is optional and skipped when null, which
     * keeps one query serving the whole audit console instead of a combinatorial set.
     */
    @Query("""
            select a from AuditLog a
            where (:eventType is null or a.eventType = :eventType)
              and (:actorInstitution is null or a.actorInstitution = :actorInstitution)
              and (:actorBadge is null or a.actorBadge = :actorBadge)
              and (:targetType is null or a.targetType = :targetType)
              and (:from is null or a.eventTimestamp >= :from)
              and (:to is null or a.eventTimestamp <= :to)
            order by a.eventTimestamp desc
            """)
    Page<AuditLog> search(@Param("eventType") String eventType,
                          @Param("actorInstitution") String actorInstitution,
                          @Param("actorBadge") String actorBadge,
                          @Param("targetType") String targetType,
                          @Param("from") OffsetDateTime from,
                          @Param("to") OffsetDateTime to,
                          Pageable pageable);

    /**
     * The audit console search — every filter the console exposes.
     *
     * <p>Distinct from {@link #search}, which is the narrower internal lookup.
     * {@code actorBadge} and {@code actorName} match partially here because the console
     * offers them as free-text boxes; the rest are exact.
     *
     * <p>{@code scopeInstitution} is the ceiling a commander cannot raise: it is applied
     * on top of the optional {@code institution} filter, so a role limited to its own
     * institution cannot widen the view by naming another.
     */
    // Native, and every parameter cast explicitly. As JPQL this fails outright: the
    // datasource sets `stringtype=unspecified`, so an untyped null parameter reaches
    // Postgres with no type at all and it resolves `lower('%' || ? || '%')` to
    // `lower(bytea)`, which does not exist — the whole statement errors the moment a
    // free-text filter is omitted, which is the common case.
    @Query(value = """
            select * from audit_log a
            where (cast(:scopeInstitution as text) is null
                   or a.actor_institution::text = cast(:scopeInstitution as text))
              and (cast(:institution as text) is null
                   or a.actor_institution::text = cast(:institution as text))
              and (cast(:actorId as uuid) is null or a.actor_id = cast(:actorId as uuid))
              and (cast(:actorBadge as text) is null
                   or a.actor_badge ilike '%' || cast(:actorBadge as text) || '%')
              and (cast(:actorName as text) is null
                   or a.actor_name ilike '%' || cast(:actorName as text) || '%')
              and (cast(:action as text) is null or a.action = cast(:action as text))
              and (cast(:eventType as text) is null or a.event_type = cast(:eventType as text))
              and (cast(:targetType as text) is null or a.target_type = cast(:targetType as text))
              and (cast(:targetId as uuid) is null or a.target_id = cast(:targetId as uuid))
              and (cast(:from as timestamptz) is null
                   or a.event_timestamp >= cast(:from as timestamptz))
              and (cast(:to as timestamptz) is null
                   or a.event_timestamp <= cast(:to as timestamptz))
            order by a.event_timestamp desc, a.id
            """,
            countQuery = """
            select count(*) from audit_log a
            where (cast(:scopeInstitution as text) is null
                   or a.actor_institution::text = cast(:scopeInstitution as text))
              and (cast(:institution as text) is null
                   or a.actor_institution::text = cast(:institution as text))
              and (cast(:actorId as uuid) is null or a.actor_id = cast(:actorId as uuid))
              and (cast(:actorBadge as text) is null
                   or a.actor_badge ilike '%' || cast(:actorBadge as text) || '%')
              and (cast(:actorName as text) is null
                   or a.actor_name ilike '%' || cast(:actorName as text) || '%')
              and (cast(:action as text) is null or a.action = cast(:action as text))
              and (cast(:eventType as text) is null or a.event_type = cast(:eventType as text))
              and (cast(:targetType as text) is null or a.target_type = cast(:targetType as text))
              and (cast(:targetId as uuid) is null or a.target_id = cast(:targetId as uuid))
              and (cast(:from as timestamptz) is null
                   or a.event_timestamp >= cast(:from as timestamptz))
              and (cast(:to as timestamptz) is null
                   or a.event_timestamp <= cast(:to as timestamptz))
            """,
            nativeQuery = true)
    Page<AuditLog> consoleSearch(@Param("scopeInstitution") String scopeInstitution,
                                 @Param("institution") String institution,
                                 @Param("actorId") java.util.UUID actorId,
                                 @Param("actorBadge") String actorBadge,
                                 @Param("actorName") String actorName,
                                 @Param("action") String action,
                                 @Param("eventType") String eventType,
                                 @Param("targetType") String targetType,
                                 @Param("targetId") java.util.UUID targetId,
                                 @Param("from") OffsetDateTime from,
                                 @Param("to") OffsetDateTime to,
                                 Pageable pageable);

    /**
     * Recent audit rows against one kind of target, newest first.
     *
     * <p>Used to attribute derived activity feeds to the officer who caused it — the
     * record itself has no actor column, so without this a custody event can say what
     * happened but not who did it.
     */
    @Query(value = """
            select * from audit_log a
            where a.target_type = :targetType
            order by a.event_timestamp desc, a.id
            limit :limit
            """, nativeQuery = true)
    List<AuditLog> findRecentByTargetType(@Param("targetType") String targetType,
                                          @Param("limit") int limit);

    List<AuditLog> findTop50ByOrderByEventTimestampDesc();

    long countByEventTimestampAfter(OffsetDateTime since);
}
