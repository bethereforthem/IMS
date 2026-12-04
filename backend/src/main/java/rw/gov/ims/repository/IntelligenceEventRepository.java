package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.IntelligenceEvent;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

@Repository
public interface IntelligenceEventRepository extends JpaRepository<IntelligenceEvent, UUID> {

    /**
     * The intelligence feed.
     *
     * <p>{@code clearances} is not optional. Without it an RNP_PATROL officer holding
     * UNCLASSIFIED read every TOP_SECRET event in the table.
     *
     * <p>The join to {@code suspects} is a LEFT join and must stay one. Many events —
     * CCTV sightings, unmatched scans — carry no {@code suspect_id} at all, and an
     * inner join silently drops every one of them: the feed loses rows it should show
     * and every count comes back short. The {@code q} filter still behaves like an
     * inner join when it is supplied, because a row with no subject cannot match a name.
     */
    @org.springframework.data.jpa.repository.Query(value = """
            select e.* from intelligence_events e
            left join suspects s on s.id = e.suspect_id
            where e.classification::text in (:clearances)
              and (cast(:sourceTag as text) is null or e.source_tag::text = cast(:sourceTag as text))
              and (cast(:criminalRecordFound as boolean) is null
                   or e.criminal_record_found = cast(:criminalRecordFound as boolean))
              and (cast(:alertGenerated as boolean) is null
                   or e.alert_generated = cast(:alertGenerated as boolean))
              and (cast(:hasLocation as boolean) is not true
                   or (e.location_lat is not null and e.location_lng is not null))
              and (cast(:since as timestamptz) is null
                   or e.event_timestamp >= cast(:since as timestamptz))
              and (cast(:officerId as uuid) is null or e.officer_id = cast(:officerId as uuid))
              and (cast(:suspectId as uuid) is null or e.suspect_id = cast(:suspectId as uuid))
              and (cast(:institution as text) is null
                   or e.institution::text = cast(:institution as text))
              and (cast(:q as text) is null
                   or s.full_name ilike '%' || cast(:q as text) || '%'
                   or s.ims_reference ilike '%' || cast(:q as text) || '%')
            order by
              case when cast(:sort as text) = 'event_timestamp' and not cast(:asc as boolean) then e.event_timestamp end desc nulls last,
              case when cast(:sort as text) = 'event_timestamp' and     cast(:asc as boolean) then e.event_timestamp end asc  nulls last,
              case when cast(:sort as text) = 'created_at'      and not cast(:asc as boolean) then e.created_at      end desc nulls last,
              case when cast(:sort as text) = 'created_at'      and     cast(:asc as boolean) then e.created_at      end asc  nulls last,
              case when cast(:sort as text) = 'confidence'      and not cast(:asc as boolean) then e.confidence      end desc nulls last,
              case when cast(:sort as text) = 'confidence'      and     cast(:asc as boolean) then e.confidence      end asc  nulls last,
              e.id
            """,
            countQuery = """
            select count(*) from intelligence_events e
            left join suspects s on s.id = e.suspect_id
            where e.classification::text in (:clearances)
              and (cast(:sourceTag as text) is null or e.source_tag::text = cast(:sourceTag as text))
              and (cast(:criminalRecordFound as boolean) is null
                   or e.criminal_record_found = cast(:criminalRecordFound as boolean))
              and (cast(:alertGenerated as boolean) is null
                   or e.alert_generated = cast(:alertGenerated as boolean))
              and (cast(:hasLocation as boolean) is not true
                   or (e.location_lat is not null and e.location_lng is not null))
              and (cast(:since as timestamptz) is null
                   or e.event_timestamp >= cast(:since as timestamptz))
              and (cast(:officerId as uuid) is null or e.officer_id = cast(:officerId as uuid))
              and (cast(:suspectId as uuid) is null or e.suspect_id = cast(:suspectId as uuid))
              and (cast(:institution as text) is null
                   or e.institution::text = cast(:institution as text))
              and (cast(:q as text) is null
                   or s.full_name ilike '%' || cast(:q as text) || '%'
                   or s.ims_reference ilike '%' || cast(:q as text) || '%')
            """,
            nativeQuery = true)
    org.springframework.data.domain.Page<IntelligenceEvent> search(
            @org.springframework.data.repository.query.Param("clearances") List<String> clearances,
            @org.springframework.data.repository.query.Param("sourceTag") String sourceTag,
            @org.springframework.data.repository.query.Param("criminalRecordFound") Boolean criminalRecordFound,
            @org.springframework.data.repository.query.Param("alertGenerated") Boolean alertGenerated,
            @org.springframework.data.repository.query.Param("hasLocation") Boolean hasLocation,
            @org.springframework.data.repository.query.Param("since") OffsetDateTime since,
            @org.springframework.data.repository.query.Param("officerId") UUID officerId,
            @org.springframework.data.repository.query.Param("suspectId") UUID suspectId,
            @org.springframework.data.repository.query.Param("institution") String institution,
            @org.springframework.data.repository.query.Param("q") String q,
            @org.springframework.data.repository.query.Param("sort") String sort,
            @org.springframework.data.repository.query.Param("asc") boolean ascending,
            org.springframework.data.domain.Pageable pageable);

    /**
     * One officer's own events, newest first.
     *
     * <p>Backs the village-leader activity feed. The general feed requires
     * {@code source_attribution:read}, which VILLAGE_LEADER deliberately lacks — that
     * feed has no institution scoping, so granting it would expose every institution's
     * events rather than just this officer's own.
     */
    @org.springframework.data.jpa.repository.Query(value = """
            select * from intelligence_events e
            where e.officer_id = :officerId
            order by e.event_timestamp desc, e.id
            limit :limit
            """, nativeQuery = true)
    List<IntelligenceEvent> findByOfficerIdOrderByEventTimestampDesc(
            @org.springframework.data.repository.query.Param("officerId") UUID officerId,
            @org.springframework.data.repository.query.Param("limit") int limit);

    long countByCreatedAtGreaterThanEqual(OffsetDateTime since);

    List<IntelligenceEvent> findBySuspectIdOrderByEventTimestampDesc(UUID suspectId);

    List<IntelligenceEvent> findByOfficerIdAndSourceTagOrderByEventTimestampDesc(UUID officerId, String sourceTag);

    // ── Intelligence layer ──────────────────────────────────────────────────

    /**
     * Events carrying notes, newest first — the second half of the source-index corpus.
     *
     * <p>Most events carry prose notes rather than JSON. Those still deserve a vehicle
     * sweep, so they are loaded too and the index simply finds no structured profile in
     * them.
     */
    @org.springframework.data.jpa.repository.Query(value = """
            select * from intelligence_events
            where notes is not null
            order by event_timestamp desc
            limit :max
            """, nativeQuery = true)
    List<IntelligenceEvent> loadForIndex(
            @org.springframework.data.repository.query.Param("max") int max);

    @org.springframework.data.jpa.repository.Query(value = """
            select * from intelligence_events
            where suspect_id = :suspectId
            order by event_timestamp desc
            limit :limit
            """, nativeQuery = true)
    List<IntelligenceEvent> findBySuspect(
            @org.springframework.data.repository.query.Param("suspectId") UUID suspectId,
            @org.springframework.data.repository.query.Param("limit") int limit);

    /**
     * Geolocated events for the overview crime map.
     *
     * <p>Every optional filter is cast, because {@code stringtype=unspecified} otherwise
     * leaves Postgres unable to type a bare {@code :param is null} and the statement
     * fails with {@code 42P18} the moment a filter is omitted.
     */
    @org.springframework.data.jpa.repository.Query(value = """
            select * from intelligence_events
            where location_lat is not null
              and location_lng is not null
              and (cast(:institution as text) is null
                   or institution::text = cast(:institution as text))
              and (cast(:from as text) is null
                   or event_timestamp >= cast(cast(:from as text) as timestamptz))
              and (cast(:to as text) is null
                   or event_timestamp <= cast(cast(:to as text) as timestamptz))
            order by event_timestamp desc
            limit :limit
            """, nativeQuery = true)
    List<IntelligenceEvent> findGeolocated(
            @org.springframework.data.repository.query.Param("institution") String institution,
            @org.springframework.data.repository.query.Param("from") String from,
            @org.springframework.data.repository.query.Param("to") String to,
            @org.springframework.data.repository.query.Param("limit") int limit);

    /** Geolocated events inside a window, for the AI hotspot analysis. */
    @org.springframework.data.jpa.repository.Query(value = """
            select * from intelligence_events
            where event_timestamp >= :since
              and location_lat is not null
            order by event_timestamp desc
            limit :limit
            """, nativeQuery = true)
    List<IntelligenceEvent> findGeolocatedSince(
            @org.springframework.data.repository.query.Param("since") OffsetDateTime since,
            @org.springframework.data.repository.query.Param("limit") int limit);
}
