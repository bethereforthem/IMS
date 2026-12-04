package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.PageVisit;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

@Repository
public interface PageVisitRepository extends JpaRepository<PageVisit, UUID> {

    @Query(value = """
            select * from page_visits v
            where v.user_id = :userId
            order by v.entered_at desc, v.id
            limit :limit
            """, nativeQuery = true)
    List<PageVisit> recentForUser(@Param("userId") UUID userId, @Param("limit") int limit);

    @Query(value = """
            select * from page_visits v
            where v.entered_at >= :since
            limit :limit
            """, nativeQuery = true)
    List<PageVisit> since(@Param("since") OffsetDateTime since, @Param("limit") int limit);
}
