package rw.gov.ims.repository;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.Suspect;

import java.util.List;
import java.util.UUID;

@Repository
public interface SuspectRepository extends JpaRepository<Suspect, UUID> {

    /**
     * The registry listing.
     *
     * <p>{@code allowedClearances} is not optional: a record classified above the
     * caller's clearance must not be listed at all. This went unenforced for a long
     * time, so every role saw every TOP_SECRET file.
     *
     * <p>The name filter covers full name, IMS reference and aliases, because the
     * search box offers all three. Matching only {@code full_name} meant the other
     * two could only ever be honoured by narrowing an already-fetched page in the
     * browser.
     */
    // Every optional parameter is cast explicitly. The datasource sets
    // `stringtype=unspecified` so enum writes work, which leaves Postgres unable to
    // infer a type for a bare `$n is null` — it fails the whole statement with
    // "could not determine data type of parameter $n" the moment a filter is omitted.
    @Query(value = """
            select * from suspects s
            where s.clearance_level::text in (:clearances)
              and (cast(:status as text) is null or s.status::text = cast(:status as text))
              and (cast(:institution as text) is null
                   or s.owning_institution::text = cast(:institution as text))
              and (cast(:clearanceLevel as text) is null
                   or s.clearance_level::text = cast(:clearanceLevel as text))
              and (
                    cast(:name as text) is null
                 or s.full_name ilike '%' || cast(:name as text) || '%'
                 or s.ims_reference ilike '%' || cast(:name as text) || '%'
                 or exists (
                      select 1 from unnest(coalesce(s.aliases, array[]::text[])) a
                      where a ilike '%' || cast(:name as text) || '%')
              )
            order by s.created_at desc
            """,
            countQuery = """
            select count(*) from suspects s
            where s.clearance_level::text in (:clearances)
              and (cast(:status as text) is null or s.status::text = cast(:status as text))
              and (cast(:institution as text) is null
                   or s.owning_institution::text = cast(:institution as text))
              and (cast(:clearanceLevel as text) is null
                   or s.clearance_level::text = cast(:clearanceLevel as text))
              and (
                    cast(:name as text) is null
                 or s.full_name ilike '%' || cast(:name as text) || '%'
                 or s.ims_reference ilike '%' || cast(:name as text) || '%'
                 or exists (
                      select 1 from unnest(coalesce(s.aliases, array[]::text[])) a
                      where a ilike '%' || cast(:name as text) || '%')
              )
            """,
            nativeQuery = true)
    Page<Suspect> search(@Param("clearances") List<String> clearances,
                         @Param("status") String status,
                         @Param("institution") String institution,
                         @Param("clearanceLevel") String clearanceLevel,
                         @Param("name") String name,
                         Pageable pageable);

    /**
     * National ID lookup.
     *
     * <p>Returns a list rather than an Optional deliberately: the index on
     * {@code national_id_hash} is not unique, and a single-row lookup that errors on
     * finding two rows gets read by callers as "no match" — which at a border post
     * means a wanted person walks through.
     */
    List<Suspect> findByNationalIdHash(String nationalIdHash);

    /** Exact, case-insensitive name match. Never a prefix — that would let a caller enumerate the registry. */
    List<Suspect> findByFullNameIgnoreCase(String fullName);

    List<Suspect> findByPassportNumber(String passportNumber);

    /**
     * Whether this person appears on any watchlist.
     *
     * <p>A count, not a row fetch: {@code watchlist_entries} has a composite primary key
     * and no {@code id} column. An earlier implementation selected {@code id} from it,
     * which made Postgres reject the whole statement — so a watchlist hit was never
     * detected at the border, silently, on every crossing.
     */
    @Query(value = "select count(*) from watchlist_entries w where w.suspect_id = :suspectId",
            nativeQuery = true)
    long countWatchlistEntries(@Param("suspectId") UUID suspectId);

    /**
     * Border document lookup: National ID hash or passport number.
     *
     * <p>Returns a list because {@code national_id_hash} carries a non-unique index. A
     * single-row lookup throws on finding two, and the caller reads that as "no match"
     * — which at a border post means a wanted person walks through.
     */
    @Query(value = """
            select * from suspects s
            where (s.national_id_hash = cast(:nidHash as text)
                or s.passport_number = cast(:docNumber as text))
              and s.status::text <> 'CLEARED'
            order by s.created_at desc
            """, nativeQuery = true)
    List<Suspect> findForBorderCheck(@Param("nidHash") String nidHash,
                                     @Param("docNumber") String docNumber);

    // ------------------------------------------------------------------
    // Clearance-scoped counters for the dashboard tiles
    //
    // An estate-wide total is itself a disclosure: an under-cleared officer who sees
    // "100 suspects" and can list 95 has learned that 5 classified files exist. Worse,
    // a counter that ticks the moment NISS opens a national-security file tells every
    // officer in the country when that happened.
    // ------------------------------------------------------------------

    @Query(value = """
            select count(*) from suspects s
            where (cast(:clearances as text) is null
                   or s.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
            """, nativeQuery = true)
    long countVisible(@Param("clearances") String clearances);

    @Query(value = """
            select count(*) from suspects s
            where s.status::text = cast(:status as text)
              and (cast(:clearances as text) is null
                   or s.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
            """, nativeQuery = true)
    long countVisibleByStatus(@Param("status") String status,
                              @Param("clearances") String clearances);

    long countByStatus(String status);

    long countByOwningInstitution(String institution);

    @Query("select count(s) from Suspect s where s.status in :statuses")
    long countByStatusIn(@Param("statuses") List<String> statuses);

    /**
     * Global search: name or reference, clearance-scoped, capped.
     *
     * <p>Ordered newest-first, not alphabetically. The cap means the ordering decides
     * <em>which</em> matches come back, not merely their sequence: a reference-prefix
     * query matches most of the registry, so sorting by name would silently return the
     * eight people whose names sort earliest and never show a record created today.
     */
    @Query(value = """
            select * from suspects s
            where s.clearance_level::text in (:clearances)
              and (s.full_name ilike '%' || cast(:q as text) || '%'
                or s.ims_reference ilike '%' || cast(:q as text) || '%')
            order by s.created_at desc
            limit :limit
            """, nativeQuery = true)
    List<Suspect> quickSearch(@Param("q") String q,
                              @Param("clearances") List<String> clearances,
                              @Param("limit") int limit);

    // ── Intelligence layer ──────────────────────────────────────────────────
    // No clearance predicate: the intel layer redacts per record rather than
    // filtering, so an investigator learns that a restricted record exists.

    @Query(value = "select * from suspects limit :max", nativeQuery = true)
    List<Suspect> loadRoster(@Param("max") int max);

    @Query(value = """
            select * from suspects
            where ims_reference ilike '%' || cast(:term as text) || '%'
            limit :limit
            """, nativeQuery = true)
    List<Suspect> findByImsReferenceLike(@Param("term") String term, @Param("limit") int limit);

    @Query(value = """
            select * from suspects
            where full_name ilike '%' || cast(:term as text) || '%'
            limit :limit
            """, nativeQuery = true)
    List<Suspect> findByFullNameLike(@Param("term") String term, @Param("limit") int limit);
}
