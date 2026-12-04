package rw.gov.ims.repository;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.Warrant;

import java.util.List;
import java.util.UUID;

@Repository
public interface WarrantRepository extends JpaRepository<Warrant, UUID> {

    /**
     * The warrant listing, newest first.
     *
     * <p>{@code active} is a tri-state here: absent means "either", which is why it is
     * a {@link Boolean} rather than a primitive — the previous implementation only
     * applied the filter when the query parameter was present at all, so dropping the
     * distinction would silently hide every revoked warrant from the register.
     */
    // Optional parameters are cast explicitly — see SuspectRepository for why
    // `stringtype=unspecified` makes a bare `:param is null` untypable.
    /**
     * <p><b>Clearance.</b> A warrant names its subject — {@code WarrantResponse} carries
     * the person's full name and IMS reference — so a warrant against a classified
     * registry record discloses that record. The subject's {@code clearance_level} is
     * therefore joined and filtered here, in SQL, and the count query carries the same
     * predicate: filtering the rows but not the total would tell an under-cleared caller
     * exactly how many files they cannot see.
     *
     * <p>{@code clearances} is null for a caller who may reach above their own clearance
     * ({@code suspects:classify}), and a comma-joined list otherwise — joined rather than
     * bound as an array because {@code stringtype=unspecified} does not extend to arrays.
     */
    @Query(value = """
            select w.* from warrants w
            join suspects s on s.id = w.suspect_id
            where (cast(:active as boolean) is null or w.active = cast(:active as boolean))
              and (cast(:priority as text) is null or w.priority::text = cast(:priority as text))
              and (cast(:suspectId as uuid) is null or w.suspect_id = cast(:suspectId as uuid))
              and (cast(:clearances as text) is null
                   or s.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
            order by w.issued_at desc, w.id
            """,
            countQuery = """
            select count(*) from warrants w
            join suspects s on s.id = w.suspect_id
            where (cast(:active as boolean) is null or w.active = cast(:active as boolean))
              and (cast(:priority as text) is null or w.priority::text = cast(:priority as text))
              and (cast(:suspectId as uuid) is null or w.suspect_id = cast(:suspectId as uuid))
              and (cast(:clearances as text) is null
                   or s.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
            """,
            nativeQuery = true)
    Page<Warrant> search(@Param("active") Boolean active,
                         @Param("priority") String priority,
                         @Param("suspectId") UUID suspectId,
                         @Param("clearances") String clearances,
                         Pageable pageable);

    /** Clearance-filtered by the subject, for the same reason as {@link #search}. */
    @Query(value = """
            select w.* from warrants w
            join suspects s on s.id = w.suspect_id
            where w.suspect_id = :suspectId
              and (cast(:clearances as text) is null
                   or s.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
            order by w.issued_at desc, w.id
            """, nativeQuery = true)
    List<Warrant> findForSubject(@Param("suspectId") UUID suspectId,
                                 @Param("clearances") String clearances);

    List<Warrant> findBySuspectIdOrderByIssuedAtDesc(UUID suspectId);

    List<Warrant> findBySuspectIdInAndActiveTrue(List<UUID> suspectIds);

    /** Active warrants whose subject the caller may see. Same reasoning as {@link #search}. */
    @Query(value = """
            select count(*) from warrants w
            join suspects s on s.id = w.suspect_id
            where w.active = true
              and (cast(:clearances as text) is null
                   or s.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
            """, nativeQuery = true)
    long countVisibleActive(@Param("clearances") String clearances);

    long countByActiveTrue();
}
