package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.PersonMedia;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Stored photographs and scanned identity documents.
 *
 * <p>Foundation stub — capture, signed-URL issuance and face matching are P11's.
 *
 * <p>Every read of a media object is a read of biometric or identity-document
 * data and must be audited by the caller. This repository returns metadata only;
 * it never touches image bytes, and no method here should ever be used to build
 * a public URL.
 */
@Repository
public interface PersonMediaRepository extends JpaRepository<PersonMedia, UUID> {

    List<PersonMedia> findBySuspectIdOrderByCapturedAtDesc(UUID suspectId);

    /** The image to show as "the" photograph. At most one exists per media type. */
    @Query(value = """
            select m.* from person_media m
            where m.suspect_id = :suspectId
              and m.media_type::text = cast(:mediaType as text)
              and m.is_primary = true
            limit 1
            """, nativeQuery = true)
    Optional<PersonMedia> findPrimary(@Param("suspectId") UUID suspectId,
                                      @Param("mediaType") String mediaType);

    /**
     * Existing copies of an identical file, by content hash. Used to avoid
     * storing the same photograph once per institution that uploads it.
     */
    List<PersonMedia> findBySha256(String sha256);

    /**
     * Face images the matcher may consider, restricted to the classifications
     * the caller is cleared to see. A face match must never surface a record the
     * caller could not have read directly.
     */
    @Query(value = """
            select m.* from person_media m
            where m.media_type::text = 'FACE'
              and (cast(:clearances as text) is null
                   or m.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
            order by m.captured_at desc, m.id
            """, nativeQuery = true)
    List<PersonMedia> findFaceCorpus(@Param("clearances") String clearances);
}
