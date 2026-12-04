package rw.gov.ims.operations;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import rw.gov.ims.operations.OpsLifecycle.Action;
import rw.gov.ims.operations.OpsLifecycle.Status;

import static org.assertj.core.api.Assertions.assertThat;

class OpsLifecycleAndGeoJsonTest {

    private static final ObjectMapper JSON = new ObjectMapper();

    private static JsonNode geo(String text) throws Exception {
        return JSON.readTree(text);
    }

    // ------------------------------------------------------------------
    // Lifecycle
    // ------------------------------------------------------------------

    @Test
    void theHappyPathRunsDraftToArchived() {
        Status s = Status.DRAFT;
        for (Action a : new Action[]{Action.SUBMIT, Action.APPROVE, Action.ACTIVATE, Action.COMPLETE, Action.ARCHIVE}) {
            s = OpsLifecycle.next(s, a).orElseThrow();
        }
        assertThat(s).isEqualTo(Status.ARCHIVED);
    }

    @Test
    void returnSendsASubmittedPlanBackToDraft() {
        assertThat(OpsLifecycle.next(Status.SUBMITTED, Action.RETURN)).contains(Status.DRAFT);
        assertThat(OpsLifecycle.requiresReason(Action.RETURN)).isTrue();
        assertThat(OpsLifecycle.requiresReason(Action.APPROVE)).isFalse();
    }

    @Test
    void anAbandonedDraftCanBeArchivedButAnActiveOperationCannot() {
        assertThat(OpsLifecycle.next(Status.DRAFT, Action.ARCHIVE)).contains(Status.ARCHIVED);
        assertThat(OpsLifecycle.next(Status.ACTIVE, Action.ARCHIVE)).isEmpty();
    }

    @Test
    void noStepsCanBeSkipped() {
        assertThat(OpsLifecycle.next(Status.DRAFT, Action.APPROVE)).isEmpty();
        assertThat(OpsLifecycle.next(Status.SUBMITTED, Action.ACTIVATE)).isEmpty();
        assertThat(OpsLifecycle.next(Status.ARCHIVED, Action.SUBMIT)).isEmpty();
    }

    @Test
    void unknownActionNamesAreRejected() {
        assertThat(OpsLifecycle.parseAction("approve")).contains(Action.APPROVE);
        assertThat(OpsLifecycle.parseAction("delete")).isEmpty();
        assertThat(OpsLifecycle.parseAction(null)).isEmpty();
    }

    // ------------------------------------------------------------------
    // GeoJSON
    // ------------------------------------------------------------------

    @Test
    void aSymbolIsAValidPoint() throws Exception {
        assertThat(GeoJsonCheck.validate("symbol", geo("{\"type\":\"Point\",\"coordinates\":[30.06,-1.95]}"))).isNull();
    }

    @Test
    void kindAndGeometryMustAgree() throws Exception {
        assertThat(GeoJsonCheck.validate("line", geo("{\"type\":\"Point\",\"coordinates\":[30.06,-1.95]}")))
                .contains("cannot have a Point");
        assertThat(GeoJsonCheck.validate("spaceship", geo("{\"type\":\"Point\",\"coordinates\":[0,0]}")))
                .contains("Unknown object kind");
    }

    @Test
    void coordinatesMustBeInRange() throws Exception {
        assertThat(GeoJsonCheck.validate("symbol", geo("{\"type\":\"Point\",\"coordinates\":[300,-1.95]}")))
                .contains("out of range");
        assertThat(GeoJsonCheck.validate("symbol", geo("{\"type\":\"Point\",\"coordinates\":[\"30\",-1.95]}")))
                .contains("[longitude, latitude]");
    }

    @Test
    void aLineNeedsTwoPoints() throws Exception {
        assertThat(GeoJsonCheck.validate("route", geo("{\"type\":\"LineString\",\"coordinates\":[[30,-1.9]]}")))
                .contains("at least two");
        assertThat(GeoJsonCheck.validate("route",
                geo("{\"type\":\"LineString\",\"coordinates\":[[30,-1.9],[30.1,-1.95]]}"))).isNull();
    }

    @Test
    void polygonRingsMustBeClosed() throws Exception {
        String open = "{\"type\":\"Polygon\",\"coordinates\":[[[30,-1.9],[30.1,-1.9],[30.1,-2],[30,-2]]]}";
        String closed = "{\"type\":\"Polygon\",\"coordinates\":[[[30,-1.9],[30.1,-1.9],[30.1,-2],[30,-2],[30,-1.9]]]}";
        assertThat(GeoJsonCheck.validate("polygon", geo(open))).contains("must end where it starts");
        assertThat(GeoJsonCheck.validate("polygon", geo(closed))).isNull();
        assertThat(GeoJsonCheck.validate("rectangle", geo(closed))).isNull();
    }

    @Test
    void oversizedShapesAreRefused() throws Exception {
        StringBuilder sb = new StringBuilder("{\"type\":\"LineString\",\"coordinates\":[");
        for (int i = 0; i <= GeoJsonCheck.MAX_VERTICES; i++) {
            sb.append(i == 0 ? "" : ",").append("[30.0,-1.9]");
        }
        sb.append("]}");
        assertThat(GeoJsonCheck.validate("freehand", geo(sb.toString()))).contains("simplify");
    }
}
