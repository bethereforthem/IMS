package rw.gov.ims.intel.registry;

import rw.gov.ims.intel.Identity;
import rw.gov.ims.intel.model.NodeIds;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * The suspect registry roster — the identity spine of the intelligence layer.
 *
 * <p>{@code suspects} is the closest thing the system has to a national person
 * registry: every institution's records hang off it, and the patrol report flow already
 * resolves community reports against it. Reusing that same registry here is what makes
 * a person discovered inside a report JSON blob land on the <em>same</em> node as the
 * registry record for that person.
 */
public class Roster {

    private final Map<String, RosterEntry> byId = new HashMap<>();
    private final Map<String, List<RosterEntry>> byNameKey = new HashMap<>();
    private final Map<String, List<RosterEntry>> byNidHash = new HashMap<>();
    private final Map<String, List<RosterEntry>> byPassport = new HashMap<>();
    private final Map<String, List<RosterEntry>> byPlate = new HashMap<>();
    private final Map<String, List<RosterEntry>> byPhone = new HashMap<>();
    private final Map<String, List<RosterEntry>> byEmail = new HashMap<>();
    private final List<RosterEntry> all = new ArrayList<>();

    /** False when {@code person_profiles} has not been created yet. */
    private boolean profilesAvailable;
    private long builtAt = System.currentTimeMillis();

    public RosterEntry byId(String id) {
        return id == null ? null : byId.get(id);
    }

    public List<RosterEntry> byNameKey(String key) {
        return get(byNameKey, key);
    }

    public List<RosterEntry> byNidHash(String key) {
        return get(byNidHash, key);
    }

    public List<RosterEntry> byPassport(String key) {
        return get(byPassport, key == null ? null : key.toUpperCase(Locale.ROOT));
    }

    public List<RosterEntry> byPlate(String key) {
        return get(byPlate, key);
    }

    public List<RosterEntry> byPhone(String key) {
        return get(byPhone, key);
    }

    public List<RosterEntry> byEmail(String key) {
        return get(byEmail, key);
    }

    public List<RosterEntry> all() {
        return all;
    }

    public boolean profilesAvailable() {
        return profilesAvailable;
    }

    public void setProfilesAvailable(boolean value) {
        this.profilesAvailable = value;
    }

    public long builtAt() {
        return builtAt;
    }

    public void sealAt(long millis) {
        this.builtAt = millis;
    }

    public void add(RosterEntry entry) {
        all.add(entry);
        byId.put(entry.getId(), entry);
        put(byNameKey, entry.getNameKey(), entry);
        put(byNidHash, entry.getNationalIdHash(), entry);
        put(byPassport, entry.getPassportNumber(), entry);
        for (String plate : entry.getPlates()) {
            put(byPlate, plate, entry);
        }
        for (String phone : entry.getPhones()) {
            put(byPhone, phone, entry);
        }
        // Aliases are a first-class identity signal in this registry — index them as
        // additional name keys so "known as" spellings resolve to the same node.
        for (String alias : entry.getAliases()) {
            String ak = Identity.nameKey(alias);
            if (ak != null && !ak.equals(entry.getNameKey())) {
                put(byNameKey, ak, entry);
            }
        }
    }

    public void indexPhone(String phone, RosterEntry entry) {
        put(byPhone, phone, entry);
    }

    public void indexEmail(String email, RosterEntry entry) {
        put(byEmail, email, entry);
    }

    private static void put(Map<String, List<RosterEntry>> map, String key, RosterEntry value) {
        if (key == null || key.isBlank()) {
            return;
        }
        map.computeIfAbsent(key, k -> new ArrayList<>()).add(value);
    }

    private static List<RosterEntry> get(Map<String, List<RosterEntry>> map, String key) {
        if (key == null) {
            return List.of();
        }
        List<RosterEntry> list = map.get(key);
        return list == null ? List.of() : list;
    }

    // ── Entity resolution ──────────────────────────────────────────────────

    /**
     * The outcome of resolving a loose identity onto a registry record.
     *
     * @param confidence never {@code DIRECT} for a name-only match, no matter how
     *                   distinctive the name looks — that distinction is what keeps the
     *                   graph honest (spec §3)
     */
    public record Resolution(RosterEntry entry, String confidence, String basis, double score) {
    }

    /**
     * Resolve a loose identity — a name inside a report, a village-leader profile block
     * — onto a registry record.
     *
     * <p>Strictly strongest-evidence-first, stopping at the first tier that produces a
     * hit:
     * <ol>
     *   <li>National ID hash — an exact identifier match. DIRECT.</li>
     *   <li>Passport number — likewise. DIRECT.</li>
     *   <li>Exact name key — same tokens, any order. INFERRED: names repeat.</li>
     *   <li>Fuzzy name — transliteration variants. INFERRED, and only when nothing
     *       better matched and the score clears {@link Identity#FUZZY_MIN}.</li>
     * </ol>
     */
    public Resolution resolvePerson(String name, String nidHash, String passport) {
        if (nidHash != null) {
            List<RosterEntry> hits = byNidHash(nidHash);
            if (!hits.isEmpty()) {
                return new Resolution(hits.get(0), NodeIds.DIRECT, "Matching National ID", 1);
            }
        }

        if (passport != null) {
            List<RosterEntry> hits = byPassport(passport);
            if (!hits.isEmpty()) {
                return new Resolution(hits.get(0), NodeIds.DIRECT, "Matching passport number", 1);
            }
        }

        String nk = Identity.nameKey(name);
        if (nk == null) {
            return null;
        }

        List<RosterEntry> exact = byNameKey(nk);
        if (!exact.isEmpty()) {
            // A registry record carrying a *different* verified NID is a different person
            // who happens to share a name — the same guard the patrol report flow uses.
            List<RosterEntry> compatible = new ArrayList<>();
            for (RosterEntry e : exact) {
                if (nidHash == null || e.getNationalIdHash() == null
                        || e.getNationalIdHash().equals(nidHash)) {
                    compatible.add(e);
                }
            }
            if (!compatible.isEmpty()) {
                String basis = compatible.size() > 1
                        ? "Name matches " + compatible.size()
                          + " registry records — same name, identity not confirmed"
                        : "Matching full name (identity not confirmed by ID)";
                return new Resolution(compatible.get(0), NodeIds.INFERRED, basis, 0.8);
            }
        }

        Resolution best = null;
        for (RosterEntry entry : all) {
            if (entry.getNameKey() == null) {
                continue;
            }
            if (nidHash != null && entry.getNationalIdHash() != null
                    && !entry.getNationalIdHash().equals(nidHash)) {
                continue;
            }
            double score = Identity.nameSimilarity(nk, entry.getNameKey());
            if (score >= Identity.FUZZY_MIN && (best == null || score > best.score())) {
                best = new Resolution(entry, NodeIds.INFERRED,
                        "Similar name spelling (" + Math.round(score * 100)
                                + "% match) — identity not confirmed", score);
            }
        }
        return best;
    }
}
