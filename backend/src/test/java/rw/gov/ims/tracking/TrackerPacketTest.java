package rw.gov.ims.tracking;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import rw.gov.ims.tracking.TrackerPacket.Kind;
import rw.gov.ims.tracking.TrackerPacket.Positions;

import java.time.Duration;
import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;

class TrackerPacketTest {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final Instant NOW = Instant.parse("2026-12-08T10:00:00Z");

    private static JsonNode json(String s) {
        try {
            return JSON.readTree(s);
        } catch (Exception e) {
            throw new IllegalArgumentException(e);
        }
    }

    @Nested
    class Topics {

        @Test
        void aDeviceMayOnlyPublishItsOwnUplinkTopics() {
            assertThat(TrackerPacket.canPublish("sentinel/trk/TRK-0001/pos", "TRK-0001")).isTrue();
            assertThat(TrackerPacket.canPublish("sentinel/trk/TRK-0001/sos", "TRK-0001")).isTrue();
            assertThat(TrackerPacket.canPublish("sentinel/trk/TRK-0002/pos", "TRK-0001")).isFalse();
            // Downlink topics are the platform's to write.
            assertThat(TrackerPacket.canPublish("sentinel/trk/TRK-0001/cmd", "TRK-0001")).isFalse();
        }

        @Test
        void aDeviceMayOnlySubscribeToItsOwnDownlinkAndNeverAWildcard() {
            assertThat(TrackerPacket.canSubscribe("sentinel/trk/TRK-0001/ack", "TRK-0001")).isTrue();
            assertThat(TrackerPacket.canSubscribe("sentinel/trk/TRK-0001/pos", "TRK-0001")).isFalse();
            assertThat(TrackerPacket.canSubscribe("sentinel/trk/+/ack", "TRK-0001")).isFalse();
            assertThat(TrackerPacket.canSubscribe("sentinel/trk/#", "TRK-0001")).isFalse();
            assertThat(TrackerPacket.canSubscribe("sentinel/trk/TRK-0002/ack", "TRK-0001")).isFalse();
        }

        @Test
        void topicsOutsideTheNamespaceDoNotParse() {
            assertThat(TrackerPacket.parseTopic("other/TRK-0001/pos")).isEmpty();
            assertThat(TrackerPacket.parseTopic("sentinel/trk/trk-0001/pos")).isEmpty();
            assertThat(TrackerPacket.parseTopic("sentinel/trk/TRK-0001/pos/extra")).isEmpty();
            assertThat(TrackerPacket.parseTopic("sentinel/trk/TRK-0001/sos")).get()
                    .extracting(TrackerPacket.Address::kind).isEqualTo(Kind.SOS);
        }
    }

    @Nested
    class Positions_ {

        @Test
        void aLiveFixIsReadWithAllItsFields() {
            Positions p = TrackerPacket.positions(json("""
                    {"ts":%d,"lat":-1.9441,"lng":30.0619,"spd":42.5,"hdg":180,"sat":9,"hdop":0.9,"bat":76,"rssi":-71,"int":30}
                    """.formatted(NOW.getEpochSecond() - 5)), NOW);
            assertThat(p.fixes()).hasSize(1);
            var f = p.fixes().get(0);
            assertThat(f.lat()).isEqualTo(-1.9441);
            assertThat(f.speedKmh()).isEqualTo(42.5f);
            assertThat(f.batteryPct()).isEqualTo((short) 76);
            assertThat(f.buffered()).isFalse();
            assertThat(p.intervalS()).isEqualTo(30);
        }

        @Test
        void theZeroZeroOfAModuleWithoutAFixIsRejected() {
            Positions p = TrackerPacket.positions(json("{\"lat\":0,\"lng\":0}"), NOW);
            assertThat(p.fixes()).isEmpty();
            assertThat(p.rejected()).isEqualTo(1);
        }

        @Test
        void outOfRangeAndMissingCoordinatesAreRejected() {
            assertThat(TrackerPacket.positions(json("{\"lat\":91,\"lng\":30}"), NOW).fixes()).isEmpty();
            assertThat(TrackerPacket.positions(json("{\"lat\":-1.9}"), NOW).fixes()).isEmpty();
            assertThat(TrackerPacket.positions(json("{\"lat\":\"-1.9\",\"lng\":\"30\"}"), NOW).fixes()).isEmpty();
        }

        @Test
        void aLiveFixWithABrokenClockIsKeptAtServerTime() {
            Positions p = TrackerPacket.positions(json("{\"ts\":99999999999,\"lat\":-1.9,\"lng\":30.1}"), NOW);
            assertThat(p.fixes()).singleElement().extracting(TrackerPacket.Fix::recordedAt).isEqualTo(NOW);
        }

        @Test
        void aBufferedFixWithoutAUsableTimeIsDropped() {
            Positions p = TrackerPacket.positions(json("{\"buf\":1,\"lat\":-1.9,\"lng\":30.1}"), NOW);
            assertThat(p.fixes()).isEmpty();
        }

        @Test
        void bufferedFixesArriveAsABatchAndKeepTheirOwnTimes() {
            long t = NOW.minus(Duration.ofMinutes(20)).getEpochSecond();
            Positions p = TrackerPacket.positions(json("""
                    {"batch":[{"ts":%d,"lat":-1.95,"lng":30.05,"buf":1},{"ts":%d,"lat":-1.96,"lng":30.06,"buf":1}]}
                    """.formatted(t, t + 30)), NOW);
            assertThat(p.fixes()).hasSize(2).allMatch(TrackerPacket.Fix::buffered);
            assertThat(p.fixes().get(1).recordedAt()).isEqualTo(Instant.ofEpochSecond(t + 30));
        }

        @Test
        void fixesOlderThanAWeekAreDropped() {
            long old = NOW.minus(Duration.ofDays(8)).getEpochSecond();
            Positions p = TrackerPacket.positions(json("{\"buf\":1,\"ts\":%d,\"lat\":-1.9,\"lng\":30.1}".formatted(old)), NOW);
            assertThat(p.fixes()).isEmpty();
        }

        @Test
        void anOversizedBatchIsCapped() {
            StringBuilder sb = new StringBuilder("{\"batch\":[");
            for (int i = 0; i < TrackerPacket.MAX_BATCH + 10; i++) {
                sb.append(i == 0 ? "" : ",").append("{\"lat\":-1.9,\"lng\":30.1}");
            }
            Positions p = TrackerPacket.positions(json(sb.append("]}").toString()), NOW);
            assertThat(p.fixes()).hasSize(TrackerPacket.MAX_BATCH);
            assertThat(p.rejected()).isEqualTo(10);
        }

        @Test
        void implausibleReadingsAreNulledNotTrusted() {
            Positions p = TrackerPacket.positions(json("{\"lat\":-1.9,\"lng\":30.1,\"bat\":250,\"spd\":-5,\"rssi\":20}"), NOW);
            var f = p.fixes().get(0);
            assertThat(f.batteryPct()).isNull();
            assertThat(f.speedKmh()).isNull();
            assertThat(f.rssi()).isNull();
        }
    }

    @Nested
    class SosAndStatus {

        @Test
        void anSosIsNeverLostEvenWithoutAPositionOrReference() {
            var s = TrackerPacket.sos(json("{}"), NOW);
            assertThat(s.ref()).isNotBlank();
            assertThat(s.lat()).isNull();
            assertThat(s.triggeredAt()).isEqualTo(NOW);
            assertThat(TrackerPacket.sos(null, NOW).ref()).isNotBlank();
        }

        @Test
        void anSosKeepsItsReferenceSoRepeatsDeduplicate() {
            var s = TrackerPacket.sos(json("{\"ref\":\"a1b2\",\"lat\":-1.94,\"lng\":30.06,\"bat\":40}"), NOW);
            assertThat(s.ref()).isEqualTo("a1b2");
            assertThat(s.lat()).isEqualTo(-1.94);
            assertThat(s.batteryPct()).isEqualTo((short) 40);
        }

        @Test
        void aHostileReferenceIsReplaced() {
            var s = TrackerPacket.sos(json("{\"ref\":\"'; DROP TABLE x; --\"}"), NOW);
            assertThat(s.ref()).matches("^[A-Za-z0-9_-]+$");
        }

        @Test
        void statusReadsPowerOffAndRejectsOddFirmwareStrings() {
            var s = TrackerPacket.status(json("{\"bat\":12,\"fw\":\"1.0.0\",\"pwr\":\"off\"}"));
            assertThat(s.poweringOff()).isTrue();
            assertThat(s.firmware()).isEqualTo("1.0.0");
            assertThat(TrackerPacket.status(json("{\"fw\":\"<script>\"}")).firmware()).isNull();
        }
    }
}
