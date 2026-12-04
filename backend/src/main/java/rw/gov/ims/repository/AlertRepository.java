package rw.gov.ims.repository;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.Alert;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

@Repository
public interface AlertRepository extends JpaRepository<Alert, UUID> {

    /**
     * Alerts visible to an institution: those explicitly targeted at it plus those
     * with no targeting at all, which are estate-wide by convention.
     *
     * <p><b>Clearance.</b> An alert carries {@code suspect_name}, and its title and
     * message routinely name the person too — so an alert about a classified registry
     * record discloses that record. Alerts linked to a subject are filtered by that
     * subject's classification; alerts with no {@code suspect_id} (intrusion detection,
     * system notices, estate-wide broadcasts) are about nobody and stay visible, which
     * is what the {@code a.suspect_id is null} branch preserves.
     *
     * <p>The count query carries the same predicate. Filtering the rows alone would
     * leave an under-cleared caller an unread badge counting alerts they cannot open.
     */
    // Optional parameters are cast explicitly — see the note in SuspectRepository:
    // `stringtype=unspecified` leaves Postgres unable to type a bare `$n is null`.
    @Query(value = """
            select * from alerts a
            where (a.target_institutions is null
                   or cardinality(a.target_institutions) = 0
                   or cast(:institution as text) = any(a.target_institutions::text[]))
              and (cast(:severity as text) is null or a.severity::text = cast(:severity as text))
              and (cast(:isRead as boolean) is null or a.is_read = cast(:isRead as boolean))
              and (a.expires_at is null or a.expires_at > now())
              and (cast(:clearances as text) is null
                   or a.suspect_id is null
                   or exists (select 1 from suspects s
                               where s.id = a.suspect_id
                                 and s.clearance_level::text
                                     = any(string_to_array(cast(:clearances as text), ','))))
            order by a.created_at desc, a.id
            """,
            countQuery = """
            select count(*) from alerts a
            where (a.target_institutions is null
                   or cardinality(a.target_institutions) = 0
                   or cast(:institution as text) = any(a.target_institutions::text[]))
              and (cast(:severity as text) is null or a.severity::text = cast(:severity as text))
              and (cast(:isRead as boolean) is null or a.is_read = cast(:isRead as boolean))
              and (a.expires_at is null or a.expires_at > now())
              and (cast(:clearances as text) is null
                   or a.suspect_id is null
                   or exists (select 1 from suspects s
                               where s.id = a.suspect_id
                                 and s.clearance_level::text
                                     = any(string_to_array(cast(:clearances as text), ','))))
            """,
            nativeQuery = true)
    Page<Alert> findVisibleTo(@Param("institution") String institution,
                              @Param("severity") String severity,
                              @Param("isRead") Boolean isRead,
                              @Param("clearances") String clearances,
                              Pageable pageable);

    /**
     * The alerts console listing.
     *
     * <p>Deliberately not {@link #findVisibleTo}, which is the notification feed and
     * differs in two ways that matter here: it hides expired alerts, and it scopes
     * every caller to their institution. The console shows expired alerts (they remain
     * part of the record) and exempts NISS from scoping entirely — pass a null
     * {@code institution} for that.
     *
     * <p>Targeting is three-valued: an alert aimed at nobody is estate-wide, which is
     * how a wanted-person sighting reaches every commander.
     */
    @Query(value = """
            select * from alerts a
            where (cast(:institution as text) is null
                   or a.target_institutions is null
                   or cardinality(a.target_institutions) = 0
                   or cast(:institution as text) = any(a.target_institutions::text[]))
              and (cast(:severity as text) is null or a.severity::text = cast(:severity as text))
              and (cast(:isRead as boolean) is null or a.is_read = cast(:isRead as boolean))
              and (cast(:requiresAction as boolean) is null
                   or a.requires_action = cast(:requiresAction as boolean))
              and (cast(:clearances as text) is null
                   or a.suspect_id is null
                   or exists (select 1 from suspects s
                               where s.id = a.suspect_id
                                 and s.clearance_level::text
                                     = any(string_to_array(cast(:clearances as text), ','))))
            order by a.created_at desc, a.id
            """,
            countQuery = """
            select count(*) from alerts a
            where (cast(:institution as text) is null
                   or a.target_institutions is null
                   or cardinality(a.target_institutions) = 0
                   or cast(:institution as text) = any(a.target_institutions::text[]))
              and (cast(:severity as text) is null or a.severity::text = cast(:severity as text))
              and (cast(:isRead as boolean) is null or a.is_read = cast(:isRead as boolean))
              and (cast(:requiresAction as boolean) is null
                   or a.requires_action = cast(:requiresAction as boolean))
              and (cast(:clearances as text) is null
                   or a.suspect_id is null
                   or exists (select 1 from suspects s
                               where s.id = a.suspect_id
                                 and s.clearance_level::text
                                     = any(string_to_array(cast(:clearances as text), ','))))
            """,
            nativeQuery = true)
    Page<Alert> search(@Param("institution") String institution,
                       @Param("severity") String severity,
                       @Param("isRead") Boolean isRead,
                       @Param("requiresAction") Boolean requiresAction,
                       @Param("clearances") String clearances,
                       Pageable pageable);

    /**
     * Insert an alert that targets specific institutions.
     *
     * <p>Native rather than a JPA save because of {@code target_institutions}, which is
     * {@code institution_type[]}. The datasource's {@code stringtype=unspecified}
     * rescues <em>scalar</em> enum columns, but it does not extend to arrays: Hibernate
     * binds a {@code String[]} through {@code createArrayOf("varchar", …)} and Postgres
     * rejects the whole statement with "column target_institutions is of type
     * institution_type[] but expression is of type character varying[]". Passing the
     * Postgres array literal as an untyped parameter and casting it here is what makes
     * the write land.
     *
     * <p>{@code targets} is the literal form, e.g. <code>{RNP}</code> or
     * <code>{RNP,RDF}</code>.
     */
    @Modifying
    @Query(value = """
            insert into alerts (id, intelligence_event_id, suspect_id, severity, source_tag,
                                title, message, target_institutions, is_read,
                                requires_action, suspect_name, created_at)
            values (:id, :eventId, :suspectId, :severity, :sourceTag,
                    :title, :message, cast(:targets as institution_type[]), :isRead,
                    :requiresAction, :suspectName, :createdAt)
            """, nativeQuery = true)
    int insertTargeted(@Param("id") UUID id,
                       @Param("eventId") UUID eventId,
                       @Param("suspectId") UUID suspectId,
                       @Param("severity") String severity,
                       @Param("sourceTag") String sourceTag,
                       @Param("title") String title,
                       @Param("message") String message,
                       @Param("targets") String targets,
                       @Param("isRead") boolean isRead,
                       @Param("requiresAction") boolean requiresAction,
                       @Param("suspectName") String suspectName,
                       @Param("createdAt") OffsetDateTime createdAt);

    /** Acknowledgement is recorded on read_by/read_at — this table has no updated_at. */
    @Modifying
    @Query("update Alert a set a.read = true, a.readBy = :userId, a.readAt = :at where a.id = :id")
    int markRead(@Param("id") UUID id, @Param("userId") UUID userId, @Param("at") OffsetDateTime at);

    /**
     * Acknowledge and stand down: read, and no longer requiring action.
     *
     * <p>A targeted update rather than {@code save(entity)}, and that is load-bearing.
     * Saving the entity rewrites <em>every</em> column including
     * {@code target_institutions}, which Hibernate binds as {@code varchar[]} — Postgres
     * rejects the whole statement with "column target_institutions is of type
     * institution_type[]". Any alert that actually has targets could therefore never be
     * acknowledged through the entity. Touching only the four columns that change
     * sidesteps the array entirely.
     */
    @Modifying
    @Query("""
            update Alert a
            set a.read = true, a.requiresAction = false, a.readBy = :userId, a.readAt = :at
            where a.id = :id
            """)
    int acknowledge(@Param("id") UUID id, @Param("userId") UUID userId,
                    @Param("at") OffsetDateTime at);

    List<Alert> findTop20ByOrderByCreatedAtDesc();

    long countByReadFalse();

    long countBySeverityAndReadFalse(String severity);

    long countByCreatedAtGreaterThanEqual(OffsetDateTime since);

    long countBySeverityAndCreatedAtGreaterThanEqual(String severity, OffsetDateTime since);
}
