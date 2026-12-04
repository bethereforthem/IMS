package rw.gov.ims.dto.desertion;

import com.fasterxml.jackson.annotation.JsonProperty;
import rw.gov.ims.domain.ServiceDesertion;
import rw.gov.ims.domain.Suspect;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;

/**
 * One desertion record as the dashboards read it.
 *
 * <p>Field names are snake_case because Jackson is configured SNAKE_CASE globally and
 * every client reads them by that name; a camelCase field here renders blank with no
 * error anywhere.
 */
public record DesertionResponse(
        UUID id,
        @JsonProperty("suspect_id") UUID suspectId,
        @JsonProperty("suspect_name") String suspectName,
        @JsonProperty("ims_reference") String imsReference,
        @JsonProperty("suspect_status") String suspectStatus,
        String institution,
        @JsonProperty("service_number") String serviceNumber,
        @JsonProperty("service_rank") String serviceRank,
        String unit,
        @JsonProperty("duty_station") String dutyStation,
        String province,
        String district,
        String sector,
        @JsonProperty("last_seen_on_duty") LocalDate lastSeenOnDuty,
        @JsonProperty("declared_deserted_at") LocalDate declaredDesertedAt,
        @JsonProperty("weapon_taken") boolean weaponTaken,
        @JsonProperty("weapon_description") String weaponDescription,
        @JsonProperty("equipment_taken") Object equipmentTaken,
        String circumstances,
        String status,
        @JsonProperty("resolution_notes") String resolutionNotes,
        @JsonProperty("resolved_at") OffsetDateTime resolvedAt,
        @JsonProperty("clearance_level") String clearanceLevel,
        @JsonProperty("recorded_by") UUID recordedBy,
        @JsonProperty("created_at") OffsetDateTime createdAt,
        @JsonProperty("updated_at") OffsetDateTime updatedAt,

        /**
         * Days outstanding, derived at read time rather than stored. A stored counter
         * would be wrong the day after it was written.
         */
        @JsonProperty("days_outstanding") Long daysOutstanding) {

    public static DesertionResponse from(ServiceDesertion d, Suspect subject) {
        Long days = null;
        if ("DESERTED".equals(d.getStatus()) && d.getDeclaredDesertedAt() != null) {
            days = ChronoUnit.DAYS.between(d.getDeclaredDesertedAt(), LocalDate.now());
        }
        return new DesertionResponse(
                d.getId(),
                d.getSuspectId(),
                subject == null ? null : subject.getFullName(),
                subject == null ? null : subject.getImsReference(),
                subject == null ? null : subject.getStatus(),
                d.getInstitution(),
                d.getServiceNumber(),
                d.getServiceRank(),
                d.getUnit(),
                d.getDutyStation(),
                d.getProvince(),
                d.getDistrict(),
                d.getSector(),
                d.getLastSeenOnDuty(),
                d.getDeclaredDesertedAt(),
                d.isWeaponTaken(),
                d.getWeaponDescription(),
                d.getEquipmentTaken(),
                d.getCircumstances(),
                d.getStatus(),
                d.getResolutionNotes(),
                d.getResolvedAt(),
                d.getClearanceLevel(),
                d.getRecordedBy(),
                d.getCreatedAt(),
                d.getUpdatedAt(),
                days);
    }

    /** The listing envelope. `page_size`, not `pageSize` — the clients read that name. */
    public record Page(List<DesertionResponse> desertions,
                       long total,
                       int page,
                       @JsonProperty("page_size") int pageSize) {
    }

    /** Dashboard tiles. */
    public record Stats(@JsonProperty("open_count") long openCount,
                        @JsonProperty("armed_count") long armedCount,
                        @JsonProperty("total_count") long totalCount,
                        @JsonProperty("longest_days_outstanding") long longestDaysOutstanding) {
    }
}
