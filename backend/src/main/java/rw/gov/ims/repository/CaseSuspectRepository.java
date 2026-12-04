package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.CaseSuspect;

import java.util.List;
import java.util.UUID;

@Repository
public interface CaseSuspectRepository extends JpaRepository<CaseSuspect, CaseSuspect.Key> {

    List<CaseSuspect> findByIdCaseId(UUID caseId);

    List<CaseSuspect> findByIdSuspectId(UUID suspectId);

    /**
     * The roster of a case, joined to the registry.
     *
     * <p>Returns the identity fields the case detail screen renders next to each name.
     * A projection rather than the whole {@code Suspect} row: the roster is a summary,
     * and returning full registry records here would hand out fields the case view has
     * no reason to show.
     */
    @Query(value = """
            select s.id            as id,
                   s.full_name     as fullName,
                   s.ims_reference as imsReference,
                   s.status::text  as status,
                   s.threat_level  as threatLevel,
                   cs.role         as role,
                   cs.added_at     as addedAt
            from case_suspects cs
            join suspects s on s.id = cs.suspect_id
            where cs.case_id = :caseId
            order by cs.added_at
            """, nativeQuery = true)
    List<RosterEntry> roster(@Param("caseId") UUID caseId);

    /**
     * Projection for {@link #roster(UUID)}.
     *
     * <p>{@code getAddedAt} returns {@link java.time.Instant}, not {@code OffsetDateTime}:
     * a native query hands the driver's own temporal type to the projection, and Spring
     * Data refuses to convert between the two — "Cannot project java.time.Instant to
     * java.time.OffsetDateTime". Declaring the wrong one throws only when a row is
     * actually returned, so a case with an empty roster looks perfectly healthy and
     * every case with a roster 500s. The offset is applied by the caller.
     */
    interface RosterEntry {
        UUID getId();

        String getFullName();

        String getImsReference();

        String getStatus();

        Integer getThreatLevel();

        String getRole();

        java.time.Instant getAddedAt();
    }

    long countByIdCaseId(UUID caseId);
}
