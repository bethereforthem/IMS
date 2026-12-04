package rw.gov.ims.intel.source;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import rw.gov.ims.domain.IntelligenceEvent;
import rw.gov.ims.intel.Identity;
import rw.gov.ims.intel.RefreshingCache;
import rw.gov.ims.intel.Timestamps;
import rw.gov.ims.repository.IntelligenceEventRepository;
import rw.gov.ims.repository.InvestigationReportRepository;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Builds and caches the {@link SourceIndex}.
 *
 * <p>The scan is expensive enough that it must never happen on a request thread — see
 * {@link RefreshingCache}, which serves the stale copy and rebuilds behind it. On failure
 * the previous index is kept rather than propagating the error: a slightly stale
 * relationship set beats a 500 in the middle of an investigation.
 *
 * <p>Ported from {@code web/src/lib/intel/source-index.ts}.
 */
@Service
public class SourceIndexService {

    private static final Logger log = LoggerFactory.getLogger(SourceIndexService.class);

    private static final int REPORT_LIMIT = 1000;
    private static final int EVENT_LIMIT = 4000;

    /**
     * Five minutes, not one.
     *
     * <p>A rebuild is a full scan of the reports and events tables and costs about ten
     * seconds. At the old one-minute TTL that is a sixth of the time spent rescanning
     * tables that change a few times a day — and before the {@code report_data::text}
     * fix in {@code InvestigationReportRepository} it was ninety, so the index was stale
     * again before it finished building and every search queued behind a rebuild.
     * Freshness where it actually matters is bought by {@link #invalidate()}, not by
     * scanning on a timer.
     */
    private static final long TTL_MS = 300_000;

    private final InvestigationReportRepository reports;
    private final IntelligenceEventRepository events;
    private final ObjectMapper objectMapper;
    private final TransactionTemplate readOnlyTx;
    private final RefreshingCache<SourceIndex> cache;

    public SourceIndexService(InvestigationReportRepository reports,
                              IntelligenceEventRepository events,
                              ObjectMapper objectMapper,
                              PlatformTransactionManager transactionManager) {
        this.reports = reports;
        this.events = events;
        this.objectMapper = objectMapper;

        // An explicit template rather than @Transactional: the build is invoked through a
        // Supplier from the cache, and a self-invoked annotated method never reaches the
        // proxy — so the annotation this replaces was silently doing nothing, leaving each
        // repository call to take its own connection from the pool.
        this.readOnlyTx = new TransactionTemplate(transactionManager);
        this.readOnlyTx.setReadOnly(true);

        this.cache = new RefreshingCache<>("source-index", TTL_MS, this::build, SourceIndex::new);
    }

    /** Build the first index at startup, so no operator's request is the one that waits. */
    @EventListener(ApplicationReadyEvent.class)
    public void prime() {
        cache.prime();
    }

    /** The index — immediately, whether or not it is due for a refresh. */
    public SourceIndex get() {
        return cache.get();
    }

    /** Drop the cache — called after a write that should be visible immediately. */
    public void invalidate() {
        cache.invalidate();
    }

    protected SourceIndex build() {
        SourceIndex idx = readOnlyTx.execute(status -> {
            SourceIndex fresh = new SourceIndex();
            long t0 = System.currentTimeMillis();
            indexReports(fresh);
            long t1 = System.currentTimeMillis();
            indexEvents(fresh);
            // Split out because the two corpora scale independently, and the whole-build
            // number alone does not say which of them to narrow when it grows. The counts
            // are what make the timings actionable — slow per row and slow because there
            // are many rows call for different fixes.
            log.info("[intel/source-index] {} reports in {} ms, {} profiles in {} ms",
                    fresh.reports().size(), t1 - t0,
                    fresh.profiles().size(), System.currentTimeMillis() - t1);
            return fresh;
        });
        idx.sealAt(System.currentTimeMillis());
        return idx;
    }

    // ── Investigation reports ──────────────────────────────────────────────

    private void indexReports(SourceIndex idx) {
        for (InvestigationReportRepository.IndexedReportRow row : reports.loadForIndex(REPORT_LIMIT)) {
            JsonNode rd = parse(row.getReportData());

            IndexedReport report = new IndexedReport();
            report.setReportId(row.getReportId().toString());
            report.setCaseId(row.getCaseId() == null ? null : row.getCaseId().toString());
            report.setCaseReference(row.getCaseReference());
            report.setCaseTitle(row.getCaseTitle());
            report.setInstitution(row.getInstitution());
            report.setClassification(row.getClassification());
            report.setStatus(row.getStatus());
            report.setRecordedAt(Timestamps.iso(
                    row.getSubmittedAt() != null ? row.getSubmittedAt() : row.getCreatedAt()));
            report.setUpdatedAt(Timestamps.iso(row.getUpdatedAt()));
            report.setCrimeInfo(Json.object(rd, "crime_info"));
            report.setExhibits(Json.array(rd, "exhibits"));
            report.setInvestigators(Json.array(rd, "investigators"));
            report.setCrimeSummary(Json.text(rd, "crime_summary"));
            report.setChargeSummary(Json.text(rd, "charge_summary"));
            report.setInvestigationFindings(Json.text(rd, "investigation_findings"));

            JsonNode docs = Json.object(rd, "documents");
            if (docs != null) {
                List<IndexedReport.DocumentSlot> slots = new ArrayList<>();
                Iterator<String> names = docs.fieldNames();
                while (names.hasNext()) {
                    String slot = names.next();
                    JsonNode doc = docs.get(slot);
                    if (doc != null && doc.isObject()) {
                        slots.add(new IndexedReport.DocumentSlot(slot, doc));
                    }
                }
                report.setDocuments(slots);
            }

            indexReportPersons(idx, report, rd);
            indexCrimeScene(idx, report);
            indexReportProse(idx, report);

            for (JsonNode inv : report.getInvestigators()) {
                indexPersonFields(idx, inv, SourceIndex.Posting.investigator(report));
            }

            idx.addReport(report);
        }
    }

    private void indexReportPersons(SourceIndex idx, IndexedReport report, JsonNode rd) {
        record RoleList(String role, List<JsonNode> entries) {
        }
        List<RoleList> roles = List.of(
                new RoleList(ReportPerson.VICTIM, Json.array(rd, "victims")),
                new RoleList(ReportPerson.SUSPECT, Json.array(rd, "suspects")),
                new RoleList(ReportPerson.WITNESS, Json.array(rd, "witnesses")));

        for (RoleList rl : roles) {
            for (int position = 0; position < rl.entries().size(); position++) {
                JsonNode entry = rl.entries().get(position);
                if (entry == null || Json.text(entry, "full_name").isEmpty()) {
                    continue;
                }
                ReportPerson person = new ReportPerson(
                        report.getReportId(), report.getCaseId(), report.getCaseReference(),
                        report.getCaseTitle(), report.getInstitution(), report.getClassification(),
                        rl.role(), entry, position,
                        report.getRecordedAt(), report.getUpdatedAt(), report.getStatus());
                report.getPersons().add(person);
                indexPersonFields(idx, entry, SourceIndex.Posting.reportPerson(report, person));
            }
        }
    }

    private void indexCrimeScene(SourceIndex idx, IndexedReport report) {
        JsonNode ci = report.getCrimeInfo();
        if (ci == null) {
            return;
        }
        String lk = Identity.locationKey(
                Json.textOrNull(ci, "province"), Json.textOrNull(ci, "district"),
                Json.textOrNull(ci, "sector"), Json.textOrNull(ci, "cell"),
                Json.textOrNull(ci, "village"));
        if (lk != null) {
            idx.indexLocationKey(lk, SourceIndex.Posting.report(report, null));
        }
    }

    /** Exhibits and free-text summaries are the other place vehicles surface. */
    private void indexReportProse(SourceIndex idx, IndexedReport report) {
        StringBuilder prose = new StringBuilder()
                .append(report.getCrimeSummary()).append(" ; ")
                .append(report.getChargeSummary()).append(" ; ")
                .append(report.getInvestigationFindings());
        for (JsonNode ex : report.getExhibits()) {
            prose.append(" ; ").append(Json.text(ex, "name"))
                    .append(' ').append(Json.text(ex, "description"))
                    .append(' ').append(Json.text(ex, "storage_location"));
        }
        for (String plate : Identity.extractPlates(prose.toString())) {
            idx.indexPlate(plate,
                    SourceIndex.Posting.report(report, "report narrative / exhibits"));
        }
    }

    // ── Village-leader civil profiles on intelligence events ───────────────

    private void indexEvents(SourceIndex idx) {
        for (IntelligenceEvent e : events.loadForIndex(EVENT_LIMIT)) {
            JsonNode parsed = tryParse(e.getNotes());

            if (parsed == null || !parsed.isObject()) {
                indexProseOnlyEvent(idx, e);
                continue;
            }

            JsonNode pp = Json.object(parsed, "person_profile");
            Map<String, String> flat = flatten(pp);
            String personName = Json.text(parsed, "person_name");
            if (personName.isEmpty() && pp != null) {
                personName = Json.text(pp, "full_name");
            }

            IndexedProfile profile = new IndexedProfile(
                    e.getId().toString(),
                    e.getSuspectId() == null ? null : e.getSuspectId().toString(),
                    e.getOfficerId() == null ? null : e.getOfficerId().toString(),
                    e.getInstitution(), e.getClassification(),
                    personName,
                    Json.textOrNull(parsed, "insecurity_type"),
                    Json.textOrNull(parsed, "description"),
                    flat,
                    e.getLocationLat() == null ? null : e.getLocationLat().doubleValue(),
                    e.getLocationLng() == null ? null : e.getLocationLng().doubleValue(),
                    e.getLocationDescription(),
                    Timestamps.iso(e.getEventTimestamp()),
                    e.getSourceTag());

            SourceIndex.Posting posting = SourceIndex.Posting.profile(profile, null);
            // The stored NID is masked (••••1234) by design, so it cannot be hashed —
            // indexPersonFields simply finds nothing for it, which is correct.
            indexProfileFields(idx, flat, personName, posting);
            for (String plate : Identity.extractPlates(profile.description())) {
                idx.indexPlate(plate, posting.withContext("report description"));
            }

            idx.addProfile(profile);
        }
    }

    /**
     * Most events carry prose notes, not JSON. Those still deserve a vehicle sweep, but
     * they have no structured profile to index.
     */
    private void indexProseOnlyEvent(SourceIndex idx, IntelligenceEvent e) {
        List<String> plates = Identity.extractPlates(e.getNotes());
        if (plates.isEmpty()) {
            return;
        }
        IndexedProfile stub = new IndexedProfile(
                e.getId().toString(),
                e.getSuspectId() == null ? null : e.getSuspectId().toString(),
                e.getOfficerId() == null ? null : e.getOfficerId().toString(),
                e.getInstitution(), e.getClassification(),
                "", null, e.getNotes(), Map.of(),
                e.getLocationLat() == null ? null : e.getLocationLat().doubleValue(),
                e.getLocationLng() == null ? null : e.getLocationLng().doubleValue(),
                e.getLocationDescription(),
                Timestamps.iso(e.getEventTimestamp()),
                e.getSourceTag());
        idx.addProfile(stub);
        for (String plate : plates) {
            idx.indexPlate(plate, SourceIndex.Posting.profile(stub, "event notes"));
        }
    }

    // ── Field-level indexing ───────────────────────────────────────────────

    /**
     * Index every identifier carried by one civil-profile-shaped object.
     *
     * <p>{@code PersonEntry} (report) and the village-leader {@code person_profile}
     * differ on a couple of field names, so both spellings are read.
     */
    private void indexPersonFields(SourceIndex idx, JsonNode fields, SourceIndex.Posting posting) {
        if (fields == null) {
            return;
        }
        String phone = Identity.normalizePhone(Json.firstText(fields, "telephone", "phone"));
        if (phone != null) {
            idx.indexPhone(phone, posting);
        }

        String alt = Identity.normalizePhone(
                Json.firstText(fields, "alt_contact", "alternative_contact"));
        if (alt != null && !alt.equals(phone)) {
            idx.indexPhone(alt, posting);
        }

        String email = Identity.normalizeEmail(Json.text(fields, "email"));
        if (email != null) {
            idx.indexEmail(email, posting);
        }

        // NIDs inside reports are plaintext; the registry stores only the hash, so index
        // by hash to make the two directly comparable.
        String nid = Identity.normalizeNid(
                Json.firstText(fields, "national_id", "national_id_or_passport"));
        if (nid != null) {
            idx.indexNidHash(Identity.hashNid(nid), posting);
        }

        String nk = Identity.nameKey(Json.text(fields, "full_name"));
        if (nk != null) {
            idx.indexNameKey(nk, posting);
        }

        // Vehicles only ever appear in prose — sweep the fields that carry it.
        String prose = String.join(" ; ",
                Json.text(fields, "properties"), Json.text(fields, "profession"),
                Json.text(fields, "residential_address"), Json.text(fields, "domicile_address"));
        for (String plate : Identity.extractPlates(prose)) {
            idx.indexPlate(plate, posting);
        }
        for (String p : Identity.extractPhones(prose)) {
            if (!p.equals(phone) && !p.equals(alt)) {
                idx.indexPhone(p, posting);
            }
        }

        String lk = Identity.locationKey(
                Json.textOrNull(fields, "province"), Json.textOrNull(fields, "district"),
                Json.textOrNull(fields, "sector"), Json.textOrNull(fields, "cell"),
                Json.textOrNull(fields, "village"));
        if (lk != null) {
            idx.indexLocationKey(lk, posting);
        }
    }

    /** The flattened-map variant, for village-leader profiles. */
    private void indexProfileFields(SourceIndex idx, Map<String, String> fields,
                                    String fullName, SourceIndex.Posting posting) {
        String phone = Identity.normalizePhone(first(fields, "telephone", "phone"));
        if (phone != null) {
            idx.indexPhone(phone, posting);
        }
        String alt = Identity.normalizePhone(first(fields, "alt_contact", "alternative_contact"));
        if (alt != null && !alt.equals(phone)) {
            idx.indexPhone(alt, posting);
        }
        String email = Identity.normalizeEmail(fields.get("email"));
        if (email != null) {
            idx.indexEmail(email, posting);
        }
        String nid = Identity.normalizeNid(first(fields, "national_id", "national_id_or_passport"));
        if (nid != null) {
            idx.indexNidHash(Identity.hashNid(nid), posting);
        }
        String nk = Identity.nameKey(fullName);
        if (nk != null) {
            idx.indexNameKey(nk, posting);
        }
        String prose = String.join(" ; ",
                nz(fields.get("properties")), nz(fields.get("profession")),
                nz(fields.get("residential_address")), nz(fields.get("domicile_address")));
        for (String plate : Identity.extractPlates(prose)) {
            idx.indexPlate(plate, posting);
        }
        for (String p : Identity.extractPhones(prose)) {
            if (!p.equals(phone) && !p.equals(alt)) {
                idx.indexPhone(p, posting);
            }
        }
        String lk = Identity.locationKey(fields.get("province"), fields.get("district"),
                fields.get("sector"), fields.get("cell"), fields.get("village"));
        if (lk != null) {
            idx.indexLocationKey(lk, posting);
        }
    }

    // ── Helpers ────────────────────────────────────────────────────────────

    private JsonNode parse(String json) {
        JsonNode node = tryParse(json);
        return node == null ? objectMapper.createObjectNode() : node;
    }

    private JsonNode tryParse(String json) {
        if (json == null || json.isBlank()) {
            return null;
        }
        try {
            return objectMapper.readTree(json);
        } catch (Exception e) {
            return null;
        }
    }

    private static Map<String, String> flatten(JsonNode node) {
        if (node == null || !node.isObject()) {
            return Map.of();
        }
        Map<String, String> out = new LinkedHashMap<>();
        Iterator<String> names = node.fieldNames();
        while (names.hasNext()) {
            String name = names.next();
            out.put(name, Json.text(node, name));
        }
        return out;
    }

    private static String first(Map<String, String> fields, String... keys) {
        for (String k : keys) {
            String v = fields.get(k);
            if (v != null && !v.isBlank()) {
                return v;
            }
        }
        return null;
    }

    private static String nz(String v) {
        return v == null ? "" : v;
    }
}
