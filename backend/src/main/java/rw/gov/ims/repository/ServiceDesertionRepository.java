package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.ServiceDesertion;

import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Desertion register access (mandate 2a-2e).
 *
 * <p>Foundation stub: enough to read the register and prove the mapping against
 * the live schema. The filtered, paginated, clearance-scoped list surface is
 * P03's job and belongs with the controller that needs it.
 *
 * <p>Every optional parameter is cast explicitly. The JDBC URL carries
 * {@code stringtype=unspecified}, which is required for writes to Postgres enum
 * columns but leaves Postgres unable to type a bare {@code :param is null} —
 * omitting one filter then fails the whole query with
 * {@code 42P18 could not determine data type of parameter}.
 */
@Repository
public interface ServiceDesertionRepository extends JpaRepository<ServiceDesertion, UUID> {

    List<ServiceDesertion> findBySuspectId(UUID suspectId);

    /**
     * The register, optionally narrowed by institution, status and clearance.
     *
     * <p>{@code clearances} is a comma-joined list rather than a bound array:
     * {@code stringtype=unspecified} does not extend to arrays, so a
     * {@code String[]} bound against {@code clearance_level[]} fails with
     * "expression is of type character varying[]".
     */
    @Query(value = """
            select d.* from service_desertions d
            where (cast(:institution as text) is null
                   or d.institution::text = cast(:institution as text))
              and (cast(:status as text) is null
                   or d.status::text = cast(:status as text))
              and (cast(:clearances as text) is null
                   or d.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
            order by d.declared_deserted_at desc, d.id
            """, nativeQuery = true)
    List<ServiceDesertion> search(@Param("institution") String institution,
                                  @Param("status") String status,
                                  @Param("clearances") String clearances);

    /**
     * Deserters still out with a weapon. This is the query that justifies the
     * partial index and the one a commander opens the dashboard to see.
     */
    @Query(value = """
            select d.* from service_desertions d
            where d.status = 'DESERTED' and d.weapon_taken = true
            order by d.declared_deserted_at asc, d.id
            """, nativeQuery = true)
    List<ServiceDesertion> findOutstandingArmed();

    // ------------------------------------------------------------------
    // The register listing
    //
    // `scope` and `clearances` are the two filters the CALLER CANNOT WIDEN: the
    // service passes the institution its token permits and the clearances its
    // token permits, and they are applied on top of whatever the client asked
    // for. Filtering in SQL rather than after the fetch is what stops the total
    // disagreeing with the rows — a restricted caller must not be able to infer
    // that a record exists from a count that does not match what they received.
    // ------------------------------------------------------------------

    /**
     * Entities, not a projection. Spring Data refuses to project a native
     * {@code timestamptz} onto {@code OffsetDateTime} ("Cannot project
     * java.time.Instant to java.time.OffsetDateTime") — and only when a row is
     * actually returned, so an empty register would look healthy while every
     * populated one 500s. Subject names are joined in a second, batched query.
     */
    @Query(value = """
            select d.* from service_desertions d
            join suspects s on s.id = d.suspect_id
            where (cast(:scope as text) is null
                   or d.institution::text = cast(:scope as text))
              and (cast(:institution as text) is null
                   or d.institution::text = cast(:institution as text))
              and (cast(:statuses as text) is null
                   or d.status::text = any(string_to_array(cast(:statuses as text), ',')))
              and (cast(:clearances as text) is null
                   or d.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
              and (cast(:weaponOnly as boolean) is null
                   or cast(:weaponOnly as boolean) = false
                   or d.weapon_taken = true)
              and (cast(:district as text) is null
                   or d.district = cast(:district as text))
              and (cast(:q as text) is null
                   or s.full_name ilike '%' || cast(:q as text) || '%'
                   or s.ims_reference ilike '%' || cast(:q as text) || '%'
                   or d.service_number ilike '%' || cast(:q as text) || '%'
                   or d.unit ilike '%' || cast(:q as text) || '%')
            order by
              case when cast(:sort as text) = 'declared_deserted_at' and not cast(:asc as boolean)
                   then d.declared_deserted_at end desc nulls last,
              case when cast(:sort as text) = 'declared_deserted_at' and cast(:asc as boolean)
                   then d.declared_deserted_at end asc nulls last,
              case when cast(:sort as text) = 'created_at' and not cast(:asc as boolean)
                   then d.created_at end desc nulls last,
              case when cast(:sort as text) = 'created_at' and cast(:asc as boolean)
                   then d.created_at end asc nulls last,
              case when cast(:sort as text) = 'status' and not cast(:asc as boolean)
                   then d.status::text end desc nulls last,
              case when cast(:sort as text) = 'status' and cast(:asc as boolean)
                   then d.status::text end asc nulls last,
              -- Deterministic tiebreaker. Bulk-recorded rows share a created_at to
              -- the microsecond, so without this a record can appear on two pages
              -- or on none as the caller walks the register.
              d.id
            limit :limit offset :offset
            """, nativeQuery = true)
    List<ServiceDesertion> search(@Param("scope") String scope,
                                  @Param("institution") String institution,
                                  @Param("statuses") String statuses,
                                  @Param("clearances") String clearances,
                                  @Param("weaponOnly") Boolean weaponOnly,
                                  @Param("district") String district,
                                  @Param("q") String q,
                                  @Param("sort") String sort,
                                  @Param("asc") boolean asc,
                                  @Param("limit") int limit,
                                  @Param("offset") int offset);

    /** Same predicates as {@link #search}; the two must be edited together. */
    @Query(value = """
            select count(*) from service_desertions d
            join suspects s on s.id = d.suspect_id
            where (cast(:scope as text) is null
                   or d.institution::text = cast(:scope as text))
              and (cast(:institution as text) is null
                   or d.institution::text = cast(:institution as text))
              and (cast(:statuses as text) is null
                   or d.status::text = any(string_to_array(cast(:statuses as text), ',')))
              and (cast(:clearances as text) is null
                   or d.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
              and (cast(:weaponOnly as boolean) is null
                   or cast(:weaponOnly as boolean) = false
                   or d.weapon_taken = true)
              and (cast(:district as text) is null
                   or d.district = cast(:district as text))
              and (cast(:q as text) is null
                   or s.full_name ilike '%' || cast(:q as text) || '%'
                   or s.ims_reference ilike '%' || cast(:q as text) || '%'
                   or d.service_number ilike '%' || cast(:q as text) || '%'
                   or d.unit ilike '%' || cast(:q as text) || '%')
            """, nativeQuery = true)
    long countMatching(@Param("scope") String scope,
                       @Param("institution") String institution,
                       @Param("statuses") String statuses,
                       @Param("clearances") String clearances,
                       @Param("weaponOnly") Boolean weaponOnly,
                       @Param("district") String district,
                       @Param("q") String q);

    /**
     * Dashboard tiles, in one pass. Counting in SQL rather than fetching the
     * register and reducing it in the browser keeps the numbers correct as the
     * table grows past a page.
     */
    @Query(value = """
            select
              count(*) filter (where d.status::text = 'DESERTED')                        as open_count,
              count(*) filter (where d.status::text = 'DESERTED' and d.weapon_taken)     as armed_count,
              count(*)                                                                   as total_count,
              coalesce(max(current_date - d.declared_deserted_at)
                       filter (where d.status::text = 'DESERTED'), 0)                    as longest_days
            from service_desertions d
            where (cast(:scope as text) is null
                   or d.institution::text = cast(:scope as text))
              and (cast(:clearances as text) is null
                   or d.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
            """, nativeQuery = true)
    Map<String, Object> stats(@Param("scope") String scope,
                              @Param("clearances") String clearances);

    /** Everything held on one person, for the 360° profile. */
    @Query(value = """
            select d.* from service_desertions d
            where d.suspect_id = :suspectId
              and (cast(:clearances as text) is null
                   or d.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
            order by d.declared_deserted_at desc, d.id
            """, nativeQuery = true)
    List<ServiceDesertion> findForProfile(@Param("suspectId") UUID suspectId,
                                          @Param("clearances") String clearances);
}
