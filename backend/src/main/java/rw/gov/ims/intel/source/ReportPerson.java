package rw.gov.ims.intel.source;

import com.fasterxml.jackson.databind.JsonNode;

/**
 * One person as recorded inside an investigation report.
 *
 * @param role     VICTIM | SUSPECT | WITNESS
 * @param entry    the raw {@code PersonEntry} object from {@code report_data}
 * @param position index of the entry inside its array, which is what makes the
 *                 synthetic key of this appearance stable across rebuilds
 */
public record ReportPerson(
        String reportId,
        String caseId,
        String caseReference,
        String caseTitle,
        String institution,
        String classification,
        String role,
        JsonNode entry,
        int position,
        String recordedAt,
        String updatedAt,
        String reportStatus) {

    public static final String VICTIM = "VICTIM";
    public static final String SUSPECT = "SUSPECT";
    public static final String WITNESS = "WITNESS";

    public String fullName() {
        return Json.text(entry, "full_name");
    }

    /** Identifies one appearance: the same person can appear twice in one report. */
    public String appearanceTag() {
        return reportId + ":" + role + ":" + position;
    }
}
