package rw.gov.ims.intel.source;

import com.fasterxml.jackson.databind.JsonNode;
import lombok.Getter;
import lombok.Setter;

import java.util.ArrayList;
import java.util.List;

/** One investigation report, flattened out of {@code report_data} for indexing. */
@Getter
@Setter
public class IndexedReport {

    private String reportId;
    private String caseId;
    private String caseReference;
    private String caseTitle;
    private String institution;
    private String classification;
    private String status;
    private String recordedAt;
    private String updatedAt;
    /** {@code report_data.crime_info}, or null when the report has no crime block. */
    private JsonNode crimeInfo;
    private List<JsonNode> exhibits = new ArrayList<>();
    private List<JsonNode> investigators = new ArrayList<>();
    /** Slot name → {@code DocEntry}. */
    private List<DocumentSlot> documents = new ArrayList<>();
    private String crimeSummary = "";
    private String chargeSummary = "";
    private String investigationFindings = "";
    private List<ReportPerson> persons = new ArrayList<>();

    public record DocumentSlot(String slot, JsonNode doc) {
    }
}
