package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.LocationRecord;

import java.util.List;
import java.util.UUID;

@Repository
public interface LocationRecordRepository extends JpaRepository<LocationRecord, UUID> {

    /**
     * Recent sightings, scoped by what the caller's location permission allows.
     *
     * <p>The three scopes are passed as a mode rather than split across methods, so the
     * ordering and limit stay identical between them:
     *
     * <ul>
     *   <li>{@code ALL} — no additional filter.</li>
     *   <li>{@code LIMITED} — records this officer detected, or whose parent event
     *       belongs to their institution. {@code location_records} has no institution
     *       column — it lives on the parent event — which is why this is a subquery.
     *       The previous implementation filtered it as if it were a local column, so
     *       this endpoint returned 500 for every limited-access role, including
     *       RNP_COMMANDER, and the Patrol Map's officer layer never loaded.</li>
     *   <li>{@code BORDER} — only nodes whose identifier carries a border prefix.</li>
     * </ul>
     */
    @Query(value = """
            select * from location_records l
            where (cast(:suspectId as uuid) is null or l.suspect_id = cast(:suspectId as uuid))
              and (
                cast(:mode as text) = 'ALL'
                or (cast(:mode as text) = 'LIMITED' and (
                      l.detecting_officer_id = cast(:officerId as uuid)
                      or exists (select 1 from intelligence_events e
                                 where e.id = l.intelligence_event_id
                                   and e.institution::text = cast(:institution as text))))
                or (cast(:mode as text) = 'BORDER' and exists (
                      select 1 from unnest(string_to_array(cast(:borderPrefixes as text), ',')) p
                      where l.detecting_node_id like p || '%'))
              )
            order by l.detection_timestamp desc, l.id
            limit :limit
            """, nativeQuery = true)
    List<LocationRecord> recent(@Param("mode") String mode,
                                @Param("officerId") UUID officerId,
                                @Param("institution") String institution,
                                @Param("borderPrefixes") String borderPrefixes,
                                @Param("suspectId") UUID suspectId,
                                @Param("limit") int limit);

    List<LocationRecord> findBySuspectIdOrderByDetectionTimestampDesc(UUID suspectId);
}
