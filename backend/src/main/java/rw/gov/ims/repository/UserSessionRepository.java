package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.UserSession;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface UserSessionRepository extends JpaRepository<UserSession, UUID> {

    Optional<UserSession> findByIdAndRevokedFalse(UUID id);

    List<UserSession> findByUserIdAndRevokedFalse(UUID userId);

    @Query("select s from UserSession s where s.revoked = false and s.expiresAt > :now order by s.lastActiveAt desc")
    List<UserSession> findLiveSessions(@Param("now") OffsetDateTime now);

    @Modifying
    @Query("update UserSession s set s.revoked = true, s.revokedAt = :at where s.id = :id")
    int revokeById(@Param("id") UUID id, @Param("at") OffsetDateTime at);

    @Modifying
    @Query("update UserSession s set s.revoked = true, s.revokedAt = :at where s.userId = :userId and s.revoked = false")
    int revokeAllForUser(@Param("userId") UUID userId, @Param("at") OffsetDateTime at);

    /**
     * Emergency Lockdown revokes every session except those belonging to the roles
     * that can lift the lockdown — otherwise it could not be undone.
     */
    @Modifying
    @Query("update UserSession s set s.revoked = true, s.revokedAt = :at "
            + "where s.revoked = false and (s.role is null or s.role not in :exemptRoles)")
    int revokeAllExceptRoles(@Param("at") OffsetDateTime at,
                             @Param("exemptRoles") List<String> exemptRoles);

    @Modifying
    @Query("update UserSession s set s.lastActiveAt = :at, s.currentPage = :page where s.id = :id")
    int touch(@Param("id") UUID id, @Param("at") OffsetDateTime at, @Param("page") String page);

    long countByRevokedFalseAndExpiresAtAfter(OffsetDateTime now);

    /** A user's most recent sessions, live or not — the admin detail view. */
    @Query(value = """
            select * from user_sessions s
            where s.user_id = :userId
            order by s.created_at desc, s.id
            limit :limit
            """, nativeQuery = true)
    List<UserSession> recentForUser(@Param("userId") UUID userId, @Param("limit") int limit);

    /** Live sessions, optionally narrowed to one institution. */
    @Query(value = """
            select * from user_sessions s
            where s.revoked = false
              and s.expires_at > now()
              and (cast(:institution as text) is null
                   or s.institution = cast(:institution as text))
            order by s.last_active_at desc nulls last, s.id
            limit :limit
            """, nativeQuery = true)
    List<UserSession> liveSessions(@Param("institution") String institution, @Param("limit") int limit);

    @Query(value = """
            select count(*) from user_sessions s
            where s.revoked = false
              and s.expires_at > now()
              and (cast(:institution as text) is null
                   or s.institution = cast(:institution as text))
            """, nativeQuery = true)
    long countLiveSessions(@Param("institution") String institution);

    /**
     * Revoke every live session except those belonging to the given users.
     *
     * <p>{@code exemptIds} is a Postgres array literal, e.g. <code>{uuid,uuid}</code>,
     * and {@code hasExemptions} guards it. An empty exemption list must still revoke
     * everything, and neither obvious spelling of that works: {@code x not in ()} is a
     * syntax error, while {@code x not in (null)} matches nothing at all and would
     * revoke nobody. Testing the flag first sidesteps both.
     *
     * <p>{@code <> all(...)} rather than {@code not in (...)} so a null in the array
     * cannot silently make the predicate unknown for every row.
     */
    @Modifying
    @Query(value = """
            update user_sessions s
            set revoked = true, revoked_at = :at
            where s.revoked = false
              and (cast(:institution as text) is null
                   or s.institution = cast(:institution as text))
              and (cast(:hasExemptions as boolean) = false
                   or s.user_id <> all(cast(:exemptIds as uuid[])))
            """, nativeQuery = true)
    int revokeLive(@Param("at") OffsetDateTime at,
                   @Param("institution") String institution,
                   @Param("hasExemptions") boolean hasExemptions,
                   @Param("exemptIds") String exemptIds);
}