package rw.gov.ims.service;

import org.springframework.data.domain.Page;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.Pagination;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.Alert;
import rw.gov.ims.domain.BorderVerification;
import rw.gov.ims.domain.IntelligenceEvent;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.domain.Warrant;
import rw.gov.ims.repository.AlertRepository;
import rw.gov.ims.repository.BorderVerificationRepository;
import rw.gov.ims.repository.IntelligenceEventRepository;
import rw.gov.ims.repository.SuspectRepository;
import rw.gov.ims.repository.WarrantRepository;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.util.Hashing;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Document checks at a border post.
 *
 * <p>Every check is logged whatever the outcome — a clean crossing is as much a part of
 * the record as a flagged one.
 */
@Service
public class BorderService {

    private final SuspectRepository suspects;
    private final WarrantRepository warrants;
    private final BorderVerificationRepository verifications;
    private final IntelligenceEventRepository events;
    private final AlertRaiser alertRaiser;
    private final AuditService audit;
    private final ClearanceCheckService clearance;
    private final SightingRecorder sightings;

    public BorderService(SuspectRepository suspects, WarrantRepository warrants,
                         BorderVerificationRepository verifications,
                         IntelligenceEventRepository events, AlertRaiser alertRaiser,
                         AuditService audit, ClearanceCheckService clearance,
                         SightingRecorder sightings) {
        this.suspects = suspects;
        this.warrants = warrants;
        this.verifications = verifications;
        this.events = events;
        this.alertRaiser = alertRaiser;
        this.audit = audit;
        this.clearance = clearance;
        this.sightings = sightings;
    }

    public record VerificationPage(List<BorderVerification> verifications,
                                   long total,
                                   int page,
                                   int limit,
                                   int pages) {
    }

    /** The verification log, always scoped to the caller's own institution. */
    @Transactional(readOnly = true)
    public VerificationPage log(AuthPayload user, String status, String docType, boolean mine,
                                OffsetDateTime from, OffsetDateTime to, Pagination pagination) {
        int limit = Math.min(50, Math.max(1, pagination.pageSize()));

        Page<BorderVerification> page = verifications.search(
                user.institution(), mine ? user.userId() : null,
                blankToNull(status), blankToNull(docType), from, to,
                org.springframework.data.domain.PageRequest.of(pagination.offset() / limit, limit));

        return new VerificationPage(page.getContent(), page.getTotalElements(),
                pagination.page(), limit, page.getTotalPages());
    }

    /**
     * Check a document and record the crossing.
     *
     * <p>Four independent lookups decide the outcome: the registry, active warrants,
     * the watchlists and Interpol notices. Each is a counting or list query rather than
     * a single-row fetch — a lookup that throws when a person has two warrants gets
     * read by the caller as "no warrant", which at a border post means a wanted person
     * walks through.
     */
    @Transactional
    public Map<String, Object> verify(AuthPayload user, Map<String, Object> body, RequestContext ctx) {
        String docType = asString(body.get("doc_type"));
        if (isBlank(docType)) {
            throw ApiException.badRequest("doc_type is required");
        }

        boolean scanFailed = asBoolean(body.get("scan_failed"));
        String docNumber = trimToNull(asString(body.get("doc_number")));
        String fullName = trimToNull(asString(body.get("full_name")));

        if (!scanFailed && docNumber == null && fullName == null) {
            throw ApiException.badRequest("doc_number or full_name required unless scan_failed");
        }

        // The digits are needed to hash for the lookup, and must reach nothing else.
        // For a national identity card the document number IS a National ID, so
        // storing it — in doc_number, in the OCR dump, in an event note or in an alert
        // message — puts the plaintext in the database that global rule 4 forbids it
        // from. Everything persisted or displayed below uses `storedDocNumber`; only
        // the hash lookup sees the digits.
        boolean nationalId = "NATIONAL_ID".equals(docType);
        String storedDocNumber = (nationalId && docNumber != null)
                ? maskId(docNumber) : docNumber;

        boolean suspectMatch = false;
        boolean warrantMatch = false;
        boolean watchlistMatch = false;
        boolean interpolMatch = false;
        UUID imsSuspectId = null;

        if (docNumber != null && !scanFailed) {
            // The document number could be a National ID (stored only as a hash) or a
            // passport number (stored plain), so both are tried.
            List<Suspect> matches = suspects.findForBorderCheck(
                    Hashing.sha256Hex(docNumber), docNumber);
            if (!matches.isEmpty()) {
                Suspect suspect = matches.get(0);
                suspectMatch = true;
                imsSuspectId = suspect.getId();

                // The same assessment the checkpoint check runs (P10), so a border post
                // and a checkpoint cannot disagree about the person in front of them.
                // The four booleans this endpoint reports are unchanged — the assessment
                // finds more than they carry, and the surplus is deliberately not
                // surfaced here, because these fields are also columns on
                // border_verifications and widening them would rewrite the log's meaning.
                List<String> kinds = clearance.assess(suspect).kinds();
                warrantMatch = kinds.contains(AdverseRecordService.KIND_WARRANT);
                watchlistMatch = kinds.contains(AdverseRecordService.KIND_WATCHLIST);
                interpolMatch = kinds.contains(AdverseRecordService.KIND_INTERPOL);
            }
        }

        LocalDate expiry = parseDate(asString(body.get("expiry_date")));
        boolean docExpired = expiry != null && expiry.isBefore(LocalDate.now());

        String verificationStatus = "CLEAN";
        String riskLevel = "LOW";
        if (scanFailed) {
            verificationStatus = "SCAN_FAILED";
            riskLevel = "MEDIUM";
        } else if (suspectMatch || warrantMatch || watchlistMatch || interpolMatch) {
            verificationStatus = "FLAGGED";
            riskLevel = (warrantMatch || interpolMatch) ? "CRITICAL" : "HIGH";
        } else if (docExpired) {
            verificationStatus = "EXPIRED_DOC";
            riskLevel = "MEDIUM";
        }

        String borderPost = trimToNull(asString(body.get("border_post")));
        UUID alertId = null;

        if ("FLAGGED".equals(verificationStatus) && imsSuspectId != null) {
            alertId = raiseBorderAlert(user, imsSuspectId, docType, storedDocNumber, borderPost,
                    riskLevel, suspectMatch, warrantMatch, watchlistMatch, interpolMatch, body);
        }

        BorderVerification verification = new BorderVerification();
        verification.setDocType(docType);
        verification.setDocNumber(storedDocNumber);
        verification.setFullName(fullName != null ? fullName : joinName(body));
        verification.setFirstName(trimToNull(asString(body.get("first_name"))));
        verification.setLastName(trimToNull(asString(body.get("last_name"))));
        verification.setDateOfBirth(parseDate(asString(body.get("date_of_birth"))));
        verification.setNationality(trimToNull(asString(body.get("nationality"))));
        verification.setGender(trimToNull(asString(body.get("gender"))));
        verification.setExpiryDate(expiry);
        verification.setIssuingCountry(trimToNull(asString(body.get("issuing_country"))));
        verification.setIssuingAuthority(trimToNull(asString(body.get("issuing_authority"))));
        verification.setMrzLine1(trimToNull(asString(body.get("mrz_line1"))));
        verification.setMrzLine2(trimToNull(asString(body.get("mrz_line2"))));
        // Never for a national identity card. The dump is unstructured free text
        // carrying the sixteen digits, usually more than once and often mangled, and
        // no redaction of a field like that can be trusted to have caught every copy.
        // A passport number the schema already permits in the clear, so a passport
        // scan keeps the dump that would explain a bad read.
        verification.setRawOcrText(nationalId
                ? null : trimToNull(asString(body.get("raw_ocr_text"))));
        verification.setScanMethod(orDefault(asString(body.get("scan_method")), "MANUAL"));
        verification.setOcrConfidence(asDecimal(body.get("ocr_confidence")));
        verification.setScanFailed(scanFailed);
        verification.setScanFailureReason(trimToNull(asString(body.get("scan_failure_reason"))));
        verification.setImsSuspectId(imsSuspectId);
        verification.setSuspectMatch(suspectMatch);
        verification.setWarrantMatch(warrantMatch);
        verification.setWatchlistMatch(watchlistMatch);
        verification.setInterpolMatch(interpolMatch);
        verification.setVerificationStatus(verificationStatus);
        verification.setRiskLevel(riskLevel);
        verification.setAlertId(alertId);
        verification.setNotes(trimToNull(asString(body.get("notes"))));
        verification.setOfficerId(user.userId());
        verification.setBadgeNumber(user.badgeNumber());
        verification.setInstitution(user.institution());
        verification.setDeviceType(trimToNull(asString(body.get("device_type"))));
        verification.setDeviceInfo(trimToNull(asString(body.get("device_info"))));
        verification.setIpAddress(ctx == null ? null : ctx.ipAddress());
        verification.setBorderPost(borderPost);
        verification.setLocationLat(asDecimal(body.get("location_lat")));
        verification.setLocationLng(asDecimal(body.get("location_lng")));
        verification.setVerifiedAt(OffsetDateTime.now());

        BorderVerification saved = verifications.save(verification);

        audit.event("BORDER_VERIFY", "CREATE")
                .actor(user).target("border_verification", saved.getId())
                .after(Map.of("verification_status", verificationStatus, "risk_level", riskLevel,
                        "doc_type", docType, "suspect_match", suspectMatch,
                        "warrant_match", warrantMatch))
                .context(ctx).save();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("verification_id", saved.getId());
        out.put("verification_status", verificationStatus);
        out.put("risk_level", riskLevel);
        out.put("doc_expired", docExpired);
        out.put("suspect_match", suspectMatch);
        out.put("warrant_match", warrantMatch);
        out.put("watchlist_match", watchlistMatch);
        out.put("interpol_match", interpolMatch);
        out.put("alert_id", alertId);
        out.put("suspect", imsSuspectId == null ? null : subjectDetail(imsSuspectId));
        out.put("verified_at", saved.getVerifiedAt());
        return out;
    }

    private UUID raiseBorderAlert(AuthPayload user, UUID suspectId, String docType,
                                  String docNumber, String borderPost, String riskLevel,
                                  boolean suspectMatch, boolean warrantMatch,
                                  boolean watchlistMatch, boolean interpolMatch,
                                  Map<String, Object> body) {
        try {
            IntelligenceEvent event = new IntelligenceEvent();
            event.setSourceTag("BORDER_SCAN");
            event.setSuspectId(suspectId);
            event.setOfficerId(user.userId());
            event.setInstitution(user.institution());
            event.setLocationLat(asDecimal(body.get("location_lat")));
            event.setLocationLng(asDecimal(body.get("location_lng")));
            event.setLocationDescription(borderPost == null ? null : "Border post: " + borderPost);
            event.setCriminalRecordFound(true);
            event.setAlertGenerated(false);
            event.setConfidence(BigDecimal.ONE);
            event.setNotes("Document scan: " + docType + " " + (docNumber == null ? "" : docNumber) + ". "
                    + (warrantMatch ? "ACTIVE WARRANT. " : "")
                    + (interpolMatch ? "INTERPOL NOTICE. " : ""));
            event.setEventTimestamp(OffsetDateTime.now());
            event.setCreatedAt(OffsetDateTime.now());
            // Committed first, so the alert below can reference it — see
            // SightingRecorder. BORDER_SCAN above is a separate, pre-existing problem:
            // it is absent from the source_tag enum, so this insert fails regardless.
            UUID savedEventId = sightings.record(event);

            List<String> reasons = new ArrayList<>();
            if (warrantMatch) {
                reasons.add("ACTIVE WARRANT");
            }
            if (interpolMatch) {
                reasons.add("INTERPOL NOTICE");
            }
            if (watchlistMatch) {
                reasons.add("ON WATCHLIST");
            }
            if (suspectMatch) {
                reasons.add("KNOWN SUSPECT");
            }

UUID alertId = alertRaiser.raiseBroadcast(savedEventId, suspectId, riskLevel,
                    "BORDER_SCAN", "BORDER ALERT — " + String.join(" · ", reasons),
                    user.institution() + " border officer scanned a document ("
                            + docType + ": " + (docNumber == null ? "unknown" : docNumber)
                            + ") that matches a flagged individual. " + String.join(". ", reasons) + "."
                            + (borderPost == null ? "" : " Location: " + borderPost + "."),
                    true, null, OffsetDateTime.now());

            if (alertId != null) {
                sightings.markAlerted(savedEventId);
            }
            return alertId;
        } catch (RuntimeException e) {
            // The crossing is still logged; losing the notification must not lose it.
            return null;
        }
    }

    /** The subject as the border screen displays them, with their live warrants. */
    private Map<String, Object> subjectDetail(UUID suspectId) {
        Suspect s = suspects.findById(suspectId).orElse(null);
        if (s == null) {
            return null;
        }
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", s.getId());
        m.put("ims_reference", s.getImsReference());
        m.put("first_name", s.getFirstName());
        m.put("last_name", s.getLastName());
        m.put("status", s.getStatus());
        m.put("threat_level", s.getThreatLevel());
        m.put("date_of_birth", s.getDateOfBirth());
        m.put("nationality", s.getNationality());
        m.put("passport_number", s.getPassportNumber());

        List<Map<String, Object>> live = new ArrayList<>();
        for (Warrant w : warrants.findBySuspectIdInAndActiveTrue(List.of(suspectId))) {
            if (live.size() >= 3) {
                break;
            }
            Map<String, Object> wm = new LinkedHashMap<>();
            wm.put("id", w.getId());
            wm.put("warrant_type", w.getWarrantType());
            wm.put("charges", w.getCharges());
            wm.put("issued_at", w.getIssuedAt());
            wm.put("active", w.isActive());
            live.add(wm);
        }
        m.put("active_warrants", live);
        return m;
    }

    private static String joinName(Map<String, Object> body) {
        String first = trimToNull(asString(body.get("first_name")));
        String last = trimToNull(asString(body.get("last_name")));
        if (first == null && last == null) {
            return null;
        }
        return ((first == null ? "" : first) + " " + (last == null ? "" : last)).trim();
    }

    /**
     * Display form of an identifier — the last four digits only.
     *
     * <p>Deliberately the same shape as {@code PersonResolutionService.maskId}. An
     * officer comparing a border log against a registry record must see the same
     * masked number in both, or they will read one person's two records as two people.
     *
     * <p>Anything too short to be a National ID is left alone: masking a five-digit
     * reference destroys it and protects nobody.
     */
    private static String maskId(String raw) {
        String digits = raw.replaceAll("\\D", "");
        if (digits.length() < 8) {
            return raw;
        }
        return "••••" + digits.substring(digits.length() - 4);
    }

    private static LocalDate parseDate(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return LocalDate.parse(raw.length() > 10 ? raw.substring(0, 10) : raw);
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static BigDecimal asDecimal(Object v) {
        if (v == null) {
            return null;
        }
        if (v instanceof Number n) {
            return new BigDecimal(n.toString());
        }
        String s = String.valueOf(v).trim();
        if (s.isEmpty() || "null".equals(s)) {
            return null;
        }
        try {
            return new BigDecimal(s);
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private static boolean asBoolean(Object v) {
        if (v instanceof Boolean b) {
            return b;
        }
        return v != null && Boolean.parseBoolean(String.valueOf(v));
    }

    private static String asString(Object v) {
        return v == null ? null : String.valueOf(v);
    }

    private static String trimToNull(String v) {
        if (v == null) {
            return null;
        }
        String t = v.trim();
        return t.isEmpty() || "null".equals(t) ? null : t;
    }

    private static boolean isBlank(String v) {
        return v == null || v.isBlank();
    }

    private static String blankToNull(String v) {
        return isBlank(v) ? null : v;
    }

    private static String orDefault(String v, String fallback) {
        return isBlank(v) ? fallback : v;
    }
}
