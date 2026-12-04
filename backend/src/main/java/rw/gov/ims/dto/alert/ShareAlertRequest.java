package rw.gov.ims.dto.alert;

import com.fasterxml.jackson.annotation.JsonProperty;

/** Forward an alert to another institution, with the instructions that justify it. */
public record ShareAlertRequest(
        @JsonProperty("target_institution") String targetInstitution,
        String instructions) {
}
