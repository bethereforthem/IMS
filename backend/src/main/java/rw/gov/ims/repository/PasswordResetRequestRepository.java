package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.PasswordResetRequest;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

@Repository
public interface PasswordResetRequestRepository extends JpaRepository<PasswordResetRequest, UUID> {

    /** The administrator's queue. Oldest first — longest locked out, longest unable to work. */
    List<PasswordResetRequest> findByStatusOrderByRequestedAtAsc(String status);

    /** Everything, newest first, for the reviewed-history view. */
    List<PasswordResetRequest> findAllByOrderByRequestedAtDesc();

    /** Drives the sidebar count. */
    long countByStatus(String status);

    /**
     * How many requests this address has filed recently.
     *
     * <p>The flood check. One person forgetting one password produces one row; a run of
     * them from a single address is somebody working through badge numbers to see what
     * the form does, and the point of counting is that the count is the only signal —
     * every individual request looks perfectly ordinary.
     */
    @Query("""
            SELECT COUNT(r) FROM PasswordResetRequest r
            WHERE r.ipAddress = :ip AND r.requestedAt >= :since
            """)
    long countFromAddressSince(@Param("ip") String ipAddress, @Param("since") OffsetDateTime since);

    /**
     * Whether this badge already has an unreviewed request.
     *
     * <p>Used to collapse duplicates rather than to refuse them: an anxious operator
     * pressing the button three times must not fill the administrator's queue with three
     * identical tickets, and must not be told they did anything wrong either.
     */
    @Query("""
            SELECT COUNT(r) FROM PasswordResetRequest r
            WHERE upper(trim(r.badgeNumber)) = upper(trim(:badge))
              AND r.status = 'PENDING'
            """)
    long countPendingForBadge(@Param("badge") String badgeNumber);
}
