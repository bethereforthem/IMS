package rw.gov.ims.intel.source;

import rw.gov.ims.intel.Identity;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * An inverted index over the records that keep their richest intelligence inside JSON
 * blobs rather than in columns.
 *
 * <p>Two tables hold almost every telephone number, email address, home address and
 * vehicle in the system, and neither exposes them as queryable columns:
 * {@code investigation_reports.report_data} (victims / suspects / witnesses with full
 * civil profiles, crime-scene GPS, exhibits, investigators, documents) and
 * {@code intelligence_events.notes} (village-leader {@code person_profile} blocks).
 *
 * <p>PostgreSQL cannot index into those usefully without either duplicating the data
 * into a second store — which spec §19/§21 forbids — or running a full JSONB scan on
 * every keystroke. So the index is built in-process, cached with a short TTL, and
 * rebuilt on demand. The corpus is small and bounded by the load limits; nothing is
 * ever written back to the database.
 */
public class SourceIndex {

    /** What kind of record a posting points back to. */
    public enum PostingKind { REPORT_PERSON, REPORT, PROFILE, EXHIBIT, INVESTIGATOR }

    /**
     * A pointer from an identifier back to the record that mentioned it.
     *
     * @param context free-text description of what produced the match, used verbatim in
     *                the {@code basis} string of any edge derived from it
     */
    public record Posting(
            PostingKind kind,
            String refId,
            IndexedReport report,
            ReportPerson person,
            IndexedProfile profile,
            String context) {

        public static Posting reportPerson(IndexedReport report, ReportPerson person) {
            return new Posting(PostingKind.REPORT_PERSON, report.getReportId(), report, person, null, null);
        }

        public static Posting report(IndexedReport report, String context) {
            return new Posting(PostingKind.REPORT, report.getReportId(), report, null, null, context);
        }

        public static Posting investigator(IndexedReport report) {
            return new Posting(PostingKind.INVESTIGATOR, report.getReportId(), report, null, null, null);
        }

        public static Posting profile(IndexedProfile profile, String context) {
            return new Posting(PostingKind.PROFILE, profile.eventId(), null, null, profile, context);
        }

        public Posting withContext(String newContext) {
            return new Posting(kind, refId, report, person, profile, newContext);
        }
    }

    private final List<IndexedReport> reports = new ArrayList<>();
    private final List<IndexedProfile> profiles = new ArrayList<>();
    private final Map<String, List<Posting>> byPhone = new HashMap<>();
    private final Map<String, List<Posting>> byEmail = new HashMap<>();
    private final Map<String, List<Posting>> byNidHash = new HashMap<>();
    private final Map<String, List<Posting>> byNameKey = new HashMap<>();
    private final Map<String, List<Posting>> byPlate = new HashMap<>();
    private final Map<String, List<Posting>> byLocationKey = new HashMap<>();
    private final Map<String, IndexedReport> byCaseId = new HashMap<>();
    private final Map<String, IndexedReport> byReportId = new HashMap<>();
    private final Map<String, List<IndexedProfile>> bySuspectId = new HashMap<>();
    private final Map<String, IndexedProfile> profileByEventId = new HashMap<>();

    private long builtAt = System.currentTimeMillis();

    public List<IndexedReport> reports() {
        return reports;
    }

    public List<IndexedProfile> profiles() {
        return profiles;
    }

    public List<Posting> byPhone(String key) {
        return get(byPhone, key);
    }

    public List<Posting> byEmail(String key) {
        return get(byEmail, key);
    }

    public List<Posting> byNidHash(String key) {
        return get(byNidHash, key);
    }

    public List<Posting> byNameKey(String key) {
        return get(byNameKey, key);
    }

    public List<Posting> byPlate(String key) {
        return get(byPlate, key);
    }

    public List<Posting> byLocationKey(String key) {
        return get(byLocationKey, key);
    }

    public Map<String, List<Posting>> nameKeys() {
        return byNameKey;
    }

    public Map<String, List<Posting>> locationKeys() {
        return byLocationKey;
    }

    public IndexedReport reportForCase(String caseId) {
        return byCaseId.get(caseId);
    }

    public IndexedReport reportById(String reportId) {
        return byReportId.get(reportId);
    }

    public List<IndexedProfile> profilesForSuspect(String suspectId) {
        List<IndexedProfile> list = bySuspectId.get(suspectId);
        return list == null ? List.of() : list;
    }

    public IndexedProfile profileForEvent(String eventId) {
        return profileByEventId.get(eventId);
    }

    public long builtAt() {
        return builtAt;
    }

    public void sealAt(long millis) {
        this.builtAt = millis;
    }

    /** Look up a plate across the index, normalising the caller's spelling first. */
    public List<Posting> postingsForPlate(String raw) {
        String plate = Identity.normalizePlate(raw);
        return plate == null ? List.of() : byPlate(plate);
    }

    // ── Build-time mutation ────────────────────────────────────────────────

    public void addReport(IndexedReport report) {
        reports.add(report);
        byReportId.put(report.getReportId(), report);
        if (report.getCaseId() != null) {
            byCaseId.put(report.getCaseId(), report);
        }
    }

    public void addProfile(IndexedProfile profile) {
        profiles.add(profile);
        profileByEventId.put(profile.eventId(), profile);
        if (profile.suspectId() != null) {
            bySuspectId.computeIfAbsent(profile.suspectId(), k -> new ArrayList<>()).add(profile);
        }
    }

    public void indexPhone(String key, Posting posting) {
        put(byPhone, key, posting);
    }

    public void indexEmail(String key, Posting posting) {
        put(byEmail, key, posting);
    }

    public void indexNidHash(String key, Posting posting) {
        put(byNidHash, key, posting);
    }

    public void indexNameKey(String key, Posting posting) {
        put(byNameKey, key, posting);
    }

    public void indexPlate(String key, Posting posting) {
        put(byPlate, key, posting);
    }

    public void indexLocationKey(String key, Posting posting) {
        put(byLocationKey, key, posting);
    }

    private static void put(Map<String, List<Posting>> map, String key, Posting posting) {
        if (key == null || key.isBlank()) {
            return;
        }
        map.computeIfAbsent(key, k -> new ArrayList<>()).add(posting);
    }

    private static List<Posting> get(Map<String, List<Posting>> map, String key) {
        if (key == null) {
            return List.of();
        }
        List<Posting> list = map.get(key);
        return list == null ? List.of() : list;
    }
}
