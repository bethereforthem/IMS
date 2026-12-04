package rw.gov.ims.dto.transit;

import com.fasterxml.jackson.annotation.JsonProperty;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.domain.TransitRecord;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** One recorded journey, as the register and the map read it. */
public record TransitResponse(
        UUID id,
        @JsonProperty("suspect_id") UUID suspectId,
        @JsonProperty("suspect_name") String suspectName,
        @JsonProperty("ims_reference") String imsReference,
        @JsonProperty("suspect_status") String suspectStatus,
        String institution,

        @JsonProperty("origin_province") String originProvince,
        @JsonProperty("origin_district") String originDistrict,
        @JsonProperty("origin_sector") String originSector,
        @JsonProperty("origin_description") String originDescription,
        @JsonProperty("origin_lat") Double originLat,
        @JsonProperty("origin_lng") Double originLng,

        @JsonProperty("destination_province") String destinationProvince,
        @JsonProperty("destination_district") String destinationDistrict,
        @JsonProperty("destination_sector") String destinationSector,
        @JsonProperty("destination_description") String destinationDescription,
        @JsonProperty("destination_lat") Double destinationLat,
        @JsonProperty("destination_lng") Double destinationLng,

        @JsonProperty("mode_of_travel") String modeOfTravel,
        @JsonProperty("carrier_name") String carrierName,
        @JsonProperty("vehicle_plate") String vehiclePlate,

        @JsonProperty("departure_at") OffsetDateTime departureAt,
        @JsonProperty("expected_arrival_at") OffsetDateTime expectedArrivalAt,
        @JsonProperty("actual_arrival_at") OffsetDateTime actualArrivalAt,

        String purpose,
        @JsonProperty("escorting_officer_id") UUID escortingOfficerId,
        @JsonProperty("risk_assessment") Integer riskAssessment,
        @JsonProperty("risk_notes") String riskNotes,
        @JsonProperty("adverse_record_found") boolean adverseRecordFound,

        String status,
        @JsonProperty("clearance_level") String clearanceLevel,
        @JsonProperty("recorded_by") UUID recordedBy,
        @JsonProperty("created_at") OffsetDateTime createdAt,
        @JsonProperty("updated_at") OffsetDateTime updatedAt,

        /**
         * What the register held against this person AT THE MOMENT OF RECORDING.
         *
         * <p>Present only on the create response. It is deliberately not stored and not
         * replayed on later reads: the finding was true when the transit was recorded,
         * and re-deriving it weeks later would silently rewrite history — a person
         * since cleared would appear to have been clear at the checkpoint too.
         */
        @JsonProperty("adverse_check") Map<String, Object> adverseCheck) {

    public static TransitResponse from(TransitRecord t, Suspect subject) {
        return from(t, subject, null);
    }

    public static TransitResponse from(TransitRecord t, Suspect subject,
                                       Map<String, Object> adverseCheck) {
        return new TransitResponse(
                t.getId(), t.getSuspectId(),
                subject == null ? null : subject.getFullName(),
                subject == null ? null : subject.getImsReference(),
                subject == null ? null : subject.getStatus(),
                t.getInstitution(),
                t.getOriginProvince(), t.getOriginDistrict(), t.getOriginSector(),
                t.getOriginDescription(), t.getOriginLat(), t.getOriginLng(),
                t.getDestinationProvince(), t.getDestinationDistrict(), t.getDestinationSector(),
                t.getDestinationDescription(), t.getDestinationLat(), t.getDestinationLng(),
                t.getModeOfTravel(), t.getCarrierName(), t.getVehiclePlate(),
                t.getDepartureAt(), t.getExpectedArrivalAt(), t.getActualArrivalAt(),
                t.getPurpose(), t.getEscortingOfficerId(),
                t.getRiskAssessment(), t.getRiskNotes(), t.isAdverseRecordFound(),
                t.getStatus(), t.getClearanceLevel(), t.getRecordedBy(),
                t.getCreatedAt(), t.getUpdatedAt(),
                adverseCheck);
    }

    public record Page(List<TransitResponse> transits,
                       long total,
                       int page,
                       @JsonProperty("page_size") int pageSize) {
    }

    /** RNP dashboard tiles. */
    public record Stats(@JsonProperty("today_count") long todayCount,
                        @JsonProperty("high_risk_count") long highRiskCount,
                        @JsonProperty("in_transit_count") long inTransitCount,
                        @JsonProperty("top_destinations") List<Map<String, Object>> topDestinations) {
    }
}
