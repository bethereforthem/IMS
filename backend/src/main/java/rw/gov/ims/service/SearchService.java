package rw.gov.ims.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.domain.Case;
import rw.gov.ims.domain.PersonProfile;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.repository.CaseRepository;
import rw.gov.ims.repository.PersonProfileRepository;
import rw.gov.ims.repository.SuspectRepository;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.CaseAccess;
import rw.gov.ims.security.Rbac;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * The global search bar: people and cases in one lookup.
 *
 * <p>Each half is permission-gated independently, so a role holding only one of
 * {@code suspects:read} / {@code cases:read} gets that half and an empty other, rather
 * than a refusal.
 */
@Service
@Slf4j
public class SearchService {

    private static final int MIN_TERM_LENGTH = 2;
    private static final int RESULT_LIMIT = 8;

    /** Below this many digits a numeric query is a reference, not a National ID. */
    private static final int MIN_NID_DIGITS = 8;

    /**
     * The digit window treated as a telephone number.
     *
     * <p>A Rwandan mobile is 10 digits locally (07…) or 12 with the country code
     * (+250 7…). The upper bound keeps a 16-digit National ID out of the telephone
     * path — it is already handled by the hash lookup, and suffix-matching it against
     * phone numbers would produce matches that mean nothing.
     */
    private static final int MIN_PHONE_DIGITS = 9;
    private static final int MAX_PHONE_DIGITS = 13;

    /** Compared on the last nine digits, so 0788… and +250788… are one subscriber. */
    private static final int PHONE_SUFFIX_DIGITS = 9;

    private final SuspectRepository suspects;
    private final CaseRepository cases;
    private final PersonProfileRepository profiles;

    public SearchService(SuspectRepository suspects, CaseRepository cases,
                         PersonProfileRepository profiles) {
        this.suspects = suspects;
        this.cases = cases;
        this.profiles = profiles;
    }

    public record Results(List<Map<String, Object>> suspects, List<Map<String, Object>> cases) {
    }

    @Transactional(readOnly = true)
    public Results search(AuthPayload user, String query) {
        String q = query == null ? "" : query.trim();
        if (q.length() < MIN_TERM_LENGTH) {
            return new Results(List.of(), List.of());
        }

        // Commas, parentheses and wildcards are stripped rather than escaped: they
        // terminate a filter list in the previous query language, so a search box
        // could otherwise append predicates of its own.
        String term = q.replaceAll("[%,()]", " ").trim();
        if (term.length() < MIN_TERM_LENGTH) {
            return new Results(List.of(), List.of());
        }

        boolean canSuspects = user.can("suspects:read");
        boolean canCases = user.can("cases:read");
        if (!canSuspects && !canCases) {
            throw ApiException.forbidden("Insufficient permissions");
        }

        List<Map<String, Object>> people = canSuspects ? findPeople(user, q, term) : List.of();
        List<Map<String, Object>> matters = canCases ? findCases(user, term) : List.of();

        return new Results(people, matters);
    }

    /**
     * People by name, IMS reference, or National ID.
     *
     * <p>A National ID is never stored in plaintext, so a numeric query is hashed the
     * same way the registry stores it — SHA-256 over the digits-only string — and
     * matched exactly. Short numbers are treated as a reference fragment instead: an
     * eight-digit floor keeps a three-digit search from being hashed and silently
     * matching nothing.
     */
    private List<Map<String, Object>> findPeople(AuthPayload user, String rawQuery, String term) {
        List<String> clearances = Rbac.allowedClearances(user.clearance());

        List<Suspect> byText = suspects.quickSearch(term, clearances, RESULT_LIMIT);

        Map<UUID, Suspect> merged = new LinkedHashMap<>();
        byText.forEach(s -> merged.put(s.getId(), s));

        String digits = rawQuery.replaceAll("\\D", "");
        if (digits.length() >= MIN_NID_DIGITS) {
            for (Suspect s : suspects.findByNationalIdHash(sha256(digits))) {
                // The hash match still has to clear the caller's clearance — knowing
                // someone's National ID is not authority to read their file.
                if (clearances.contains(s.getClearanceLevel())) {
                    merged.putIfAbsent(s.getId(), s);
                }
            }
        }

        // Telephone. A number is often the only identifier an officer has from a
        // witness, and it lives in person_profiles rather than on the registry row, so
        // a name-and-reference search alone never found it.
        //
        // The 9-13 digit window is deliberate: below MIN_NID_DIGITS the query is a
        // reference fragment, and above 13 it is a National ID rather than a phone
        // number, which is already handled above and must not also be suffix-matched
        // against telephones.
        if (digits.length() >= MIN_PHONE_DIGITS && digits.length() <= MAX_PHONE_DIGITS) {
            String suffix = digits.substring(Math.max(0, digits.length() - PHONE_SUFFIX_DIGITS));
            try {
                for (PersonProfile profile : profiles.findByTelephoneDigits(suffix, RESULT_LIMIT)) {
                    suspects.findById(profile.getSuspectId()).ifPresent(s -> {
                        if (clearances.contains(s.getClearanceLevel())) {
                            merged.putIfAbsent(s.getId(), s);
                        }
                    });
                }
            } catch (RuntimeException e) {
                // person_profile_migration.sql not applied. Degrade to name and NID
                // rather than failing a search an investigator is mid-way through.
                log.debug("Telephone search unavailable: {}", e.toString());
            }
        }

        List<Map<String, Object>> out = new ArrayList<>();
        for (Suspect s : merged.values()) {
            if (out.size() >= RESULT_LIMIT) {
                break;
            }
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("id", s.getId());
            row.put("full_name", s.getFullName());
            row.put("ims_reference", s.getImsReference());
            row.put("status", s.getStatus());
            row.put("threat_level", s.getThreatLevel());
            row.put("owning_institution", s.getOwningInstitution());
            row.put("clearance_level", s.getClearanceLevel());
            // The results list reads this alias rather than the column name.
            row.put("institution_classification", s.getOwningInstitution());
            out.add(row);
        }
        return out;
    }

    private List<Map<String, Object>> findCases(AuthPayload user, String term) {
        String scope = CaseAccess.CROSS_INSTITUTION.contains(user.institution())
                ? null
                : user.institution();

        List<Map<String, Object>> out = new ArrayList<>();
        for (Case c : cases.quickSearch(term, Rbac.allowedClearances(user.clearance()), scope, RESULT_LIMIT)) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("id", c.getId());
            row.put("case_reference", c.getCaseReference());
            row.put("title", c.getTitle());
            row.put("status", c.getStatus());
            row.put("clearance_level", c.getClearanceLevel());
            row.put("lead_institution", c.getLeadInstitution());
            row.put("classification", c.getClearanceLevel());
            out.add(row);
        }
        return out;
    }

    /** Hex SHA-256 — the convention the registry and every NID scan path share. */
    private static String sha256(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                hex.append(Character.forDigit((b >> 4) & 0xF, 16));
                hex.append(Character.forDigit(b & 0xF, 16));
            }
            return hex.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }
}
