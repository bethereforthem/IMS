package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.LoginAttempt;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface LoginAttemptRepository extends JpaRepository<LoginAttempt, UUID> {

    /** Credential-stuffing signal: distinct badges tried from one IP in a window. */
    @Query("""
            select count(distinct a.badgeNumber) from LoginAttempt a
            where a.ipAddress = :ip and a.success = false and a.attemptedAt >= :since
            """)
    long countDistinctBadgesFailedFromIp(@Param("ip") String ip,
                                         @Param("since") OffsetDateTime since);

    /** Total failures from one IP in a window. */
    long countByIpAddressAndSuccessFalseAndAttemptedAtGreaterThanEqual(String ip, OffsetDateTime since);

    /** Repeated-failure signal for a single badge. */
    long countByBadgeNumberAndSuccessFalseAndAttemptedAtGreaterThanEqual(String badgeNumber,
                                                                        OffsetDateTime since);

    /**
     * The most recent successful sign-in for a user inside a window — the comparison
     * point for impossible-travel detection.
     */
    Optional<LoginAttempt> findFirstByUserIdAndSuccessTrueAndAttemptedAtGreaterThanEqualOrderByAttemptedAtDesc(
            UUID userId, OffsetDateTime since);

    List<LoginAttempt> findTop100ByOrderByAttemptedAtDesc();

    long countByAttemptedAtGreaterThanEqual(OffsetDateTime since);

    long countBySuccessFalseAndAttemptedAtGreaterThanEqual(OffsetDateTime since);
    /** One account's recent sign-in attempts, newest first. */
    @Query(value = """
            select * from login_attempts a
            where a.user_id = :userId
            order by a.attempted_at desc, a.id
            limit :limit
            """, nativeQuery = true)
    List<LoginAttempt> recentForUser(@Param("userId") UUID userId, @Param("limit") int limit);

    /** Attempts within a window, capped — the analytics series. */
    @Query(value = """
            select * from login_attempts a
            where a.attempted_at >= :since
            order by a.attempted_at desc, a.id
            limit :limit
            """, nativeQuery = true)
    List<LoginAttempt> since(@Param("since") OffsetDateTime since, @Param("limit") int limit);

    long countBySuccessTrueAndAttemptedAtGreaterThanEqual(OffsetDateTime since);
}