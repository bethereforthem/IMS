package rw.gov.ims.dto.community;

import com.fasterxml.jackson.annotation.JsonProperty;
import rw.gov.ims.domain.CommunityThreatRecord;
import rw.gov.ims.domain.Suspect;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/**
 * One community threat record as the dashboards read it.
 *
 * <p>Field names are snake_case because Jackson is configured SNAKE_CASE globally and
 * every client reads them by that name; a camelCase field here renders blank with no
 * error anywhere.
 *
 * <h2>Two serialisations, deliberately</h2>
 * <p>{@link #from} is the institutional view. {@link #forReporter} is what the village
 * leader who filed the report gets back, and it elides the escalation flags, the
 * escalation reasons and the review notes.
 *
 * <p>That is not tidiness. Escalation fires because the reported person already carries
 * a warrant, an open desertion, a non-compliant convocation or a live transit flag —
 * records the reporter holds no clearance for and, under the P06 compartment rule, must
 * not learn the existence of. The village channel's deliberate disclosure is the
 * screening endpoint's status-only answer, and it is reached by asking about one named
 * person, not by reading it off a report they happened to file.
 */
public record CommunityThreatResponse(
        UUID id,
        @JsonProperty("suspect_id") UUID suspectId,
        @JsonProperty("suspect_name") String suspectName,
        @JsonProperty("ims_reference") String imsReference,
        @JsonProperty("suspect_status") String suspectStatus,
        @JsonProperty("threat_level") Integer threatLevel,
        @JsonProperty("intelligence_event_id") UUID intelligenceEventId,
        @JsonProperty("reporter_id") UUID reporterId,
        @JsonProperty("reporter_name") String reporterName,
        String institution,
        @JsonProperty("insecurity_type") String insecurityType,
        String description,
        @JsonProperty("person_name") String personName,
        @JsonProperty("masked_national_id") String maskedNationalId,
        @JsonProperty("person_profile") Object personProfile,
        @JsonProperty("file_urls") Object fileUrls,
        String province,
        String district,
        String sector,
        String cell,
        String village,
        @JsonProperty("location_lat") BigDecimal locationLat,
        @JsonProperty("location_lng") BigDecimal locationLng,
        @JsonProperty("location_description") String locationDescription,
        @JsonProperty("matched_existing_record") boolean matchedExistingRecord,
        @JsonProperty("resolution_method") String resolutionMethod,
        @JsonProperty("identity_fields_filled") Object identityFieldsFilled,
        @JsonProperty("profile_fields_written") Object profileFieldsWritten,

        /** Null on the reporter's own copy — see the class comment. */
        Boolean escalated,
        @JsonProperty("escalation_reasons") Object escalationReasons,
        @JsonProperty("escalated_at") OffsetDateTime escalatedAt,

        String status,
        @JsonProperty("reviewed_by") UUID reviewedBy,
        @JsonProperty("reviewed_at") OffsetDateTime reviewedAt,
        @JsonProperty("review_notes") String reviewNotes,
        @JsonProperty("case_id") UUID caseId,
        @JsonProperty("clearance_level") String clearanceLevel,
        @JsonProperty("signal_source") String signalSource,
        @JsonProperty("reported_at") OffsetDateTime reportedAt,
        @JsonProperty("created_at") OffsetDateTime createdAt,
        @JsonProperty("updated_at") OffsetDateTime updatedAt) {

    public static CommunityThreatResponse from(CommunityThreatRecord r, Suspect subject,
                                               String reporterName) {
        return build(r, subject, reporterName, true);
    }

    /** The filing village leader's copy: no escalation, no review notes. */
    public static CommunityThreatResponse forReporter(CommunityThreatRecord r, Suspect subject,
                                                      String reporterName) {
        return build(r, subject, reporterName, false);
    }

    private static CommunityThreatResponse build(CommunityThreatRecord r, Suspect subject,
                                                 String reporterName, boolean disclose) {
        return new CommunityThreatResponse(
                r.getId(),
                r.getSuspectId(),
                subject == null ? null : subject.getFullName(),
                subject == null ? null : subject.getImsReference(),
                subject == null ? null : subject.getStatus(),
                subject == null ? null : subject.getThreatLevel(),
                r.getIntelligenceEventId(),
                r.getReporterId(),
                reporterName,
                r.getInstitution(),
                r.getInsecurityType(),
                r.getDescription(),
                r.getPersonName(),
                r.getMaskedNationalId(),
                r.getPersonProfile(),
                r.getFileUrls(),
                r.getProvince(),
                r.getDistrict(),
                r.getSector(),
                r.getCell(),
                r.getVillage(),
                r.getLocationLat(),
                r.getLocationLng(),
                r.getLocationDescription(),
                r.isMatchedExistingRecord(),
                r.getResolutionMethod(),
                r.getIdentityFieldsFilled(),
                r.getProfileFieldsWritten(),
                disclose ? r.isEscalated() : null,
                disclose ? r.getEscalationReasons() : null,
                disclose ? r.getEscalatedAt() : null,
                r.getStatus(),
                disclose ? r.getReviewedBy() : null,
                disclose ? r.getReviewedAt() : null,
                disclose ? r.getReviewNotes() : null,
                disclose ? r.getCaseId() : null,
                r.getClearanceLevel(),
                r.getSignalSource(),
                r.getReportedAt(),
                r.getCreatedAt(),
                r.getUpdatedAt());
    }

    /** The listing envelope. `page_size`, not `pageSize` — the clients read that name. */
    public record Page(List<CommunityThreatResponse> reports,
                       long total,
                       int page,
                       @JsonProperty("page_size") int pageSize,
                       /** Whether this listing was narrowed to the caller's own reports. */
                       @JsonProperty("own_reports_only") boolean ownReportsOnly) {
    }

    /** Dashboard tiles, counted in SQL under the same scope as the listing. */
    public record Stats(@JsonProperty("total_count") long totalCount,
                        @JsonProperty("open_count") long openCount,
                        @JsonProperty("escalated_count") long escalatedCount,
                        @JsonProperty("known_subject_count") long knownSubjectCount,
                        @JsonProperty("person_count") long personCount,
                        @JsonProperty("last_30_days") long last30Days) {
    }

    /**
     * One person on a village leader's own-area register: status only.
     *
     * <p>No institution, no case, no clearance, no report content. {@code flagged} says
     * that an adverse record exists somewhere in the register without saying which kind,
     * which is the same disclosure the screening endpoint already makes.
     */
    public record VillageEntry(@JsonProperty("suspect_id") UUID suspectId,
                               @JsonProperty("full_name") String fullName,
                               String status,
                               @JsonProperty("threat_level") Integer threatLevel,
                               @JsonProperty("report_count") long reportCount,
                               @JsonProperty("last_reported_at") OffsetDateTime lastReportedAt,
                               boolean flagged) {
    }

    /**
     * The own-area register.
     *
     * @param areas  the villages this register covers — echoed back so the leader can see
     *               what it is scoped to rather than guessing why somebody is missing
     * @param source {@code ASSIGNED} when it came from {@code users.area_*},
     *               {@code REPORTED} when derived from where they have filed,
     *               {@code NONE} when neither is known and the register is empty
     */
    public record VillagePage(List<VillageEntry> entries,
                              long total,
                              List<String> areas,
                              @JsonProperty("area_source") String source) {
    }
}
