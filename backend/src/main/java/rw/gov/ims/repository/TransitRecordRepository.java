package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.TransitRecord;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Movement register access (mandate 2a).
 *
 * <p>Foundation stub — the map view, routing and adverse-record escalation are
 * P04's. Optional parameters are cast for the {@code stringtype=unspecified}
 * reason documented on {@link ServiceDesertionRepository}.
 */
@Repository
public interface TransitRecordRepository extends JpaRepository<TransitRecord, UUID> {

    List<TransitRecord> findBySuspectId(UUID suspectId);

    @Query(value = """
            select t.* from transit_records t
            where (cast(:institution as text) is null
                   or t.institution::text = cast(:institution as text))
              and (cast(:status as text) is null
                   or t.status::text = cast(:status as text))
              and (cast(:destinationDistrict as text) is null
                   or t.destination_district = cast(:destinationDistrict as text))
              and (cast(:clearances as text) is null
                   or t.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
            order by t.departure_at desc, t.id
            """, nativeQuery = true)
    List<TransitRecord> search(@Param("institution") String institution,
                               @Param("status") String status,
                               @Param("destinationDistrict") String destinationDistrict,
                               @Param("clearances") String clearances);

    /** Journeys recorded against a person who already carried an adverse record. */
    @Query(value = """
            select t.* from transit_records t
            where t.adverse_record_found = true
              and t.status::text in ('PLANNED', 'IN_TRANSIT')
            order by t.departure_at asc, t.id
            """, nativeQuery = true)
    List<TransitRecord> findActiveHighRisk();

    // ------------------------------------------------------------------
    // The movement register
    //
    // `scope` and `clearances` are the filters the caller cannot widen. Applied
    // in SQL rather than after the fetch, so the total cannot disagree with the
    // rows and disclose a record the caller may not read.
    // ------------------------------------------------------------------

    /**
     * Entities rather than a projection: Spring Data refuses to project a native
     * {@code timestamptz} onto {@code OffsetDateTime}, and only once a row is
     * actually returned — so an empty register would look healthy while every
     * populated one 500s. Subject names are joined in a second batched query.
     */
    @Query(value = """
            select t.* from transit_records t
            join suspects s on s.id = t.suspect_id
            where (cast(:scope as text) is null
                   or t.institution::text = cast(:scope as text))
              and (cast(:statuses as text) is null
                   or t.status::text = any(string_to_array(cast(:statuses as text), ',')))
              and (cast(:clearances as text) is null
                   or t.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
              and (cast(:adverseOnly as boolean) is null
                   or cast(:adverseOnly as boolean) = false
                   or t.adverse_record_found = true)
              and (cast(:destinationDistrict as text) is null
                   or t.destination_district = cast(:destinationDistrict as text))
              and (cast(:originDistrict as text) is null
                   or t.origin_district = cast(:originDistrict as text))
              and (cast(:since as timestamptz) is null
                   or t.departure_at >= cast(:since as timestamptz))
              and (cast(:q as text) is null
                   or s.full_name ilike '%' || cast(:q as text) || '%'
                   or s.ims_reference ilike '%' || cast(:q as text) || '%'
                   or t.vehicle_plate ilike '%' || cast(:q as text) || '%'
                   or t.carrier_name ilike '%' || cast(:q as text) || '%')
            order by
              case when cast(:sort as text) = 'departure_at' and not cast(:asc as boolean)
                   then t.departure_at end desc nulls last,
              case when cast(:sort as text) = 'departure_at' and cast(:asc as boolean)
                   then t.departure_at end asc nulls last,
              case when cast(:sort as text) = 'created_at' and not cast(:asc as boolean)
                   then t.created_at end desc nulls last,
              case when cast(:sort as text) = 'created_at' and cast(:asc as boolean)
                   then t.created_at end asc nulls last,
              case when cast(:sort as text) = 'risk_assessment' and not cast(:asc as boolean)
                   then t.risk_assessment end desc nulls last,
              case when cast(:sort as text) = 'risk_assessment' and cast(:asc as boolean)
                   then t.risk_assessment end asc nulls last,
              -- Deterministic tiebreaker: without it a row can appear on two pages
              -- or on none as the caller walks the register.
              t.id
            limit :limit offset :offset
            """, nativeQuery = true)
    List<TransitRecord> search(@Param("scope") String scope,
                               @Param("statuses") String statuses,
                               @Param("clearances") String clearances,
                               @Param("adverseOnly") Boolean adverseOnly,
                               @Param("originDistrict") String originDistrict,
                               @Param("destinationDistrict") String destinationDistrict,
                               @Param("since") OffsetDateTime since,
                               @Param("q") String q,
                               @Param("sort") String sort,
                               @Param("asc") boolean asc,
                               @Param("limit") int limit,
                               @Param("offset") int offset);

    /** Same predicates as {@link #search}; the two must be edited together. */
    @Query(value = """
            select count(*) from transit_records t
            join suspects s on s.id = t.suspect_id
            where (cast(:scope as text) is null
                   or t.institution::text = cast(:scope as text))
              and (cast(:statuses as text) is null
                   or t.status::text = any(string_to_array(cast(:statuses as text), ',')))
              and (cast(:clearances as text) is null
                   or t.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
              and (cast(:adverseOnly as boolean) is null
                   or cast(:adverseOnly as boolean) = false
                   or t.adverse_record_found = true)
              and (cast(:destinationDistrict as text) is null
                   or t.destination_district = cast(:destinationDistrict as text))
              and (cast(:originDistrict as text) is null
                   or t.origin_district = cast(:originDistrict as text))
              and (cast(:since as timestamptz) is null
                   or t.departure_at >= cast(:since as timestamptz))
              and (cast(:q as text) is null
                   or s.full_name ilike '%' || cast(:q as text) || '%'
                   or s.ims_reference ilike '%' || cast(:q as text) || '%'
                   or t.vehicle_plate ilike '%' || cast(:q as text) || '%'
                   or t.carrier_name ilike '%' || cast(:q as text) || '%')
            """, nativeQuery = true)
    long countMatching(@Param("scope") String scope,
                       @Param("statuses") String statuses,
                       @Param("clearances") String clearances,
                       @Param("adverseOnly") Boolean adverseOnly,
                       @Param("originDistrict") String originDistrict,
                       @Param("destinationDistrict") String destinationDistrict,
                       @Param("since") OffsetDateTime since,
                       @Param("q") String q);

    /** Dashboard tiles. */
    @Query(value = """
            select
              count(*) filter (where t.departure_at >= date_trunc('day', now()))  as today_count,
              count(*) filter (where t.adverse_record_found
                                 and t.status::text in ('PLANNED','IN_TRANSIT'))  as high_risk_count,
              count(*) filter (where t.status::text = 'IN_TRANSIT')               as in_transit_count
            from transit_records t
            where (cast(:scope as text) is null
                   or t.institution::text = cast(:scope as text))
              and (cast(:clearances as text) is null
                   or t.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
            """, nativeQuery = true)
    Map<String, Object> stats(@Param("scope") String scope,
                              @Param("clearances") String clearances);

    /**
     * Where people are heading, most concentrated first.
     *
     * <p>The prevention signal in this table: a district suddenly receiving many
     * journeys is worth a commander's attention before anything has happened there.
     */
    @Query(value = """
            select t.destination_district as district, count(*) as journeys
            from transit_records t
            where t.destination_district is not null
              and (cast(:scope as text) is null
                   or t.institution::text = cast(:scope as text))
              and (cast(:clearances as text) is null
                   or t.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
              and t.departure_at >= now() - interval '30 days'
            group by t.destination_district
            order by count(*) desc, t.destination_district
            limit :max
            """, nativeQuery = true)
    List<Map<String, Object>> topDestinations(@Param("scope") String scope,
                                              @Param("clearances") String clearances,
                                              @Param("max") int max);

    /** This person's movement timeline, for the 360° profile. */
    @Query(value = """
            select t.* from transit_records t
            where t.suspect_id = :suspectId
              and (cast(:clearances as text) is null
                   or t.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
            order by t.departure_at desc, t.id
            """, nativeQuery = true)
    List<TransitRecord> findForProfile(@Param("suspectId") UUID suspectId,
                                       @Param("clearances") String clearances);
}
