package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import rw.gov.ims.domain.IntelReport;

import java.util.List;
import java.util.UUID;

/**
 * Generated intelligence reports.
 *
 * <p>Both list queries are native with {@code cast(… as text)} on every optional
 * parameter. Without the cast, {@code stringtype=unspecified} — which the enum columns
 * elsewhere in this schema require — leaves Postgres unable to type a bare
 * {@code :param is null} and the statement fails with {@code 42P18} the moment a filter
 * is omitted.
 */
public interface IntelReportRepository extends JpaRepository<IntelReport, UUID> {

    @Query(value = """
            select * from intel_reports
            where (cast(:investigatorId as uuid) is null or investigator_id = cast(:investigatorId as uuid))
              and (cast(:institution as text) is null or institution::text = cast(:institution as text))
            order by created_at desc
            limit :limit offset :offset
            """, nativeQuery = true)
    List<IntelReport> list(@Param("investigatorId") String investigatorId,
                           @Param("institution") String institution,
                           @Param("limit") int limit,
                           @Param("offset") int offset);

    @Query(value = """
            select count(*) from intel_reports
            where (cast(:investigatorId as uuid) is null or investigator_id = cast(:investigatorId as uuid))
              and (cast(:institution as text) is null or institution::text = cast(:institution as text))
            """, nativeQuery = true)
    long countList(@Param("investigatorId") String investigatorId,
                   @Param("institution") String institution);
}
