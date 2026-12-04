package rw.gov.ims.intel;

import rw.gov.ims.intel.model.QueryKinds;
import rw.gov.ims.util.Hashing;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Identifier normalisation and entity-resolution primitives.
 *
 * <p>Two records refer to the same real-world thing only if their <em>normalised</em>
 * identifiers agree. Everything that resolves entities routes through this class so
 * that "0788 123 456", "+250788123456" and "250-788-123-456" collapse to one phone
 * node instead of three.
 *
 * <p>These functions are deliberately conservative. A normaliser that returns null
 * produces no link at all, which is the correct failure mode here: a missed connection
 * is an investigative gap, a wrong connection is a wrong person.
 *
 * <p>Ported from {@code web/src/lib/intel/identity.ts}.
 */
public final class Identity {

    private Identity() {
    }

    /** Threshold below which two names are never treated as the same person. */
    public static final double FUZZY_MIN = 0.6;

    private static final Pattern DIACRITICS = Pattern.compile("\\p{InCombiningDiacriticalMarks}+");
    private static final Pattern NON_DIGIT = Pattern.compile("\\D");

    /** Strip diacritics. Rwandan names are typed both ways. */
    public static String deaccent(String input) {
        if (input == null) {
            return "";
        }
        return DIACRITICS.matcher(Normalizer.normalize(input, Normalizer.Form.NFD)).replaceAll("");
    }

    // ── Phone ──────────────────────────────────────────────────────────────

    /**
     * Rwandan MSISDN → canonical 9-digit national form (e.g. {@code 788123456}).
     *
     * <p>Accepts +250…, 250…, 0… and bare 9-digit input. Anything that cannot be a
     * Rwandan subscriber number is returned digits-only when it is long enough to be a
     * phone number at all, so foreign numbers still resolve against themselves — they
     * just do not get the +250 treatment.
     */
    public static String normalizePhone(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String d = NON_DIGIT.matcher(raw).replaceAll("");
        if (d.isEmpty()) {
            return null;
        }

        if (d.length() == 12 && d.startsWith("250")) {
            d = d.substring(3);
        } else if (d.length() == 13 && d.startsWith("0250")) {
            d = d.substring(4);
        } else if (d.length() == 10 && d.startsWith("0")) {
            d = d.substring(1);
        }

        if (d.length() == 9) {
            return d;
        }
        // Below 7 digits the false-match rate is unacceptable — dates, amounts, ages.
        if (d.length() >= 7 && d.length() <= 15) {
            return d;
        }
        return null;
    }

    /** Display grouping: 078 812 3456. */
    public static String formatPhone(String normalized) {
        if (normalized != null && normalized.length() == 9) {
            return "0" + normalized.substring(0, 2) + " " + normalized.substring(2, 5)
                    + " " + normalized.substring(5);
        }
        return normalized;
    }

    // ── Email ──────────────────────────────────────────────────────────────

    private static final Pattern EMAIL_RE = Pattern.compile("^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$");

    public static String normalizeEmail(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String e = raw.trim().toLowerCase(Locale.ROOT);
        return EMAIL_RE.matcher(e).matches() ? e : null;
    }

    // ── National ID / passport ─────────────────────────────────────────────

    /**
     * The Rwandan NID is 16 digits. The system never stores the plaintext — only
     * SHA-256 of the digits-only string in {@code suspects.national_id_hash}. This
     * mirrors that convention exactly so intel lookups match existing rows.
     */
    public static String normalizeNid(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String d = NON_DIGIT.matcher(raw).replaceAll("");
        return d.length() >= 8 ? d : null;
    }

    public static String hashNid(String digits) {
        return Hashing.sha256Hex(digits);
    }

    /** Masked form — the only NID representation that may ever reach a response. */
    public static String maskNid(String digits) {
        String tail = digits.length() >= 4 ? digits.substring(digits.length() - 4) : digits;
        return "••••••••••••" + tail;
    }

    private static final Pattern PASSPORT_STRIP = Pattern.compile("[^A-Z0-9]");
    private static final Pattern HAS_LETTER = Pattern.compile("[A-Z]");

    public static String normalizePassport(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String p = PASSPORT_STRIP.matcher(raw.trim().toUpperCase(Locale.ROOT)).replaceAll("");
        if (p.length() < 6 || p.length() > 12) {
            return null;
        }
        // Passport numbers are alphanumeric and must contain at least one letter,
        // otherwise it is an NID that lost its formatting.
        return HAS_LETTER.matcher(p).find() ? p : null;
    }

    // ── Vehicle registration ───────────────────────────────────────────────

    private static final Pattern PLATE_CIVILIAN =
            Pattern.compile("\\b(R[A-Z]{2})[\\s-]?(\\d{3})[\\s-]?([A-Z])\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern PLATE_OFFICIAL =
            Pattern.compile("\\b(GR|CD|IT|UN|RDF|RNP|RIB)[\\s-]?(\\d{2,5})[\\s-]?([A-Z]?)\\b",
                    Pattern.CASE_INSENSITIVE);
    private static final Pattern PLATE_CIVILIAN_EXACT = Pattern.compile("^R[A-Z]{2}\\d{3}[A-Z]$");
    private static final Pattern PLATE_OFFICIAL_EXACT =
            Pattern.compile("^(GR|CD|IT|UN|RDF|RNP|RIB)\\d{2,5}[A-Z]?$");

    public static String normalizePlate(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String p = PASSPORT_STRIP.matcher(raw.toUpperCase(Locale.ROOT)).replaceAll("");
        if (p.length() < 5 || p.length() > 10) {
            return null;
        }
        if (PLATE_CIVILIAN_EXACT.matcher(p).matches() || PLATE_OFFICIAL_EXACT.matcher(p).matches()) {
            return p;
        }
        return null;
    }

    /**
     * Pull every plate-shaped token out of a block of free text.
     *
     * <p>There is no vehicle column anywhere in the schema — vehicles are recorded in
     * prose ({@code suspects.notes}, exhibit descriptions, the declared-properties
     * field of a civil profile). Extracting them is the only way to satisfy the
     * vehicle-node requirement without adding a duplicate store, and it stays traceable
     * because the surrounding record is kept as the provenance.
     */
    public static List<String> extractPlates(String text) {
        if (text == null || text.isBlank()) {
            return List.of();
        }
        Set<String> out = new LinkedHashSet<>();
        for (Pattern re : List.of(PLATE_CIVILIAN, PLATE_OFFICIAL)) {
            Matcher m = re.matcher(text);
            while (m.find()) {
                String plate = normalizePlate(m.group());
                if (plate != null) {
                    out.add(plate);
                }
            }
        }
        return new ArrayList<>(out);
    }

    private static final Pattern PHONE_IN_TEXT =
            Pattern.compile("(?:\\+?250[\\s-]?)?0?7[\\s-]?\\d{1}[\\s-]?\\d{3}[\\s-]?\\d{3}\\b");

    /** Pull phone-shaped tokens out of free text (same rationale as extractPlates). */
    public static List<String> extractPhones(String text) {
        if (text == null || text.isBlank()) {
            return List.of();
        }
        Set<String> out = new LinkedHashSet<>();
        Matcher m = PHONE_IN_TEXT.matcher(text);
        while (m.find()) {
            String p = normalizePhone(m.group());
            if (p != null && p.startsWith("7")) {
                out.add(p);
            }
        }
        return new ArrayList<>(out);
    }

    // ── Names ──────────────────────────────────────────────────────────────

    private static final Set<String> NAME_NOISE = Set.of(
            "MR", "MRS", "MS", "DR", "PROF", "HON", "SGT", "INSP", "CPL", "CAPT", "COL",
            "MAJ", "LT", "GEN", "OFFICER", "THE", "AND", "OF");

    /**
     * Words that mean "we do not know who this is".
     *
     * <p>These are not names and must never become a name key. Without this guard the
     * whole system collapses every unidentified person in every case file onto one
     * node — a report person recorded as "Unknown (under identification)" in a RIB file
     * and another in an RNP file would resolve to the same entity, and the graph would
     * assert that two unrelated investigations share a suspect. That is precisely the
     * wrong-person link entity resolution exists to prevent, so a name containing any
     * of these tokens yields no key at all and the record simply does not participate
     * in name-based matching.
     *
     * <p>"DOE" covers "John Doe"; "JOHN" is deliberately absent because it is a real
     * given name on its own.
     */
    private static final Set<String> PLACEHOLDER_NAMES = Set.of(
            "UNKNOWN", "UNIDENTIFIED", "UNNAMED", "ANONYMOUS", "IDENTIFICATION",
            "UNDISCLOSED", "WITHHELD", "PENDING", "NONE", "NIL", "TBD", "TBC", "DOE");

    private static final Pattern NON_ALPHA = Pattern.compile("[^A-Z\\s]");
    private static final Pattern WHITESPACE = Pattern.compile("\\s+");

    /**
     * Canonical name key used for entity resolution.
     *
     * <p>Rwandan records are inconsistent about order — "MUKABARISA Chantal" and
     * "Chantal MUKABARISA" are the same person — so tokens are sorted. Diacritics and
     * punctuation are stripped and honorifics dropped.
     *
     * @return null for placeholder names; see {@link #PLACEHOLDER_NAMES}
     */
    public static String nameKey(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String cleaned = NON_ALPHA.matcher(deaccent(raw).toUpperCase(Locale.ROOT)).replaceAll(" ");
        List<String> tokens = new ArrayList<>();
        for (String t : WHITESPACE.split(cleaned.trim())) {
            if (t.length() > 1 && !NAME_NOISE.contains(t)) {
                tokens.add(t);
            }
        }
        if (tokens.isEmpty()) {
            return null;
        }
        for (String t : tokens) {
            if (PLACEHOLDER_NAMES.contains(t)) {
                return null;
            }
        }
        tokens.sort(String::compareTo);
        return String.join(" ", tokens);
    }

    public static List<String> nameTokens(String raw) {
        String k = nameKey(raw);
        return k == null ? List.of() : Arrays.asList(k.split(" "));
    }

    /** Levenshtein distance — used only for short name tokens. */
    private static int levenshtein(String a, String b) {
        if (a.equals(b)) {
            return 0;
        }
        if (a.isEmpty()) {
            return b.length();
        }
        if (b.isEmpty()) {
            return a.length();
        }
        int[] prev = new int[b.length() + 1];
        for (int i = 0; i <= b.length(); i++) {
            prev[i] = i;
        }
        for (int i = 1; i <= a.length(); i++) {
            int[] cur = new int[b.length() + 1];
            cur[0] = i;
            for (int j = 1; j <= b.length(); j++) {
                cur[j] = Math.min(Math.min(prev[j] + 1, cur[j - 1] + 1),
                        prev[j - 1] + (a.charAt(i - 1) == b.charAt(j - 1) ? 0 : 1));
            }
            prev = cur;
        }
        return prev[b.length()];
    }

    /**
     * Name similarity in 0–1.
     *
     * <p>Jaccard over sorted tokens, with near-miss tokens (edit distance 1 on tokens
     * of 5+ characters) counted as partial matches so transliteration variants —
     * "MUKABARISA" / "MUKABALISA", the r/l alternation that is extremely common in
     * Kinyarwanda records — still resolve. Below {@link #FUZZY_MIN} nothing is linked.
     */
    public static double nameSimilarity(String a, String b) {
        List<String> ta = nameTokens(a);
        List<String> tb = nameTokens(b);
        if (ta.isEmpty() || tb.isEmpty()) {
            return 0;
        }

        Set<String> setB = new LinkedHashSet<>(tb);
        double matched = 0;
        for (String t : ta) {
            if (setB.contains(t)) {
                matched += 1;
                continue;
            }
            if (t.length() >= 5) {
                for (String u : tb) {
                    if (Math.abs(u.length() - t.length()) <= 1 && u.length() >= 5
                            && levenshtein(t, u) == 1) {
                        matched += 0.85;
                        break;
                    }
                }
            }
        }
        Set<String> union = new LinkedHashSet<>(ta);
        union.addAll(tb);
        return union.isEmpty() ? 0 : Math.min(1, matched / union.size());
    }

    // ── Location ───────────────────────────────────────────────────────────

    /**
     * Canonical key for an administrative location.
     *
     * <p>Village names repeat across the country, so the key always carries the whole
     * chain it was given. A village-level key and a district-level key for the same
     * place are deliberately distinct nodes — merging them would invent precision the
     * source record never had.
     */
    public static String locationKey(String province, String district, String sector,
                                     String cell, String village) {
        List<String> chain = new ArrayList<>();
        for (String part : List.of(nz(province), nz(district), nz(sector), nz(cell), nz(village))) {
            String v = deaccent(part).trim().toUpperCase(Locale.ROOT);
            if (!v.isEmpty()) {
                chain.add(v);
            }
        }
        return chain.isEmpty() ? null : String.join(" / ", chain);
    }

    private static final Pattern PLACE_STRIP = Pattern.compile("[^A-Z0-9\\s/]");

    /** Free-text place (e.g. {@code cases.location_name}) → comparable key. */
    public static String placeKey(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String k = PLACE_STRIP.matcher(deaccent(raw).trim().toUpperCase(Locale.ROOT)).replaceAll(" ");
        k = WHITESPACE.matcher(k).replaceAll(" ").trim();
        return k.length() >= 3 ? k : null;
    }

    /** Round GPS to ~11 m so repeated readings of one place collapse to one node. */
    public static String geoKey(double lat, double lng) {
        return String.format(Locale.ROOT, "%.4f,%.4f", lat, lng);
    }

    // ── Query classification ───────────────────────────────────────────────

    private static final Pattern DATE_RE = Pattern.compile("^\\d{4}-\\d{2}(-\\d{2})?$");
    private static final Pattern CASE_REF_RE =
            Pattern.compile("^RWA-[A-Z]{3,4}-\\d{4}-\\d{3,6}$", Pattern.CASE_INSENSITIVE);
    private static final Pattern IMS_REF_RE =
            Pattern.compile("^RWA-IMS-\\d{4}-\\d{3,6}$", Pattern.CASE_INSENSITIVE);
    private static final Pattern HAS_ALPHA = Pattern.compile("[a-zA-Z]");

    /**
     * Decide which lookups a raw query string should drive.
     *
     * <p>Returns every plausible kind rather than forcing one guess — the search runs
     * all of them and merges. "0788123456" is a phone, a 16-digit string is an NID, and
     * where the length is ambiguous both are offered.
     */
    public static List<String> classifyQuery(String raw) {
        String q = raw == null ? "" : raw.trim();
        if (q.isEmpty()) {
            return List.of();
        }
        List<String> kinds = new ArrayList<>();

        boolean isImsRef = IMS_REF_RE.matcher(q).matches();
        if (isImsRef) {
            kinds.add(QueryKinds.IMS_REFERENCE);
        }
        if (CASE_REF_RE.matcher(q).matches() && !isImsRef) {
            kinds.add(QueryKinds.CASE_REFERENCE);
        }
        if (DATE_RE.matcher(q).matches()) {
            kinds.add(QueryKinds.DATE);
        }
        if (normalizeEmail(q) != null) {
            kinds.add(QueryKinds.EMAIL);
        }
        if (normalizePlate(q) != null) {
            kinds.add(QueryKinds.VEHICLE);
        }

        String digits = NON_DIGIT.matcher(q).replaceAll("");
        boolean mostlyDigits = digits.length() >= WHITESPACE.matcher(q).replaceAll("").length() - 3;

        if (mostlyDigits && digits.length() >= 8) {
            if (digits.length() >= 13) {
                kinds.add(QueryKinds.NID);
            } else {
                if (normalizePhone(q) != null) {
                    kinds.add(QueryKinds.PHONE);
                }
                kinds.add(QueryKinds.NID);
            }
        }

        if (normalizePassport(q) != null) {
            kinds.add(QueryKinds.PASSPORT);
        }

        if (HAS_ALPHA.matcher(q).find()
                && !kinds.contains(QueryKinds.IMS_REFERENCE)
                && !kinds.contains(QueryKinds.CASE_REFERENCE)) {
            kinds.add(QueryKinds.NAME);
            kinds.add(QueryKinds.LOCATION);
        }
        if (kinds.isEmpty()) {
            kinds.add(QueryKinds.FREE);
        }
        return kinds;
    }

    private static String nz(String v) {
        return v == null ? "" : v;
    }
}
