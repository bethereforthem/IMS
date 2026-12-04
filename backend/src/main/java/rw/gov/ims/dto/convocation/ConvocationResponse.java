package rw.gov.ims.dto.convocation;

import com.fasterxml.jackson.annotation.JsonProperty;
import rw.gov.ims.domain.ConvocationRecord;
import rw.gov.ims.domain.Suspect;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;

/** One summons and what became of it. */
public record ConvocationResponse(
        UUID id,
        @JsonProperty("suspect_id") UUID suspectId,
        @JsonProperty("suspect_name") String suspectName,
        @JsonProperty("ims_reference") String imsReference,
        String institution,
        @JsonProperty("issuing_office") String issuingOffice,
        @JsonProperty("convocation_reference") String convocationReference,
        @JsonProperty("issued_at") OffsetDateTime issuedAt,
        @JsonProperty("report_by") LocalDate reportBy,
        @JsonProperty("delivery_method") String deliveryMethod,
        @JsonProperty("service_proof") String serviceProof,
        @JsonProperty("subject_matter") String subjectMatter,
        String status,
        @JsonProperty("appeared_at") OffsetDateTime appearedAt,
        @JsonProperty("case_id") UUID caseId,
        @JsonProperty("clearance_level") String clearanceLevel,
        String province,
        String district,
        String sector,
        @JsonProperty("recorded_by") UUID recordedBy,
        @JsonProperty("created_at") OffsetDateTime createdAt,
        @JsonProperty("updated_at") OffsetDateTime updatedAt,

        /**
         * Derived, never stored.
         *
         * <p>A materialised flag would need a scheduler to keep it true, and a
         * scheduler that stopped running would silently clear every outstanding
         * summons in the country — the failure would look like good news on the
         * dashboard.
         */
        @JsonProperty("is_overdue") boolean overdue,
        @JsonProperty("days_overdue") Long daysOverdue,

        /** What the register will report about this summons at a checkpoint. */
        @JsonProperty("effective_status") String effectiveStatus) {

    public static ConvocationResponse from(ConvocationRecord c, Suspect subject) {
        boolean open = "ISSUED".equals(c.getStatus()) || "NON_COMPLIANT".equals(c.getStatus());
        boolean overdue = open && c.getReportBy() != null
                && c.getReportBy().isBefore(LocalDate.now(java.time.ZoneOffset.UTC));
        Long days = overdue
                ? ChronoUnit.DAYS.between(c.getReportBy(), LocalDate.now(java.time.ZoneOffset.UTC))
                : null;

        // ISSUED-but-past-due reads as NON_COMPLIANT everywhere without the stored
        // column ever changing. This is the derivation, in one place.
        String effective = overdue && "ISSUED".equals(c.getStatus())
                ? "NON_COMPLIANT"
                : c.getStatus();

        return new ConvocationResponse(
                c.getId(), c.getSuspectId(),
                subject == null ? null : subject.getFullName(),
                subject == null ? null : subject.getImsReference(),
                c.getInstitution(), c.getIssuingOffice(), c.getConvocationReference(),
                c.getIssuedAt(), c.getReportBy(), c.getDeliveryMethod(),
                c.getServiceProof(), c.getSubjectMatter(), c.getStatus(),
                c.getAppearedAt(), c.getCaseId(), c.getClearanceLevel(),
                c.getProvince(), c.getDistrict(), c.getSector(),
                c.getRecordedBy(), c.getCreatedAt(), c.getUpdatedAt(),
                overdue, days, effective);
    }

    public record Page(List<ConvocationResponse> convocations,
                       long total,
                       int page,
                       @JsonProperty("page_size") int pageSize) {
    }

    public record Stats(@JsonProperty("issued_count") long issuedCount,
                        @JsonProperty("outstanding_count") long outstandingCount,
                        @JsonProperty("complied_count") long compliedCount,
                        @JsonProperty("escalated_count") long escalatedCount,
                        @JsonProperty("longest_overdue_days") long longestOverdueDays) {
    }

    /**
     * The outcome of an erasure.
     *
     * <p>Deliberately says what happened WITHOUT echoing back who it happened to. A
     * response naming the person just erased would put the identity into the caller's
     * logs, browser history and network traces — the places the erasure was meant to
     * remove them from.
     */
    public record Erasure(boolean erased,
                          @JsonProperty("convocation_reference") String convocationReference,
                          @JsonProperty("registry_record_deleted") boolean registryRecordDeleted,
                          String note) {
    }
}
