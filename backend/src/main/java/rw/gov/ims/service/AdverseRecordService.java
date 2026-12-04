package rw.gov.ims.service;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.domain.ConvocationRecord;
import rw.gov.ims.domain.InterpolNotice;
import rw.gov.ims.domain.ServiceDesertion;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.domain.Warrant;
import rw.gov.ims.repository.ConvocationRecordRepository;
import rw.gov.ims.repository.InterpolNoticeRepository;
import rw.gov.ims.repository.ServiceDesertionRepository;
import rw.gov.ims.repository.SuspectRepository;
import rw.gov.ims.repository.WarrantRepository;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * "Does the register hold anything adverse about this person?"
 *
 * <p>One implementation of the question the whole system is built to answer. It backs
 * the transit register, which must not let somebody wanted move across the country
 * unremarked, and the checkpoint clearance check (P10), where every officer in the
 * country asks the same question about somebody standing in front of them. Writing
 * that as a second implementation is how the two would come to disagree about who is
 * clear.
 *
 * <p><b>This class answers about a person already resolved to a registry id.</b> It
 * performs no name or identifier lookup of its own, which keeps it out of the
 * enumeration-oracle business: resolving an identifier to a person is
 * {@link PersonResolutionService}'s job and carries its own exact-match rules.
 *
 * <p><b>It applies no clearance filtering, and that is deliberate.</b> A record the
 * caller may not read still means the person is not clear. Callers decide how much
 * of the finding to disclose — the transit register shows an officer everything, the
 * checkpoint check returns only as much as the caller's tier allows — but neither may
 * conclude "clear" from a record it merely could not see. Every caller must therefore
 * treat the reasons here as privileged.
 *
 * <h2>Two views of the same finding</h2>
 * <p>{@link Finding#reasons()} is prose for an officer who is cleared for all of it.
 * {@link Finding#items()} is the same findings decomposed one record at a time, each
 * carrying the classification and permission needed to read it — which is what lets
 * {@link ClearanceCheckService} disclose some of a finding and withhold the rest
 * without ever re-deciding whether the person is clear.
 */
@Service
public class AdverseRecordService {

    /** Registry statuses that are themselves adverse findings. */
    private static final List<String> ADVERSE_STATUSES = List.of("WANTED", "INTERPOL_FLAGGED");

    // Finding kinds. Strings rather than an enum because they are also written to
    // audit rows and API responses, where a renamed enum constant is a silent
    // contract break for anything already storing the old spelling.
    public static final String KIND_REGISTRY_STATUS = "REGISTRY_STATUS";
    public static final String KIND_WARRANT = "WARRANT";
    public static final String KIND_INTERPOL = "INTERPOL";
    public static final String KIND_WATCHLIST = "WATCHLIST";
    public static final String KIND_DESERTION = "DESERTION";
    public static final String KIND_CONVOCATION = "CONVOCATION";

    private final SuspectRepository suspects;
    private final WarrantRepository warrants;
    private final InterpolNoticeRepository interpol;
    private final ServiceDesertionRepository desertions;
    private final ConvocationRecordRepository convocations;

    public AdverseRecordService(SuspectRepository suspects,
                                WarrantRepository warrants,
                                InterpolNoticeRepository interpol,
                                ServiceDesertionRepository desertions,
                                ConvocationRecordRepository convocations) {
        this.suspects = suspects;
        this.warrants = warrants;
        this.interpol = interpol;
        this.desertions = desertions;
        this.convocations = convocations;
    }

    /**
     * One adverse record, with everything a caller needs to decide whether this
     * particular caller may be told about it.
     *
     * @param clearanceLevel     the record's own classification, or the subject's where
     *                           the table carries none of its own (warrants do not)
     * @param requiredPermission the permission a caller must hold to be told this record
     *                           exists, or {@code null} where the kind is disclosable to
     *                           anyone the tier allows
     * @param detail             case content — charges, circumstances, subject matter.
     *                           Never disclosed below the FULL tier.
     */
    public record Item(String kind,
                       String severity,
                       String institution,
                       OffsetDateTime recordedAt,
                       String status,
                       String reference,
                       String detail,
                       String clearanceLevel,
                       String requiredPermission) {
    }

    /**
     * What the register holds against a person.
     *
     * @param reasons human-readable findings, safe to show a cleared officer but NOT
     *                safe to return to a status-only caller
     * @param kinds   machine-readable finding types, for filtering and reporting
     * @param items   the same findings one record at a time, for callers that disclose
     *                selectively
     */
    public record Finding(boolean adverse,
                          String severity,
                          List<String> reasons,
                          List<String> kinds,
                          List<Item> items) {

        public boolean clear() {
            return !adverse;
        }
    }

    private static final Finding CLEAR =
            new Finding(false, "NONE", List.of(), List.of(), List.of());

    /**
     * Check one resolved person.
     *
     * <p>Every decision is a count or an existence test rather than a row fetch. That is
     * not a micro-optimisation: {@code watchlist_entries} has a composite primary key
     * and no {@code id} column, and selecting one made Postgres reject the whole
     * statement — so a watchlist hit was silently never detected at the border. The
     * counting form is what fixed it, and it is kept here for the same reason. Rows are
     * fetched only <em>after</em> a positive test, and only to describe a finding that
     * has already been made.
     *
     * <p>A failure in any one source is NOT swallowed. If the register cannot answer,
     * the caller must hear about it rather than receive a "clear" that only means the
     * query broke.
     */
    @Transactional(readOnly = true)
    public Finding check(UUID suspectId) {
        if (suspectId == null) {
            return CLEAR;
        }

        List<String> reasons = new ArrayList<>();
        List<String> kinds = new ArrayList<>();
        List<Item> items = new ArrayList<>();
        boolean critical = false;

        var subject = suspects.findById(suspectId).orElse(null);
        if (subject == null) {
            return CLEAR;
        }

        String subjectClearance = clearanceOf(subject);

        if (ADVERSE_STATUSES.contains(subject.getStatus())) {
            reasons.add("Registry status is " + subject.getStatus());
            kinds.add(KIND_REGISTRY_STATUS);
            critical = true;
            items.add(new Item(KIND_REGISTRY_STATUS, "CRITICAL",
                    subject.getOwningInstitution(), subject.getUpdatedAt(),
                    subject.getStatus(), subject.getImsReference(),
                    null, subjectClearance, null));
        }

        List<Warrant> activeWarrants = warrants.findBySuspectIdInAndActiveTrue(List.of(suspectId));
        if (!activeWarrants.isEmpty()) {
            reasons.add("An active warrant is outstanding");
            kinds.add(KIND_WARRANT);
            critical = true;
            for (Warrant w : activeWarrants) {
                // Warrants carry no classification of their own, so they inherit the
                // subject's. A warrant against a TOP_SECRET file is TOP_SECRET.
                items.add(new Item(KIND_WARRANT, "CRITICAL",
                        w.getIssuedBy(), w.getIssuedAt(), w.getWarrantType(),
                        w.getCaseReference(), w.getCharges(), subjectClearance, null));
            }
        }

        if (interpol.existsBySuspectId(suspectId)) {
            reasons.add("Subject of an INTERPOL notice");
            kinds.add(KIND_INTERPOL);
            critical = true;
            List<InterpolNotice> notices = interpol.findBySuspectIdAndActiveTrue(suspectId);
            if (notices.isEmpty()) {
                items.add(new Item(KIND_INTERPOL, "CRITICAL", "INTERNATIONAL",
                        null, null, null, null, subjectClearance, null));
            }
            for (InterpolNotice n : notices) {
                items.add(new Item(KIND_INTERPOL, "CRITICAL", "INTERNATIONAL",
                        atUtc(n.getIssuedAt()), n.getNoticeColor(), n.getFileNumber(),
                        n.getCharges(), subjectClearance, null));
            }
        }

        if (suspects.countWatchlistEntries(suspectId) > 0) {
            reasons.add("Named on a watchlist");
            kinds.add(KIND_WATCHLIST);
            // No row is fetched to describe it — see the method comment. The finding is
            // that the person is listed; which list, and who put them on it, is a
            // watchlist-management question and not a checkpoint one.
            items.add(new Item(KIND_WATCHLIST, "HIGH", null, null, null, null,
                    null, subjectClearance, "watchlist:read"));
        }

        // Clearance is passed as null on purpose — see the class comment. A desertion
        // the caller is not cleared to read still means this person is not clear.
        var openDesertions = desertions.findForProfile(suspectId, null).stream()
                .filter(d -> "DESERTED".equals(d.getStatus()))
                .toList();
        if (!openDesertions.isEmpty()) {
            boolean armed = openDesertions.stream().anyMatch(d -> d.isWeaponTaken());
            reasons.add("Outstanding desertion from "
                    + openDesertions.get(0).getInstitution()
                    + (armed ? " — WEAPON OUTSTANDING" : ""));
            kinds.add(KIND_DESERTION);
            if (armed) {
                critical = true;
            }
            for (ServiceDesertion d : openDesertions) {
                items.add(new Item(KIND_DESERTION,
                        d.isWeaponTaken() ? "CRITICAL" : "HIGH",
                        d.getInstitution(), atUtc(d.getDeclaredDesertedAt()),
                        d.getStatus(), d.getServiceNumber(),
                        d.getCircumstances(),
                        d.getClearanceLevel() == null ? "CONFIDENTIAL" : d.getClearanceLevel(),
                        "desertion:read"));
            }
        }

        // Convocation non-compliance is derived, never materialised: ISSUED with a
        // report_by date already past, or explicitly NON_COMPLIANT.
        if (convocations.countOutstandingForSuspect(suspectId) > 0) {
            reasons.add("Failed to answer a RIB convocation");
            kinds.add(KIND_CONVOCATION);
            for (ConvocationRecord c : convocations.findOutstandingForSuspect(suspectId)) {
                items.add(new Item(KIND_CONVOCATION, "HIGH",
                        c.getInstitution(), c.getIssuedAt(), c.getStatus(),
                        c.getConvocationReference(), c.getSubjectMatter(),
                        c.getClearanceLevel() == null ? "CONFIDENTIAL" : c.getClearanceLevel(),
                        "convocation:read"));
            }
        }

        if (reasons.isEmpty()) {
            return CLEAR;
        }
        return new Finding(true, critical ? "CRITICAL" : "HIGH",
                List.copyOf(reasons), List.copyOf(kinds), List.copyOf(items));
    }

    /**
     * The finding as a map, for embedding in an API response or an audit entry.
     *
     * <p>{@code items} is deliberately absent: this shape is the transit register's and
     * shows a cleared officer everything in prose. Selective disclosure reads
     * {@link Finding#items()} directly.
     */
    public Map<String, Object> describe(Finding finding) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("adverse", finding.adverse());
        out.put("severity", finding.severity());
        out.put("kinds", finding.kinds());
        out.put("reasons", finding.reasons());
        return out;
    }

    /** A registry record with no stated classification is treated as the least protected. */
    private static String clearanceOf(Suspect subject) {
        return subject.getClearanceLevel() == null ? "UNCLASSIFIED" : subject.getClearanceLevel();
    }

    /**
     * A date column as an instant.
     *
     * <p>Fixed to UTC, which is the zone Postgres runs in here and the one every
     * {@code current_date} comparison in the register is evaluated against. Using the
     * JVM's local zone would move a record's date by a day for anyone on the wrong
     * side of midnight.
     */
    private static OffsetDateTime atUtc(LocalDate date) {
        return date == null ? null : date.atStartOfDay().atOffset(ZoneOffset.UTC);
    }
}
