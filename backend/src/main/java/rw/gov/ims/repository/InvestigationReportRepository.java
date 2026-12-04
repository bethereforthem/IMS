package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.InvestigationReport;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface InvestigationReportRepository extends JpaRepository<InvestigationReport, UUID> {

    /** At most one per case — the table carries {@code UNIQUE (case_id)}. */
    Optional<InvestigationReport> findByCaseId(UUID caseId);

    boolean existsByCaseId(UUID caseId);

    /**
     * The corpus the intelligence source index is built from.
     *
     * <p>Joined to {@code cases} because the report itself carries no reference,
     * institution or classification, and the index needs all three to make an access
     * decision without a second round trip per report. Bounded by {@code max} so one
     * rebuild can never scan an unbounded table.
     *
     * <p><strong>{@code report_data::text} is not cosmetic — do not drop the cast.</strong>
     * Read as {@code jsonb}, this column moves across the pooled connection at roughly
     * 14 KB/s: 1.16 MB over 46 rows measured at 94 seconds, against 8.9 seconds for the
     * same rows and the same bytes cast to text, and 10.6 seconds for the query with the
     * column omitted entirely. The cost is therefore all in the jsonb transfer and none
     * of it in the query, the join or the volume. The index parses this into a
     * {@code JsonNode} the moment it arrives, so text is what it wanted regardless — the
     * cast asks Postgres for the serialisation the caller was going to produce anyway.
     */
    @org.springframework.data.jpa.repository.Query(value = """
            select r.id            as reportId,
                   r.case_id       as caseId,
                   r.report_data::text as reportData,
                   r.status        as status,
                   r.created_at    as createdAt,
                   r.updated_at    as updatedAt,
                   r.submitted_at  as submittedAt,
                   c.case_reference as caseReference,
                   c.title          as caseTitle,
                   c.lead_institution::text as institution,
                   c.clearance_level::text  as classification
            from investigation_reports r
            left join cases c on c.id = r.case_id
            order by r.updated_at desc
            limit :max
            """, nativeQuery = true)
    List<IndexedReportRow> loadForIndex(
            @org.springframework.data.repository.query.Param("max") int max);

    interface IndexedReportRow {
        UUID getReportId();

        UUID getCaseId();

        /** Raw JSONB. Read as a string and parsed once, in the index builder. */
        String getReportData();

        String getStatus();

        java.time.Instant getCreatedAt();

        java.time.Instant getUpdatedAt();

        java.time.Instant getSubmittedAt();

        String getCaseReference();

        String getCaseTitle();

        String getInstitution();

        String getClassification();
    }
}
