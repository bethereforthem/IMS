package rw.gov.ims.intel.profile;

import com.fasterxml.jackson.databind.JsonNode;
import rw.gov.ims.domain.PersonProfile;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.intel.Timestamps;
import rw.gov.ims.intel.model.GraphEdge;
import rw.gov.ims.intel.model.GraphNode;
import rw.gov.ims.intel.model.NodeIds;
import rw.gov.ims.intel.model.Provenance;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * The extended person profile shown in the intelligence detail panel
 * (spec §11, §12, §16, §17, §21).
 *
 * <p>{@code suspects} holds identity only — name, date of birth, sex, nationality, NID
 * hash. The civil profile the Investigation Report Form collects (parents, the three
 * administrative address chains, contact, profession, education) lives in
 * {@code person_profiles}.
 *
 * <p>Two rules govern everything here:
 * <ul>
 *   <li>A field with no value is reported as explicitly unavailable, never omitted. An
 *       investigator must be able to tell "we do not hold this" from "the panel forgot to
 *       render it".</li>
 *   <li>A field filled with generated test data is <strong>always</strong> marked as such.
 *       This system carries fabricated values while in testing; letting one of them read
 *       as an institutional record is the worst failure mode this file has.</li>
 * </ul>
 *
 * <p>Ported from {@code web/src/lib/intel/person-profile.ts}.
 */
public final class PersonProfileBuilder {

    private PersonProfileBuilder() {
    }

    /** Shown where an NID exists but only as a hash — which is always. */
    private static final String NID_ON_FILE = "•••••••••••••••• (on file)";

    public static final String NOT_AVAILABLE = "Not Available";

    // ── Wire shapes ────────────────────────────────────────────────────────

    /**
     * @param source where the value came from; null when there is no value
     */
    public record ProfileField(String key, String label, String value, String source, boolean available) {
    }

    public record ProfileGroup(String name, List<ProfileField> fields, boolean complete,
                               int filled, int total) {
    }

    public record Completeness(int percent, int filled, int total) {
    }

    public record ProfileCounts(int cases, int crimes, int persons, int locations, int vehicles,
                                int organizations, int documents, int events,
                                int suspectRecords, int victimRecords, int witnessRecords) {
    }

    /**
     * @param dataSource SOURCE | MIXED | TEST_DATA — null when no profile row exists
     * @param storeUnavailable set when {@code person_profiles} has not been created yet
     */
    public record PersonProfileView(List<ProfileGroup> groups, Completeness completeness,
                                    ProfileCounts counts, String summary, String dataSource,
                                    int testDataFields, List<String> sourceReferences,
                                    boolean storeUnavailable, Provenance provenance) {
    }

    private static final String SOURCE = "SOURCE";
    private static final String TEST_DATA = "TEST_DATA";
    private static final String REGISTRY = "REGISTRY";

    // ── Structure, mirroring the Investigation Report Form ─────────────────

    private record FieldSpec(String key, String label) {
    }

    private record GroupSpec(String name, List<FieldSpec> fields) {
    }

    private static final List<GroupSpec> GROUP_SPEC = List.of(
            new GroupSpec("Identity", List.of(
                    new FieldSpec("full_name", "Full Name"),
                    new FieldSpec("party_status", "Party Status / Role"),
                    new FieldSpec("date_of_birth", "Date of Birth"),
                    new FieldSpec("gender", "Sex"),
                    new FieldSpec("nationality", "Nationality"),
                    new FieldSpec("national_id", "National ID"),
                    new FieldSpec("passport_number", "Passport Number"))),
            new GroupSpec("Family", List.of(
                    new FieldSpec("father_name", "Father's Name"),
                    new FieldSpec("mother_name", "Mother's Name"),
                    new FieldSpec("spouse_name", "Spouse"),
                    new FieldSpec("number_of_children", "Number of Children"))),
            new GroupSpec("Birthplace", List.of(
                    new FieldSpec("birth_country", "Country"),
                    new FieldSpec("birth_province", "Province"),
                    new FieldSpec("birth_district", "District"),
                    new FieldSpec("birth_sector", "Sector"),
                    new FieldSpec("birth_cell", "Cell"),
                    new FieldSpec("birth_village", "Village"))),
            new GroupSpec("Residence", List.of(
                    new FieldSpec("residence_country", "Country"),
                    new FieldSpec("residence_province", "Province"),
                    new FieldSpec("residence_district", "District"),
                    new FieldSpec("residence_sector", "Sector"),
                    new FieldSpec("residence_cell", "Cell"),
                    new FieldSpec("residence_village", "Village"))),
            new GroupSpec("Domicile", List.of(
                    new FieldSpec("domicile_country", "Country"),
                    new FieldSpec("domicile_province", "Province"),
                    new FieldSpec("domicile_district", "District"),
                    new FieldSpec("domicile_sector", "Sector"),
                    new FieldSpec("domicile_cell", "Cell"),
                    new FieldSpec("domicile_village", "Village"))),
            new GroupSpec("Contact", List.of(
                    new FieldSpec("telephone", "Telephone"),
                    new FieldSpec("email", "Email"),
                    new FieldSpec("alternative_contact", "Alternative Contact"))),
            new GroupSpec("Personal", List.of(
                    new FieldSpec("profession", "Profession"),
                    new FieldSpec("education_level", "Education Level"),
                    new FieldSpec("marital_status", "Marital Status"),
                    new FieldSpec("properties", "Properties"),
                    new FieldSpec("health_status", "Health Status"))));

    /** Registry-held fields, which live on {@code suspects} rather than the profile. */
    private static final Set<String> REGISTRY_KEYS = Set.of(
            "full_name", "date_of_birth", "gender", "nationality", "national_id", "passport_number");

    /**
     * Passport and spouse are legitimately absent for most people, so counting them
     * against completeness would cap every profile below 100% forever.
     */
    private static final Set<String> UNSCORED_KEYS = Set.of("passport_number", "spouse_name");

    // ── Assembly ───────────────────────────────────────────────────────────

    /**
     * Assemble the full profile for the detail panel.
     *
     * @param nodes the person's one-hop neighbourhood, used for the investigation counts
     *              and the generated summary — those are derived from real relationships,
     *              never invented
     */
    public static PersonProfileView build(Suspect registry, PersonProfile profileRow,
                                          boolean storeUnavailable, String nodeId,
                                          List<GraphNode> nodes, List<GraphEdge> edges,
                                          List<String> institutions) {
        List<ProfileGroup> groups = new ArrayList<>();
        for (GroupSpec spec : GROUP_SPEC) {
            List<ProfileField> fields = new ArrayList<>();
            int filled = 0;
            for (FieldSpec f : spec.fields()) {
                String value = readValue(f.key(), registry, profileRow);
                if (value != null) {
                    filled++;
                }
                fields.add(new ProfileField(f.key(), f.label(), value,
                        sourceOf(f.key(), value, profileRow), value != null));
            }
            groups.add(new ProfileGroup(spec.name(), fields, filled == fields.size(),
                    filled, fields.size()));
        }

        List<ProfileField> allFields = new ArrayList<>();
        groups.forEach(g -> allFields.addAll(g.fields()));

        int scoredTotal = 0;
        int scoredFilled = 0;
        int testDataFields = 0;
        for (ProfileField f : allFields) {
            if (!UNSCORED_KEYS.contains(f.key())) {
                scoredTotal++;
                if (f.available()) {
                    scoredFilled++;
                }
            }
            if (TEST_DATA.equals(f.source())) {
                testDataFields++;
            }
        }

        ProfileCounts counts = countRelations(nodeId, nodes, edges);

        return new PersonProfileView(
                groups,
                new Completeness(
                        scoredTotal == 0 ? 0 : Math.round((scoredFilled * 100f) / scoredTotal),
                        scoredFilled, scoredTotal),
                counts,
                buildSummary(registry, allFields, counts, institutions),
                profileRow == null ? null : profileRow.getDataSource(),
                testDataFields,
                profileRow == null || profileRow.getSourceReferences() == null
                        ? List.of() : List.of(profileRow.getSourceReferences()),
                storeUnavailable,
                profileRow == null ? null
                        : Provenance.builder("person_profiles",
                                        String.valueOf(profileRow.getSuspectId()), "Civil Profile")
                                .institution(registry.getOwningInstitution())
                                .recordedAt(Timestamps.iso(profileRow.getCreatedAt()))
                                .updatedAt(Timestamps.iso(profileRow.getUpdatedAt()))
                                .classification(registry.getClearanceLevel())
                                .build());
    }

    private static String readValue(String key, Suspect registry, PersonProfile p) {
        if ("national_id".equals(key)) {
            // Only the SHA-256 hash is ever stored, system-wide. Report that an NID is on
            // file without reconstructing anything — the plaintext does not exist anywhere
            // to show, by design.
            return blankToNull(registry.getNationalIdHash()) != null ? NID_ON_FILE : null;
        }
        if (REGISTRY_KEYS.contains(key)) {
            String v = switch (key) {
                case "full_name" -> registry.getFullName();
                case "date_of_birth" -> registry.getDateOfBirth() == null
                        ? null : registry.getDateOfBirth().toString();
                case "gender" -> registry.getGender();
                case "nationality" -> registry.getNationality();
                case "passport_number" -> registry.getPassportNumber();
                default -> null;
            };
            v = blankToNull(v);
            if (v == null) {
                return null;
            }
            if ("gender".equals(key)) {
                return "M".equals(v) ? "Male" : "F".equals(v) ? "Female" : v;
            }
            if ("nationality".equals(key)) {
                return "RWA".equals(v) ? "Rwandan" : v;
            }
            return v;
        }
        if (p == null) {
            return null;
        }
        return blankToNull(switch (key) {
            case "party_status" -> p.getPartyStatus();
            case "father_name" -> p.getFatherName();
            case "mother_name" -> p.getMotherName();
            case "spouse_name" -> p.getSpouseName();
            case "number_of_children" -> p.getNumberOfChildren();
            case "birth_country" -> p.getBirthCountry();
            case "birth_province" -> p.getBirthProvince();
            case "birth_district" -> p.getBirthDistrict();
            case "birth_sector" -> p.getBirthSector();
            case "birth_cell" -> p.getBirthCell();
            case "birth_village" -> p.getBirthVillage();
            case "residence_country" -> p.getResidenceCountry();
            case "residence_province" -> p.getResidenceProvince();
            case "residence_district" -> p.getResidenceDistrict();
            case "residence_sector" -> p.getResidenceSector();
            case "residence_cell" -> p.getResidenceCell();
            case "residence_village" -> p.getResidenceVillage();
            case "domicile_country" -> p.getDomicileCountry();
            case "domicile_province" -> p.getDomicileProvince();
            case "domicile_district" -> p.getDomicileDistrict();
            case "domicile_sector" -> p.getDomicileSector();
            case "domicile_cell" -> p.getDomicileCell();
            case "domicile_village" -> p.getDomicileVillage();
            case "telephone" -> p.getTelephone();
            case "email" -> p.getEmail();
            case "alternative_contact" -> p.getAlternativeContact();
            case "marital_status" -> p.getMaritalStatus();
            case "profession" -> p.getProfession();
            case "education_level" -> p.getEducationLevel();
            case "properties" -> p.getProperties();
            case "health_status" -> p.getHealthStatus();
            default -> null;
        });
    }

    private static String sourceOf(String key, String value, PersonProfile p) {
        if (value == null) {
            return null;
        }
        String recorded = null;
        if (p != null && p.getFieldSources() != null) {
            JsonNode node = p.getFieldSources().get(key);
            if (node != null && !node.isNull()) {
                recorded = node.asText();
            }
        }
        if (TEST_DATA.equals(recorded)) {
            return TEST_DATA;
        }
        if (SOURCE.equals(recorded)) {
            return SOURCE;
        }
        // Anything on the registry that the enrichment did not generate came in through a
        // real operational route — registration, patrol report, import.
        return REGISTRY_KEYS.contains(key) ? REGISTRY : SOURCE;
    }

    /** Investigation counts, straight from the person's real relationships. */
    private static ProfileCounts countRelations(String nodeId, List<GraphNode> nodes,
                                                List<GraphEdge> edges) {
        Map<String, GraphNode> byId = new LinkedHashMap<>();
        for (GraphNode n : nodes) {
            byId.put(n.getId(), n);
        }
        Map<String, Set<String>> seen = new LinkedHashMap<>();
        int suspectRecords = 0;
        int victimRecords = 0;
        int witnessRecords = 0;

        for (GraphEdge e : edges) {
            String otherId;
            if (e.source().equals(nodeId)) {
                otherId = e.target();
            } else if (e.target().equals(nodeId)) {
                otherId = e.source();
            } else {
                continue;
            }
            GraphNode other = byId.get(otherId);
            if (other == null) {
                continue;
            }
            seen.computeIfAbsent(other.getType(), k -> new LinkedHashSet<>()).add(otherId);

            if (e.type().contains("SUSPECT")) {
                suspectRecords++;
            } else if (e.type().contains("VICTIM")) {
                victimRecords++;
            } else if (e.type().contains("WITNESS")) {
                witnessRecords++;
            }
        }

        return new ProfileCounts(
                count(seen, NodeIds.CASE), count(seen, NodeIds.CRIME), count(seen, NodeIds.PERSON),
                count(seen, NodeIds.LOCATION), count(seen, NodeIds.VEHICLE),
                count(seen, NodeIds.ORGANIZATION), count(seen, NodeIds.DOCUMENT),
                count(seen, NodeIds.EVENT),
                suspectRecords, victimRecords, witnessRecords);
    }

    private static int count(Map<String, Set<String>> seen, String type) {
        Set<String> s = seen.get(type);
        return s == null ? 0 : s.size();
    }

    /**
     * One-sentence orientation for the top of the profile (spec §17).
     *
     * <p>Built only from what the records actually say, and worded to stay on the right
     * side of the evidence line: it reports how the person is <em>recorded</em>, never
     * what they did. "recorded as a suspect in 3 cases" is a fact about the filing system;
     * "involved in 3 crimes" would be an allegation this system has no business making.
     */
    private static String buildSummary(Suspect registry, List<ProfileField> fields,
                                       ProfileCounts counts, List<String> institutions) {
        String name = blankToNull(registry.getFullName()) == null
                ? "This person" : registry.getFullName();
        String nationality = find(fields, "nationality");
        String sex = find(fields, "gender");
        String residence = find(fields, "residence_district");
        String profession = find(fields, "profession");

        List<String> parts = new ArrayList<>();

        List<String> descriptor = new ArrayList<>();
        if (nationality != null) {
            descriptor.add(nationality + " national");
        }
        if (sex != null) {
            descriptor.add(sex.toLowerCase(Locale.ROOT));
        }
        parts.add(descriptor.isEmpty()
                ? name + " is recorded in the system."
                : name + " is a " + String.join(", ", descriptor) + " recorded in the system.");

        if (counts.cases() > 0) {
            List<String> roles = new ArrayList<>();
            if (counts.suspectRecords() > 0) {
                roles.add("suspect");
            }
            if (counts.victimRecords() > 0) {
                roles.add("victim");
            }
            if (counts.witnessRecords() > 0) {
                roles.add("witness");
            }
            String files = counts.cases() + " case file" + (counts.cases() == 1 ? "" : "s");
            parts.add(roles.isEmpty()
                    ? "They appear in " + files + "."
                    : "They appear in " + files + " as " + String.join(", ", roles) + ".");
        } else {
            parts.add("No case file currently links to them.");
        }

        List<String> links = new ArrayList<>();
        if (counts.persons() > 0) {
            links.add(counts.persons() + " other " + (counts.persons() == 1 ? "person" : "people"));
        }
        if (counts.locations() > 0) {
            links.add(counts.locations() + " location" + (counts.locations() == 1 ? "" : "s"));
        }
        if (counts.vehicles() > 0) {
            links.add(counts.vehicles() + " vehicle" + (counts.vehicles() == 1 ? "" : "s"));
        }
        if (!links.isEmpty()) {
            parts.add("Records connect them to " + String.join(", ", links) + ".");
        }

        if (residence != null) {
            parts.add("Recorded residence is in " + residence + ".");
        }
        if (profession != null) {
            parts.add("Recorded occupation: " + profession + ".");
        }

        if (institutions.size() > 1) {
            parts.add("Their records originate from " + institutions.size() + " institutions ("
                    + String.join(", ", institutions) + ").");
        } else if (institutions.size() == 1) {
            parts.add("Their records originate from " + institutions.get(0) + ".");
        }

        return String.join(" ", parts);
    }

    private static String find(List<ProfileField> fields, String key) {
        return fields.stream()
                .filter(f -> f.key().equals(key))
                .map(ProfileField::value)
                .filter(java.util.Objects::nonNull)
                .findFirst().orElse(null);
    }

    private static String blankToNull(String v) {
        if (v == null) {
            return null;
        }
        String t = v.trim();
        return t.isEmpty() ? null : t;
    }
}
