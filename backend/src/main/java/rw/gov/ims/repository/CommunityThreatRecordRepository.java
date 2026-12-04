package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.CommunityThreatRecord;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * The community threat register (mandate 2f).
 *
 * <p>Every optional parameter is cast explicitly. The JDBC URL carries
 * {@code stringtype=unspecified}, which is required for writes to Postgres enum
 * columns but leaves Postgres unable to type a bare {@code :param is null} —
 * omitting one filter then fails the whole query with
 * {@code 42P18 could not determine data type of parameter}.
 */
@Repository
public interface CommunityThreatRecordRepository extends JpaRepository<CommunityThreatRecord, UUID> {

    /**
     * Whether {@code community_register_migration.sql} has been applied.
     *
     * <p>A probe, not a try/catch around the insert. Once any statement fails inside a
     * Postgres transaction the whole transaction is poisoned, so catching the exception
     * would hide the failure without undoing it and the caller would then fail
     * somewhere unrelated. {@code to_regclass} answers the question without issuing a
     * statement that can fail.
     */
    @Query(value = "select to_regclass('public.community_threat_records') is not null",
            nativeQuery = true)
    boolean tableExists();

    /**
     * The record produced by one legacy event, if it has been migrated.
     *
     * <p>The dual-write path calls this before inserting so that re-filing is
     * idempotent even if the unique index were ever dropped.
     */
    Optional<CommunityThreatRecord> findByIntelligenceEventId(UUID intelligenceEventId);

    /** Everything the community channel holds on one person, for the 360° profile. */
    @Query(value = """
            select r.* from community_threat_records r
            where r.suspect_id = :suspectId
              and (cast(:clearances as text) is null
                   or r.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
            order by r.reported_at desc, r.id
            """, nativeQuery = true)
    List<CommunityThreatRecord> findForProfile(@Param("suspectId") UUID suspectId,
                                               @Param("clearances") String clearances);

    // ------------------------------------------------------------------
    // The register listing
    //
    // `reporter` and `clearances` are the two filters the CALLER CANNOT WIDEN:
    // the service passes the reporter its token permits (itself, for a village
    // leader; null for an institutional reader) and the clearances its token
    // permits, on top of whatever the client asked for. Filtering in SQL rather
    // than after the fetch is what stops the total disagreeing with the rows.
    // ------------------------------------------------------------------

    /**
     * Entities, not a projection. Spring Data refuses to project a native
     * {@code timestamptz} onto {@code OffsetDateTime} — and only when a row is
     * actually returned, so an empty register would look healthy while every
     * populated one 500s. Names are joined in a second, batched query.
     */
    @Query(value = """
            select r.* from community_threat_records r
            join suspects s on s.id = r.suspect_id
            where (cast(:reporter as uuid) is null or r.reporter_id = cast(:reporter as uuid))
              and (cast(:institution as text) is null
                   or r.institution::text = cast(:institution as text))
              and (cast(:statuses as text) is null
                   or r.status::text = any(string_to_array(cast(:statuses as text), ',')))
              and (cast(:clearances as text) is null
                   or r.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
              and (cast(:insecurityType as text) is null
                   or r.insecurity_type = cast(:insecurityType as text))
              and (cast(:escalatedOnly as boolean) is null
                   or cast(:escalatedOnly as boolean) = false
                   or r.escalated = true)
              and (cast(:district as text) is null or r.district = cast(:district as text))
              and (cast(:village as text) is null or r.village = cast(:village as text))
              and (cast(:from as text) is null
                   or r.reported_at >= cast(cast(:from as text) as timestamptz))
              and (cast(:to as text) is null
                   or r.reported_at < cast(cast(:to as text) as timestamptz))
              and (cast(:q as text) is null
                   or s.full_name ilike '%' || cast(:q as text) || '%'
                   or s.ims_reference ilike '%' || cast(:q as text) || '%'
                   or r.person_name ilike '%' || cast(:q as text) || '%'
                   or r.description ilike '%' || cast(:q as text) || '%')
            order by
              case when cast(:sort as text) = 'reported_at' and not cast(:asc as boolean)
                   then r.reported_at end desc nulls last,
              case when cast(:sort as text) = 'reported_at' and cast(:asc as boolean)
                   then r.reported_at end asc nulls last,
              case when cast(:sort as text) = 'created_at' and not cast(:asc as boolean)
                   then r.created_at end desc nulls last,
              case when cast(:sort as text) = 'created_at' and cast(:asc as boolean)
                   then r.created_at end asc nulls last,
              case when cast(:sort as text) = 'status' and not cast(:asc as boolean)
                   then r.status::text end desc nulls last,
              case when cast(:sort as text) = 'status' and cast(:asc as boolean)
                   then r.status::text end asc nulls last,
              -- Deterministic tiebreaker. Backfilled rows share a created_at to
              -- the microsecond, so without this a record can appear on two pages
              -- or on none as the caller walks the register.
              r.id
            limit :limit offset :offset
            """, nativeQuery = true)
    List<CommunityThreatRecord> search(@Param("reporter") String reporter,
                                       @Param("institution") String institution,
                                       @Param("statuses") String statuses,
                                       @Param("clearances") String clearances,
                                       @Param("insecurityType") String insecurityType,
                                       @Param("escalatedOnly") Boolean escalatedOnly,
                                       @Param("district") String district,
                                       @Param("village") String village,
                                       @Param("from") String from,
                                       @Param("to") String to,
                                       @Param("q") String q,
                                       @Param("sort") String sort,
                                       @Param("asc") boolean asc,
                                       @Param("limit") int limit,
                                       @Param("offset") int offset);

    /** Same predicates as {@link #search}; the two must be edited together. */
    @Query(value = """
            select count(*) from community_threat_records r
            join suspects s on s.id = r.suspect_id
            where (cast(:reporter as uuid) is null or r.reporter_id = cast(:reporter as uuid))
              and (cast(:institution as text) is null
                   or r.institution::text = cast(:institution as text))
              and (cast(:statuses as text) is null
                   or r.status::text = any(string_to_array(cast(:statuses as text), ',')))
              and (cast(:clearances as text) is null
                   or r.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
              and (cast(:insecurityType as text) is null
                   or r.insecurity_type = cast(:insecurityType as text))
              and (cast(:escalatedOnly as boolean) is null
                   or cast(:escalatedOnly as boolean) = false
                   or r.escalated = true)
              and (cast(:district as text) is null or r.district = cast(:district as text))
              and (cast(:village as text) is null or r.village = cast(:village as text))
              and (cast(:from as text) is null
                   or r.reported_at >= cast(cast(:from as text) as timestamptz))
              and (cast(:to as text) is null
                   or r.reported_at < cast(cast(:to as text) as timestamptz))
              and (cast(:q as text) is null
                   or s.full_name ilike '%' || cast(:q as text) || '%'
                   or s.ims_reference ilike '%' || cast(:q as text) || '%'
                   or r.person_name ilike '%' || cast(:q as text) || '%'
                   or r.description ilike '%' || cast(:q as text) || '%')
            """, nativeQuery = true)
    long countMatching(@Param("reporter") String reporter,
                       @Param("institution") String institution,
                       @Param("statuses") String statuses,
                       @Param("clearances") String clearances,
                       @Param("insecurityType") String insecurityType,
                       @Param("escalatedOnly") Boolean escalatedOnly,
                       @Param("district") String district,
                       @Param("village") String village,
                       @Param("from") String from,
                       @Param("to") String to,
                       @Param("q") String q);

    /**
     * Dashboard tiles, counted in SQL under the same scope as the listing, so
     * the tiles cannot disclose a record the list hides.
     */
    @Query(value = """
            select
              count(*)                                                        as total_count,
              count(*) filter (where r.status::text = 'REPORTED')             as open_count,
              count(*) filter (where r.escalated)                             as escalated_count,
              count(*) filter (where r.matched_existing_record)               as known_subject_count,
              count(distinct r.suspect_id)                                    as person_count,
              count(*) filter (where r.reported_at >= now() - interval '30 days') as last_30_days
            from community_threat_records r
            where (cast(:reporter as uuid) is null or r.reporter_id = cast(:reporter as uuid))
              and (cast(:clearances as text) is null
                   or r.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
              and (cast(:village as text) is null or r.village = cast(:village as text))
            """, nativeQuery = true)
    Map<String, Object> stats(@Param("reporter") String reporter,
                              @Param("clearances") String clearances,
                              @Param("village") String village);

    /** The insecurity categories actually present, for the filter dropdown. */
    @Query(value = """
            select distinct r.insecurity_type from community_threat_records r
            where (cast(:reporter as uuid) is null or r.reporter_id = cast(:reporter as uuid))
              and (cast(:clearances as text) is null
                   or r.clearance_level::text = any(string_to_array(cast(:clearances as text), ',')))
            order by 1
            """, nativeQuery = true)
    List<String> distinctInsecurityTypes(@Param("reporter") String reporter,
                                         @Param("clearances") String clearances);

    // ------------------------------------------------------------------
    // Own-area register (mandate 2f)
    // ------------------------------------------------------------------

    /**
     * The villages this reporter has actually filed in.
     *
     * <p>Used to derive an area for a village leader whose {@code users.area_*}
     * columns have never been set. NULL area must never widen to "no filter" —
     * that would show one leader the whole country — so an unassigned leader
     * with no reports resolves to an empty area and an empty register.
     */
    @Query(value = """
            select distinct r.village from community_threat_records r
            where r.reporter_id = :reporterId and r.village is not null
            """, nativeQuery = true)
    List<String> villagesReportedIn(@Param("reporterId") UUID reporterId);

    /**
     * Who in this village the community channel has recorded — status only.
     *
     * <p>Deliberately NOT "every registry person resident in this village". The
     * screening endpoint is non-enumerable by design, and a list of everyone the
     * institutions hold a file on, sliced by village, would be exactly the
     * enumeration oracle that design exists to prevent. The population here is
     * bounded to people the community channel itself put on the register, which
     * is what a village leader already knows about, assembled in one place.
     *
     * <p>No institution, no case, no clearance, no report content: name, status,
     * threat level, how many reports name them, and whether they carry an
     * adverse record elsewhere.
     */
    @Query(value = """
            select
              s.id                          as suspect_id,
              s.full_name                   as full_name,
              s.status::text                as status,
              s.threat_level                as threat_level,
              count(*)                      as report_count,
              max(r.reported_at)            as last_reported_at,
              bool_or(r.escalated)          as flagged
            from community_threat_records r
            join suspects s on s.id = r.suspect_id
            where r.village = any(string_to_array(cast(:villages as text), '|'))
            group by s.id, s.full_name, s.status, s.threat_level
            order by max(r.reported_at) desc, s.id
            limit :limit
            """, nativeQuery = true)
    List<VillageRegisterRow> villageRegister(@Param("villages") String villages,
                                             @Param("limit") int limit);

    /**
     * {@code Instant}, never {@code OffsetDateTime}: Spring Data refuses that
     * conversion on a native projection, and only once a row is actually
     * returned — an empty village would look healthy while every populated one
     * 500s.
     */
    interface VillageRegisterRow {
        UUID getSuspectId();

        String getFullName();

        String getStatus();

        Integer getThreatLevel();

        long getReportCount();

        java.time.Instant getLastReportedAt();

        boolean getFlagged();
    }

    // ------------------------------------------------------------------
    // Escalation (mandate 2f)
    // ------------------------------------------------------------------

    /**
     * Which kinds of adverse record the reported person already carries.
     *
     * <p>Kinds ONLY — no reference, no institution, no date, no charge. A
     * community report is UNCLASSIFIED so that the RNP and RIB officers who act
     * on it can read it; storing "deserted from NISS on 3 March" on that row
     * would declassify the desertion, and the alert built from it would carry
     * the leak to every recipient. The receiving officer looks the person up
     * under their own clearance, which is where the detail belongs.
     *
     * <p>Convocation non-compliance is derived here rather than read from a
     * materialised flag, exactly as the convocation surfaces derive it: a
     * scheduler that stopped running would silently clear every outstanding
     * summons in the country.
     */
    @Query(value = """
            select distinct kind from (
              select 'WARRANT' as kind
                from warrants w
               where w.suspect_id = :suspectId
                 and w.active = true
                 and (w.expires_at is null or w.expires_at > now())
              union all
              select 'DESERTION'
                from service_desertions d
               where d.suspect_id = :suspectId
                 and d.status::text = 'DESERTED'
              union all
              select 'CONVOCATION_NONCOMPLIANCE'
                from convocation_records c
               where c.suspect_id = :suspectId
                 and (c.status::text = 'NON_COMPLIANT'
                      or (c.status::text = 'ISSUED' and c.report_by < current_date))
              union all
              select 'TRANSIT'
                from transit_records t
               where t.suspect_id = :suspectId
                 and t.status::text in ('PLANNED', 'IN_TRANSIT')
            ) flags
            order by 1
            """, nativeQuery = true)
    List<String> adverseRecordKinds(@Param("suspectId") UUID suspectId);

    // ------------------------------------------------------------------
    // P13 feature extraction
    // ------------------------------------------------------------------

    /**
     * Community reports as a labelled signal source for the P13 feature set.
     *
     * <p>{@code signal_source} is selected rather than assumed: a model trained
     * on community reports and institutional records mixed together cannot be
     * told which of the two it learned from, and the community channel's
     * precision profile is not the same as an investigator's.
     *
     * <p>Identity is a subject key, never a name — feature rows leave the
     * service boundary and must not carry the person with them.
     */
    @Query(value = """
            select
              r.suspect_id            as suspect_id,
              r.signal_source         as signal_source,
              r.insecurity_type       as insecurity_type,
              r.district              as district,
              r.village               as village,
              r.matched_existing_record as matched_existing,
              r.escalated             as escalated,
              r.status::text          as status,
              r.reported_at           as reported_at
            from community_threat_records r
            where r.reported_at >= cast(cast(:since as text) as timestamptz)
            order by r.reported_at, r.id
            """, nativeQuery = true)
    List<SignalRow> featureSignals(@Param("since") String since);

    interface SignalRow {
        UUID getSuspectId();

        String getSignalSource();

        String getInsecurityType();

        String getDistrict();

        String getVillage();

        boolean getMatchedExisting();

        boolean getEscalated();

        String getStatus();

        java.time.Instant getReportedAt();
    }
}
