package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.domain.User;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface UserRepository extends JpaRepository<User, UUID> {

    Optional<User> findByBadgeNumberAndActiveTrue(String badgeNumber);

    Optional<User> findByBadgeNumber(String badgeNumber);

    Optional<User> findByEmailIgnoreCase(String email);

    List<User> findByInstitution(String institution);

    List<User> findByRole(String role);

    boolean existsByBadgeNumber(String badgeNumber);

    boolean existsByEmailIgnoreCase(String email);

    // Both writes below are reached from AuthService.login(), which is deliberately not
    // @Transactional so a rejection's evidence survives the throw. A modifying query needs
    // a transaction of its own or Hibernate raises TransactionRequiredException, so each
    // one carries it here — which is exactly the "individually transactional" behaviour
    // that flow documents.
    @Modifying
    @Transactional
    @Query("update User u set u.mfaFailures = :failures where u.id = :id")
    void updateMfaFailures(@Param("id") UUID id, @Param("failures") int failures);

    @Modifying
    @Transactional
    @Query("update User u set u.lastLoginAt = :at, u.mfaFailures = 0 where u.id = :id")
    void recordSuccessfulLogin(@Param("id") UUID id, @Param("at") OffsetDateTime at);

    /**
     * Spend the administrator-issued password: it authenticated once and will not again.
     *
     * <p>The {@code issuedPasswordUsedAt is null} clause makes this idempotent and settles
     * the race between two sign-ins presenting the same fresh credential at once — the
     * second updates no rows, and the stamp keeps naming the first use rather than the
     * last. Callers therefore do not have to serialise around it.
     */
    @Modifying
    @Transactional
    @Query("update User u set u.issuedPasswordUsedAt = :at "
            + "where u.id = :id and u.passwordIssued = true and u.issuedPasswordUsedAt is null")
    int markIssuedPasswordUsed(@Param("id") UUID id, @Param("at") OffsetDateTime at);

    /**
     * On-duty definition used by the team roster: signed in within the last 24 hours.
     */
    @Query("select u from User u where u.institution = :institution and u.active = true")
    List<User> findActiveByInstitution(@Param("institution") String institution);

    long countByActiveTrue();

    long countByLockedTrue();

    /**
     * A user's assigned area of responsibility (P07, mandate 2f).
     *
     * <p>Native, and projected onto its own row type rather than mapped onto
     * {@link User}. The {@code area_*} columns arrive with
     * {@code database/community_register_migration.sql}, which is applied by hand in
     * the Supabase SQL editor. Mapping them onto the entity would put them in the
     * column list Hibernate generates for <em>every</em> query against {@code users} —
     * so until that migration ran, login itself would fail. This query is the only
     * thing that breaks, and {@code CommunityThreatService} catches it and falls back
     * to the villages the leader has actually filed reports in.
     */
    @Query(value = """
            select u.area_province as province,
                   u.area_district as district,
                   u.area_sector   as sector,
                   u.area_cell     as cell,
                   u.area_village  as village
            from users u where u.id = :id
            """, nativeQuery = true)
    Optional<AreaRow> findArea(@Param("id") UUID id);

    interface AreaRow {
        String getProvince();

        String getDistrict();

        String getSector();

        String getCell();

        String getVillage();
    }
}
