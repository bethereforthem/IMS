package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import rw.gov.ims.domain.SuspectEditRequest;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface SuspectEditRequestRepository extends JpaRepository<SuspectEditRequest, UUID> {

    /**
     * The open request on a file, if any.
     *
     * <p>A partial unique index guarantees at most one, so this cannot throw the
     * "more than one result" that a bare {@code findBy} would on a table without it.
     */
    Optional<SuspectEditRequest> findBySuspectIdAndStatus(UUID suspectId, String status);

    List<SuspectEditRequest> findBySuspectIdOrderByRequestedAtDesc(UUID suspectId);

    List<SuspectEditRequest> findByRequestedByOrderByRequestedAtDesc(UUID requestedBy);

    long countByStatus(String status);

    /**
     * A supervisor's review queue: open requests against files their institution owns.
     *
     * <p>Native because {@code owning_institution} lives on the joined suspect row and
     * the institution filter is optional — and an untyped null in JPQL makes Postgres
     * resolve the comparison against {@code bytea}. Every optional parameter is cast for
     * the same reason {@code stringtype=unspecified} forces everywhere else in this
     * codebase.
     */
    @Query(value = """
            SELECT r.* FROM suspect_edit_requests r
            JOIN suspects s ON s.id = r.suspect_id
            WHERE r.status = 'PENDING'
              AND (cast(:institution as text) IS NULL
                   OR s.owning_institution::text = cast(:institution as text))
            ORDER BY r.requested_at ASC
            LIMIT :limit
            """, nativeQuery = true)
    List<SuspectEditRequest> pendingForInstitution(@Param("institution") String institution,
                                                   @Param("limit") int limit);

    @Query(value = """
            SELECT count(*) FROM suspect_edit_requests r
            JOIN suspects s ON s.id = r.suspect_id
            WHERE r.status = 'PENDING'
              AND (cast(:institution as text) IS NULL
                   OR s.owning_institution::text = cast(:institution as text))
            """, nativeQuery = true)
    long countPendingForInstitution(@Param("institution") String institution);
}
