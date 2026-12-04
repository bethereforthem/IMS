package rw.gov.ims.repository;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.CorrectionsRecord;

import java.util.List;
import java.util.UUID;

@Repository
public interface CorrectionsRecordRepository extends JpaRepository<CorrectionsRecord, UUID> {

    /**
     * The custody register.
     *
     * <p>The {@code q} search reaches through to the joined registry row, so it is an
     * inner join against {@code suspects} — filtering an outer join would narrow the
     * joined columns while leaving every parent row in the result.
     */
    // Optional parameters cast explicitly; see SuspectRepository for why
    // `stringtype=unspecified` makes a bare `:param is null` untypable.
    @Query(value = """
            select c.* from corrections_records c
            join suspects s on s.id = c.suspect_id
            where (cast(:statuses as text) is null
                   or c.custody_status::text = any(string_to_array(cast(:statuses as text), ',')))
              and (cast(:facility as text) is null
                   or c.facility_name ilike '%' || cast(:facility as text) || '%')
              and (cast(:threatLevel as int) is null or c.threat_level = cast(:threatLevel as int))
              and (cast(:q as text) is null
                   or s.full_name ilike '%' || cast(:q as text) || '%'
                   or s.ims_reference ilike '%' || cast(:q as text) || '%')
            order by
              case when cast(:sort as text) = 'created_at'     and not cast(:asc as boolean) then c.created_at         end desc nulls last,
              case when cast(:sort as text) = 'created_at'     and     cast(:asc as boolean) then c.created_at         end asc  nulls last,
              case when cast(:sort as text) = 'intake_date'    and not cast(:asc as boolean) then c.intake_date        end desc nulls last,
              case when cast(:sort as text) = 'intake_date'    and     cast(:asc as boolean) then c.intake_date        end asc  nulls last,
              case when cast(:sort as text) = 'next_review'    and not cast(:asc as boolean) then c.next_review        end desc nulls last,
              case when cast(:sort as text) = 'next_review'    and     cast(:asc as boolean) then c.next_review        end asc  nulls last,
              case when cast(:sort as text) = 'threat_level'   and not cast(:asc as boolean) then c.threat_level       end desc nulls last,
              case when cast(:sort as text) = 'threat_level'   and     cast(:asc as boolean) then c.threat_level       end asc  nulls last,
              case when cast(:sort as text) = 'facility_name'  and not cast(:asc as boolean) then c.facility_name      end desc nulls last,
              case when cast(:sort as text) = 'facility_name'  and     cast(:asc as boolean) then c.facility_name      end asc  nulls last,
              case when cast(:sort as text) = 'custody_status' and not cast(:asc as boolean) then c.custody_status::text end desc nulls last,
              case when cast(:sort as text) = 'custody_status' and     cast(:asc as boolean) then c.custody_status::text end asc  nulls last,
              case when cast(:sort as text) = 'sentence_years' and not cast(:asc as boolean) then c.sentence_years     end desc nulls last,
              case when cast(:sort as text) = 'sentence_years' and     cast(:asc as boolean) then c.sentence_years     end asc  nulls last,
              case when cast(:sort as text) = 'release_date'   and not cast(:asc as boolean) then c.release_date       end desc nulls last,
              case when cast(:sort as text) = 'release_date'   and     cast(:asc as boolean) then c.release_date       end asc  nulls last,
              -- Deterministic tiebreaker. Without it rows sharing a created_at come back
              -- in whatever order the scan produced, so a row can appear on two pages or
              -- on none as the caller walks the register. Bulk-seeded records share
              -- timestamps to the microsecond, so ties are the norm here, not the corner
              -- case.
              c.id
            """,
            countQuery = """
            select count(*) from corrections_records c
            join suspects s on s.id = c.suspect_id
            where (cast(:statuses as text) is null
                   or c.custody_status::text = any(string_to_array(cast(:statuses as text), ',')))
              and (cast(:facility as text) is null
                   or c.facility_name ilike '%' || cast(:facility as text) || '%')
              and (cast(:threatLevel as int) is null or c.threat_level = cast(:threatLevel as int))
              and (cast(:q as text) is null
                   or s.full_name ilike '%' || cast(:q as text) || '%'
                   or s.ims_reference ilike '%' || cast(:q as text) || '%')
            """,
            nativeQuery = true)
    Page<CorrectionsRecord> search(@Param("statuses") String statuses,
                                   @Param("facility") String facility,
                                   @Param("threatLevel") Integer threatLevel,
                                   @Param("q") String q,
                                   @Param("sort") String sort,
                                   @Param("asc") boolean ascending,
                                   Pageable pageable);

    List<CorrectionsRecord> findBySuspectIdOrderByIntakeDateDesc(UUID suspectId);

    long countByCustodyStatus(String status);

    @Query("select count(c) from CorrectionsRecord c where c.custodyStatus in :statuses")
    long countByCustodyStatusIn(@Param("statuses") List<String> statuses);

    /**
     * Only the columns the aggregates need.
     *
     * <p>The wide row carries a free-text offence description and notes; transferring
     * those for a count would move far more data than the numbers require.
     */
    @Query(value = """
            select c.custody_status::text as custodyStatus,
                   c.facility_name        as facilityName,
                   c.threat_level         as threatLevel,
                   c.intake_date          as intakeDate,
                   c.next_review          as nextReview,
                   c.release_date         as releaseDate,
                   c.actual_release_at    as actualReleaseAt,
                   c.sentence_years       as sentenceYears
            from corrections_records c
            """, nativeQuery = true)
    List<StatsRow> statsRows();

    /**
     * Projection for {@link #statsRows()}.
     *
     * <p>Timestamps are {@link java.time.Instant} and dates {@link java.time.LocalDate}:
     * a native query hands the driver's own temporal types to the projection and Spring
     * Data will not convert an Instant to an OffsetDateTime — and it only fails once a
     * row is actually returned, so the wrong declaration looks healthy on an empty table.
     */
    interface StatsRow {
        String getCustodyStatus();

        String getFacilityName();

        Integer getThreatLevel();

        java.time.Instant getIntakeDate();

        java.time.LocalDate getNextReview();

        java.time.LocalDate getReleaseDate();

        java.time.Instant getActualReleaseAt();

        Integer getSentenceYears();
    }

    /** The whole register with its subjects, for assembling the custody events feed. */
    @Query(value = """
            select c.id                 as id,
                   c.facility_name      as facilityName,
                   c.cell_block         as cellBlock,
                   c.custody_status::text as custodyStatus,
                   c.intake_date        as intakeDate,
                   c.next_review        as nextReview,
                   c.release_date       as releaseDate,
                   c.actual_release_at  as actualReleaseAt,
                   s.full_name          as fullName,
                   s.ims_reference      as imsReference
            from corrections_records c
            left join suspects s on s.id = c.suspect_id
            """, nativeQuery = true)
    List<EventRow> eventRows();

    /** Projection for {@link #eventRows()}. Same temporal-type rule as above. */
    interface EventRow {
        UUID getId();

        String getFacilityName();

        String getCellBlock();

        String getCustodyStatus();

        java.time.Instant getIntakeDate();

        java.time.LocalDate getNextReview();

        java.time.LocalDate getReleaseDate();

        java.time.Instant getActualReleaseAt();

        String getFullName();

        String getImsReference();
    }

    // ── Intelligence layer ──────────────────────────────────────────────────

    List<CorrectionsRecord> findByCaseId(UUID caseId);

    @Query(value = """
            select * from corrections_records
            where facility_name ilike '%' || cast(:name as text) || '%'
            order by intake_date desc nulls last
            limit :limit
            """, nativeQuery = true)
    List<CorrectionsRecord> findByFacilityName(@Param("name") String name, @Param("limit") int limit);
}
