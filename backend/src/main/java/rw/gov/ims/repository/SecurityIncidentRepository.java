package rw.gov.ims.repository;

import java.util.List;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.SecurityIncident;

import java.time.OffsetDateTime;
import java.util.UUID;

@Repository
public interface SecurityIncidentRepository extends JpaRepository<SecurityIncident, UUID> {

    @Query("""
            select i from SecurityIncident i
            where (:severity is null or i.severity = :severity)
              and (:resolved is null or i.resolved = :resolved)
              and (:incidentType is null or i.incidentType = :incidentType)
            order by i.createdAt desc
            """)
    Page<SecurityIncident> search(@Param("severity") String severity,
                                  @Param("resolved") Boolean resolved,
                                  @Param("incidentType") String incidentType,
                                  Pageable pageable);

    long countByResolvedFalse();

    long countBySeverityAndResolvedFalse(String severity);

    long countByCreatedAtGreaterThanEqual(OffsetDateTime since);
    /** Incidents by resolution state, newest first, capped. */
    @Query(value = """
            select * from security_incidents i
            where i.resolved = :resolved
            order by i.created_at desc, i.id
            limit :limit
            """, nativeQuery = true)
    List<SecurityIncident> findByResolved(@Param("resolved") boolean resolved,
                                          @Param("limit") int limit);

    long countByResolved(boolean resolved);
}