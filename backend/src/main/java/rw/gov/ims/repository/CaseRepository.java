package rw.gov.ims.repository;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.Case;

import java.util.List;
import java.util.UUID;

@Repository
public interface CaseRepository extends JpaRepository<Case, UUID> {

    /**
     * The case listing.
     *
     * <p>{@code clearances} is not optional — a case classified above the caller's
     * clearance must not be listed or counted, exactly as for the registry.
     *
     * <p>{@code sort} is interpolated into the ORDER BY rather than bound, so the
     * caller-supplied value must be checked against an allow-list before it reaches
     * here. {@code CaseService} does that; do not call this with unvalidated input.
     */
    // Every optional parameter is cast explicitly: the datasource sets
    // `stringtype=unspecified` so enum writes work, which leaves Postgres unable to
    // infer a type for a bare `$n is null` and fails the whole statement with
    // "could not determine data type of parameter $n" the moment a filter is omitted.
    @Query(value = """
            select * from cases c
            where c.clearance_level::text in (:clearances)
              and (cast(:statuses as text) is null
                   or c.status::text = any(string_to_array(cast(:statuses as text), ',')))
              and (cast(:clearanceLevel as text) is null
                   or c.clearance_level::text = cast(:clearanceLevel as text))
              and (cast(:category as text) is null or c.category = cast(:category as text))
              and (cast(:institution as text) is null
                   or c.lead_institution::text = cast(:institution as text))
              and (cast(:scopeInstitution as text) is null
                   or c.lead_institution::text = cast(:scopeInstitution as text))
              and (cast(:leadOfficerId as uuid) is null
                   or c.lead_officer_id = cast(:leadOfficerId as uuid))
              and (
                    cast(:q as text) is null
                 or c.title ilike '%' || cast(:q as text) || '%'
                 or c.case_reference ilike '%' || cast(:q as text) || '%'
                 or c.summary ilike '%' || cast(:q as text) || '%'
              )
            order by
              case when cast(:sort as text) = 'created_at'     and not cast(:asc as boolean) then c.created_at     end desc nulls last,
              case when cast(:sort as text) = 'created_at'     and     cast(:asc as boolean) then c.created_at     end asc  nulls last,
              case when cast(:sort as text) = 'updated_at'     and not cast(:asc as boolean) then c.updated_at     end desc nulls last,
              case when cast(:sort as text) = 'updated_at'     and     cast(:asc as boolean) then c.updated_at     end asc  nulls last,
              case when cast(:sort as text) = 'incident_date'  and not cast(:asc as boolean) then c.incident_date  end desc nulls last,
              case when cast(:sort as text) = 'incident_date'  and     cast(:asc as boolean) then c.incident_date  end asc  nulls last,
              case when cast(:sort as text) = 'title'          and not cast(:asc as boolean) then c.title          end desc nulls last,
              case when cast(:sort as text) = 'title'          and     cast(:asc as boolean) then c.title          end asc  nulls last,
              case when cast(:sort as text) = 'status'         and not cast(:asc as boolean) then c.status::text   end desc nulls last,
              case when cast(:sort as text) = 'status'         and     cast(:asc as boolean) then c.status::text   end asc  nulls last,
              case when cast(:sort as text) = 'case_reference' and not cast(:asc as boolean) then c.case_reference end desc nulls last,
              case when cast(:sort as text) = 'case_reference' and     cast(:asc as boolean) then c.case_reference end asc  nulls last,
              -- Deterministic tiebreaker, so rows sharing a sort value cannot shuffle
              -- between pages as the caller walks the list.
              c.id
            """,
            countQuery = """
            select count(*) from cases c
            where c.clearance_level::text in (:clearances)
              and (cast(:statuses as text) is null
                   or c.status::text = any(string_to_array(cast(:statuses as text), ',')))
              and (cast(:clearanceLevel as text) is null
                   or c.clearance_level::text = cast(:clearanceLevel as text))
              and (cast(:category as text) is null or c.category = cast(:category as text))
              and (cast(:institution as text) is null
                   or c.lead_institution::text = cast(:institution as text))
              and (cast(:scopeInstitution as text) is null
                   or c.lead_institution::text = cast(:scopeInstitution as text))
              and (cast(:leadOfficerId as uuid) is null
                   or c.lead_officer_id = cast(:leadOfficerId as uuid))
              and (
                    cast(:q as text) is null
                 or c.title ilike '%' || cast(:q as text) || '%'
                 or c.case_reference ilike '%' || cast(:q as text) || '%'
                 or c.summary ilike '%' || cast(:q as text) || '%'
              )
            """,
            nativeQuery = true)
    Page<Case> search(@Param("clearances") List<String> clearances,
                      @Param("statuses") String statuses,
                      @Param("clearanceLevel") String clearanceLevel,
                      @Param("category") String category,
                      @Param("institution") String institution,
                      @Param("scopeInstitution") String scopeInstitution,
                      @Param("leadOfficerId") UUID leadOfficerId,
                      @Param("q") String q,
                      @Param("sort") String sort,
                      @Param("asc") boolean ascending,
                      Pageable pageable);

    /**
     * How many references already exist for this institution and year.
     *
     * <p>Drives the sequence in a new {@code case_reference}. It is inherently racy —
     * two creates in the same second read the same count — so the caller must be able
     * to recover from the UNIQUE violation that follows.
     */
    @Query(value = "select count(*) from cases where case_reference like :prefix || '%'",
            nativeQuery = true)
    long countByReferencePrefix(@Param("prefix") String prefix);

    boolean existsByCaseReference(String caseReference);

    long countByStatus(String status);

    long countByLeadInstitution(String institution);

    /**
     * Open cases per lead officer, for the team roster's workload column.
     *
     * <p>Cases with no lead officer are excluded here but still counted by
     * {@link #countOpenCases}: an unassigned case is real work the institution owns, it
     * just cannot be attributed to anyone. Deriving the institution total by summing
     * this projection would quietly under-report it.
     */
    @Query(value = """
            select c.lead_officer_id as officerId, count(*) as caseCount
            from cases c
            where c.lead_institution::text = :institution
              and c.status::text in (:statuses)
              and c.lead_officer_id is not null
            group by c.lead_officer_id
            """, nativeQuery = true)
    List<OfficerCaseload> openCaseCountsByOfficer(@Param("institution") String institution,
                                                  @Param("statuses") List<String> statuses);

    interface OfficerCaseload {
        UUID getOfficerId();

        long getCaseCount();
    }

    /** Every open case the institution owns, assigned or not. */
    @Query(value = """
            select count(*) from cases c
            where c.lead_institution::text = :institution
              and c.status::text in (:statuses)
            """, nativeQuery = true)
    long countOpenCases(@Param("institution") String institution,
                        @Param("statuses") List<String> statuses);

    /** Global search: title or reference, clearance-scoped, capped. */
    @Query(value = """
            select * from cases c
            where c.clearance_level::text in (:clearances)
              and (cast(:scopeInstitution as text) is null
                   or c.lead_institution::text = cast(:scopeInstitution as text))
              and (c.title ilike '%' || cast(:q as text) || '%'
                or c.case_reference ilike '%' || cast(:q as text) || '%')
            order by c.created_at desc
            limit :limit
            """, nativeQuery = true)
    List<Case> quickSearch(@Param("q") String q,
                           @Param("clearances") List<String> clearances,
                           @Param("scopeInstitution") String scopeInstitution,
                           @Param("limit") int limit);

    // ── Intelligence layer ──────────────────────────────────────────────────
    // These deliberately apply no clearance or institution predicate: the intel
    // layer decides per record whether to emit content or a restricted stub, and
    // filtering here would hide the existence of a cross-institution link rather
    // than withholding its detail (spec §12).

    @Query(value = """
            select * from cases
            where lead_officer_id = :officerId
            order by incident_date desc nulls last
            limit :limit
            """, nativeQuery = true)
    List<Case> findByLeadOfficer(@Param("officerId") UUID officerId, @Param("limit") int limit);

    @Query(value = """
            select * from cases
            where lead_institution::text = cast(:institution as text)
            order by incident_date desc nulls last
            limit :limit
            """, nativeQuery = true)
    List<Case> findByLeadInstitution(@Param("institution") String institution,
                                     @Param("limit") int limit);

    @Query(value = """
            select * from cases
            where location_name ilike '%' || cast(:term as text) || '%'
              and (cast(:scopeInstitution as text) is null
                   or lead_institution::text = cast(:scopeInstitution as text))
            limit :limit
            """, nativeQuery = true)
    List<Case> findByLocationName(@Param("term") String term,
                                  @Param("scopeInstitution") String scopeInstitution,
                                  @Param("limit") int limit);

    @Query(value = """
            select * from cases
            where case_reference ilike '%' || cast(:term as text) || '%'
            limit :limit
            """, nativeQuery = true)
    List<Case> findByCaseReferenceLike(@Param("term") String term, @Param("limit") int limit);

    @Query(value = """
            select * from cases
            where title ilike '%' || cast(:term as text) || '%'
               or location_name ilike '%' || cast(:term as text) || '%'
               or category::text ilike '%' || cast(:term as text) || '%'
            order by incident_date desc nulls last
            limit :limit
            """, nativeQuery = true)
    List<Case> findByFreeText(@Param("term") String term, @Param("limit") int limit);

    @Query(value = """
            select * from cases
            where incident_date >= cast(:from as date)
              and incident_date <= cast(:to as date)
            order by incident_date desc
            limit :limit
            """, nativeQuery = true)
    List<Case> findByIncidentDateBetween(@Param("from") String from,
                                         @Param("to") String to,
                                         @Param("limit") int limit);

    /**
     * The officer roster of a case. {@code case_officers} has a composite primary key
     * and no surrogate id, so it is read as a projection rather than mapped as an
     * entity that nothing else needs.
     */
    @Query(value = """
            select officer_id as officerId, role as role, assigned_at as assignedAt
            from case_officers
            where case_id = :caseId
            limit :limit
            """, nativeQuery = true)
    List<CaseOfficerRow> findCaseOfficers(@Param("caseId") UUID caseId, @Param("limit") int limit);

    interface CaseOfficerRow {
        UUID getOfficerId();

        String getRole();

        java.time.Instant getAssignedAt();
    }
}
