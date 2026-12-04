package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.ConvocationRecord;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Convocation register access (mandate 2c).
 *
 * <p>Foundation stub — the lifecycle transitions, escalation and the erasure of
 * a person cleared as innocent are P05's.
 *
 * <p>Note {@link #findOutstanding()}: non-compliance is DERIVED here, in the
 * query, from {@code status = 'ISSUED'} and a {@code report_by} in the past.
 * Nothing writes NON_COMPLIANT on a timer. A scheduler that stopped running
 * would otherwise silently clear every outstanding summons in the country, and
 * the failure would look like good news on the dashboard.
 */
@Repository
public interface ConvocationRecordRepository extends JpaRepository<ConvocationRecord, UUID> {

    List<ConvocationRecord> findBySuspectId(UUID suspectId);

    Optional<ConvocationRecord> findByConvocationReference(String convocationReference);

    @Query(value = """
            select c.* from convocation_records c
            where (cast(:status as text) is null
                   or c.status::text = cast(:status as text))
              and (cast(:issuingOffice as text) is null
                   or c.issuing_office ilike '%' || cast(:issuingOffice as text) || '%')
              and (cast(:clearances as text) is null
                   or c.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
            order by c.report_by asc, c.id
            """, nativeQuery = true)
    List<ConvocationRecord> search(@Param("status") String status,
                                   @Param("issuingOffice") String issuingOffice,
                                   @Param("clearances") String clearances);

    /**
     * Summonses a person has failed to answer: explicitly NON_COMPLIANT, or
     * still ISSUED with the reporting date already passed. Ordered by how long
     * they have been outstanding.
     */
    @Query(value = """
            select c.* from convocation_records c
            where c.status::text = 'NON_COMPLIANT'
               or (c.status::text = 'ISSUED' and c.report_by < current_date)
            order by c.report_by asc, c.id
            """, nativeQuery = true)
    List<ConvocationRecord> findOutstanding();

    /**
     * Whether this person currently owes RIB an appearance — the single fact the
     * checkpoint check needs, without disclosing what the summons concerns.
     */
    @Query(value = """
            select count(*) from convocation_records c
            where c.suspect_id = :suspectId
              and (c.status::text = 'NON_COMPLIANT'
                   or (c.status::text = 'ISSUED' and c.report_by < current_date))
            """, nativeQuery = true)
    long countOutstandingForSuspect(@Param("suspectId") UUID suspectId);

    /**
     * The unanswered summonses themselves, for describing a finding
     * {@link #countOutstandingForSuspect} has already made.
     *
     * <p>The predicate is a copy of the counter's on purpose rather than a filter
     * applied in Java: "overdue" is decided by Postgres against {@code current_date} in
     * every other place the register asks the question, and a fourth implementation of
     * it in the JVM's local zone is a fourth chance for the same person to read adverse
     * on one screen and clear on another. Edit the two together.
     */
    @Query(value = """
            select c.* from convocation_records c
            where c.suspect_id = :suspectId
              and (c.status::text = 'NON_COMPLIANT'
                   or (c.status::text = 'ISSUED' and c.report_by < current_date))
            order by c.report_by asc, c.id
            """, nativeQuery = true)
    List<ConvocationRecord> findOutstandingForSuspect(@Param("suspectId") UUID suspectId);

    // ------------------------------------------------------------------
    // The register listing
    // ------------------------------------------------------------------

    /**
     * The register, with overdue derived in SQL.
     *
     * <p>{@code report_by} is a DATE and {@code current_date} is evaluated by Postgres,
     * which runs in UTC here — the same clock the row was written against. Deriving in
     * Java against the server's local zone would move the boundary by a day for anyone
     * on the wrong side of midnight.
     *
     * <p>Entities, not a projection: Spring Data refuses to project a native
     * {@code timestamptz} onto {@code OffsetDateTime}, and only once a row is actually
     * returned — so an empty register looks healthy while every populated one 500s.
     */
    @Query(value = """
            select c.* from convocation_records c
            join suspects s on s.id = c.suspect_id
            where (cast(:statuses as text) is null
                   or c.status::text = any(string_to_array(cast(:statuses as text), ',')))
              and (cast(:clearances as text) is null
                   or c.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
              and (cast(:office as text) is null
                   or c.issuing_office ilike '%' || cast(:office as text) || '%')
              and (cast(:overdueOnly as boolean) is null
                   or cast(:overdueOnly as boolean) = false
                   or c.status::text = 'NON_COMPLIANT'
                   or (c.status::text = 'ISSUED' and c.report_by < current_date))
              and (cast(:q as text) is null
                   or s.full_name ilike '%' || cast(:q as text) || '%'
                   or s.ims_reference ilike '%' || cast(:q as text) || '%'
                   or c.convocation_reference ilike '%' || cast(:q as text) || '%')
            order by
              case when cast(:sort as text) = 'report_by' and not cast(:asc as boolean)
                   then c.report_by end desc nulls last,
              case when cast(:sort as text) = 'report_by' and cast(:asc as boolean)
                   then c.report_by end asc nulls last,
              case when cast(:sort as text) = 'issued_at' and not cast(:asc as boolean)
                   then c.issued_at end desc nulls last,
              case when cast(:sort as text) = 'issued_at' and cast(:asc as boolean)
                   then c.issued_at end asc nulls last,
              -- Deterministic tiebreaker: without it a row can appear on two pages
              -- or on none as the caller walks the register.
              c.id
            limit :limit offset :offset
            """, nativeQuery = true)
    List<ConvocationRecord> search(@Param("statuses") String statuses,
                                   @Param("clearances") String clearances,
                                   @Param("office") String office,
                                   @Param("overdueOnly") Boolean overdueOnly,
                                   @Param("q") String q,
                                   @Param("sort") String sort,
                                   @Param("asc") boolean asc,
                                   @Param("limit") int limit,
                                   @Param("offset") int offset);

    /** Same predicates as {@link #search}; the two must be edited together. */
    @Query(value = """
            select count(*) from convocation_records c
            join suspects s on s.id = c.suspect_id
            where (cast(:statuses as text) is null
                   or c.status::text = any(string_to_array(cast(:statuses as text), ',')))
              and (cast(:clearances as text) is null
                   or c.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
              and (cast(:office as text) is null
                   or c.issuing_office ilike '%' || cast(:office as text) || '%')
              and (cast(:overdueOnly as boolean) is null
                   or cast(:overdueOnly as boolean) = false
                   or c.status::text = 'NON_COMPLIANT'
                   or (c.status::text = 'ISSUED' and c.report_by < current_date))
              and (cast(:q as text) is null
                   or s.full_name ilike '%' || cast(:q as text) || '%'
                   or s.ims_reference ilike '%' || cast(:q as text) || '%'
                   or c.convocation_reference ilike '%' || cast(:q as text) || '%')
            """, nativeQuery = true)
    long countMatching(@Param("statuses") String statuses,
                       @Param("clearances") String clearances,
                       @Param("office") String office,
                       @Param("overdueOnly") Boolean overdueOnly,
                       @Param("q") String q);

    /** Dashboard tiles. Overdue is derived, never materialised. */
    @Query(value = """
            select
              count(*) filter (where c.status::text = 'ISSUED')            as issued_count,
              count(*) filter (where c.status::text = 'NON_COMPLIANT'
                                  or (c.status::text = 'ISSUED'
                                      and c.report_by < current_date))     as outstanding_count,
              count(*) filter (where c.status::text = 'COMPLIED')          as complied_count,
              count(*) filter (where c.status::text = 'ESCALATED_TO_CASE') as escalated_count,
              coalesce(max(current_date - c.report_by)
                       filter (where c.status::text in ('ISSUED','NON_COMPLIANT')
                               and c.report_by < current_date), 0)         as longest_overdue
            from convocation_records c
            where (cast(:clearances as text) is null
                   or c.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
            """, nativeQuery = true)
    Map<String, Object> stats(@Param("clearances") String clearances);

    /**
     * How many days this summons is overdue, or null if it is not.
     *
     * <p>Asked of Postgres rather than computed in Java so the boundary is the same
     * one the listing and the checkpoint check use. Three implementations of "overdue"
     * is three chances for a person to be adverse on one screen and clear on another.
     */
    @Query(value = """
            select case
                     when c.status::text in ('ISSUED','NON_COMPLIANT')
                          and c.report_by < current_date
                     then current_date - c.report_by
                   end
            from convocation_records c where c.id = :id
            """, nativeQuery = true)
    Integer daysOverdue(@Param("id") UUID id);

    // ------------------------------------------------------------------
    // Erasure support
    // ------------------------------------------------------------------

    /**
     * Whether this registry person exists for any reason OTHER than convocations.
     *
     * <p>Clearing an innocent person deletes the registry record only when this
     * convocation is the sole reason it was ever created. Somebody already known for a
     * case, a warrant, a custody spell, a desertion, a journey, a community report or a
     * stored photograph keeps their file — the summons is withdrawn from it, not the
     * person from the register.
     *
     * <p>Every table that can reference a person is listed here. A table added later
     * and forgotten here would let an erasure delete a person another record still
     * points at, so this query is the one to update when a new person-referencing
     * table appears.
     */
    @Query(value = """
            select
              (select count(*) from case_suspects       where suspect_id = :suspectId)
            + (select count(*) from warrants            where suspect_id = :suspectId)
            + (select count(*) from corrections_records where suspect_id = :suspectId)
            + (select count(*) from service_desertions  where suspect_id = :suspectId)
            + (select count(*) from transit_records     where suspect_id = :suspectId)
            + (select count(*) from intelligence_events where suspect_id = :suspectId)
            + (select count(*) from location_records    where suspect_id = :suspectId)
            + (select count(*) from person_media        where suspect_id = :suspectId)
            + (select count(*) from watchlist_entries   where suspect_id = :suspectId)
            + (select count(*) from interpol_notices    where suspect_id = :suspectId)
            + (select count(*) from alerts              where suspect_id = :suspectId)
            """, nativeQuery = true)
    long countOtherAttachments(@Param("suspectId") UUID suspectId);

    /** Convocations held against this person other than the one being cleared. */
    @Query(value = """
            select count(*) from convocation_records c
            where c.suspect_id = :suspectId and c.id <> :excludingId
            """, nativeQuery = true)
    long countOtherConvocations(@Param("suspectId") UUID suspectId,
                                @Param("excludingId") UUID excludingId);

    List<ConvocationRecord> findBySuspectIdOrderByIssuedAtDesc(UUID suspectId);
}
