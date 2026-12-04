package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.FieldReport;

import java.util.List;
import java.util.UUID;

@Repository
public interface FieldReportRepository extends JpaRepository<FieldReport, UUID> {

    // findByAlertAndCategory(alertId, "EMERGENCY") lived here to find the report an SOS
    // raised so its tracking session could be closed on acknowledgement. Its only
    // caller went with P08, and a repository method with no callers is a query nobody
    // maintains — removed rather than left as a loaded gun.

    List<FieldReport> findByAgentIdOrderByCreatedAtDesc(UUID agentId);

    /**
     * Reports already synced under this client-generated id.
     *
     * <p>A list, not an Optional: nothing enforces uniqueness on {@code offline_id}, and
     * a single-row lookup that throws on two would break the very retry it exists to
     * make safe.
     */
    List<FieldReport> findByOfflineId(String offlineId);

    /**
     * The report listing.
     *
     * <p>{@code scopeInstitution} filters on the <em>agent's</em> institution, joined
     * from {@code users} — the report carries none of its own. Null means estate-wide.
     */
    @Query(value = """
            select f.* from field_reports f
            left join users u on u.id = f.agent_id
            where (cast(:scopeInstitution as text) is null
                   or u.institution::text = cast(:scopeInstitution as text))
              and (cast(:status as text) is null or f.status = cast(:status as text))
              and (cast(:priority as text) is null or f.priority = cast(:priority as text))
            order by f.created_at desc, f.id
            """,
            countQuery = """
            select count(*) from field_reports f
            left join users u on u.id = f.agent_id
            where (cast(:scopeInstitution as text) is null
                   or u.institution::text = cast(:scopeInstitution as text))
              and (cast(:status as text) is null or f.status = cast(:status as text))
              and (cast(:priority as text) is null or f.priority = cast(:priority as text))
            """,
            nativeQuery = true)
    org.springframework.data.domain.Page<FieldReport> search(
            @Param("scopeInstitution") String scopeInstitution,
            @Param("status") String status,
            @Param("priority") String priority,
            org.springframework.data.domain.Pageable pageable);

    long countByStatus(String status);

    /**
     * Geolocated reports inside the analysis window — the primary incident corpus for the
     * AI hotspot engine. Reports with no coordinates cannot be clustered, so they are
     * excluded here rather than filtered in Java over a larger result set.
     */
    @Query(value = """
            select * from field_reports
            where created_at >= :since
              and location_lat is not null
              and location_lng is not null
            order by created_at desc
            limit :limit
            """, nativeQuery = true)
    List<FieldReport> findGeolocatedSince(
            @Param("since") java.time.OffsetDateTime since,
            @Param("limit") int limit);
}
