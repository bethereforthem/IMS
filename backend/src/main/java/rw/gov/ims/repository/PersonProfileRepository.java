package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import rw.gov.ims.domain.PersonProfile;

import java.util.List;
import java.util.UUID;

/**
 * Civil profiles keyed 1:1 to a registry person.
 *
 * <p>{@code person_profiles} is created by a migration that may not have been applied
 * yet. Callers must tolerate {@code 42P01} rather than failing the request — the
 * intelligence layer degrades to registry-only identity when the table is absent, which
 * is a smaller loss than a 500 in the middle of an investigation.
 */
public interface PersonProfileRepository extends JpaRepository<PersonProfile, UUID> {

    @Query(value = "select * from person_profiles limit :max", nativeQuery = true)
    List<PersonProfile> loadRoster(@Param("max") int max);

    /**
     * Registry people reachable by a telephone number.
     *
     * <p>Digits are compared with punctuation stripped from both sides: officers write
     * a number as "0788 123 456", "+250788123456" or "0788-123-456", and an exact
     * string match would find the same person only if two officers happened to type it
     * identically.
     *
     * <p>Suffix match on the last nine digits, because the national prefix is written
     * inconsistently — 0788… and +250788… are the same subscriber. Nine digits is long
     * enough that the match is not a fishing expedition; a shorter fragment is refused
     * by the caller before it reaches here.
     */
    @Query(value = """
            select p.* from person_profiles p
            where p.telephone is not null
              and regexp_replace(p.telephone, '\\D', '', 'g')
                  like '%' || cast(:digits as text)
            limit :max
            """, nativeQuery = true)
    List<PersonProfile> findByTelephoneDigits(@Param("digits") String digits,
                                              @Param("max") int max);
}
