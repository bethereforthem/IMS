package rw.gov.ims.repository;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.BorderVerification;

import java.time.OffsetDateTime;
import java.util.UUID;

@Repository
public interface BorderVerificationRepository extends JpaRepository<BorderVerification, UUID> {

    /** The verification log, always scoped to the caller's own institution. */
    @Query(value = """
            select * from border_verifications b
            where b.institution = :institution
              and (cast(:officerId as uuid) is null or b.officer_id = cast(:officerId as uuid))
              and (cast(:status as text) is null
                   or b.verification_status = cast(:status as text))
              and (cast(:docType as text) is null or b.doc_type = cast(:docType as text))
              and (cast(:from as timestamptz) is null
                   or b.verified_at >= cast(:from as timestamptz))
              and (cast(:to as timestamptz) is null
                   or b.verified_at <= cast(:to as timestamptz))
            order by b.verified_at desc, b.id
            """,
            countQuery = """
            select count(*) from border_verifications b
            where b.institution = :institution
              and (cast(:officerId as uuid) is null or b.officer_id = cast(:officerId as uuid))
              and (cast(:status as text) is null
                   or b.verification_status = cast(:status as text))
              and (cast(:docType as text) is null or b.doc_type = cast(:docType as text))
              and (cast(:from as timestamptz) is null
                   or b.verified_at >= cast(:from as timestamptz))
              and (cast(:to as timestamptz) is null
                   or b.verified_at <= cast(:to as timestamptz))
            """,
            nativeQuery = true)
    Page<BorderVerification> search(@Param("institution") String institution,
                                    @Param("officerId") UUID officerId,
                                    @Param("status") String status,
                                    @Param("docType") String docType,
                                    @Param("from") OffsetDateTime from,
                                    @Param("to") OffsetDateTime to,
                                    Pageable pageable);
}
