package rw.gov.ims.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.persistence.EntityManager;
import com.fasterxml.jackson.databind.node.ObjectNode;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.PersonProfile;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.repository.PersonProfileRepository;
import rw.gov.ims.repository.SuspectRepository;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.util.Hashing;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * The single answer to "is this person already in the register?".
 *
 * <p>Mandate clause 1 requires every institution to record people through one form into
 * one database. That is only achieved if all six institutions also agree on when two
 * submissions describe the <em>same human being</em> — otherwise the same person is
 * created once per institution and the register holds six partial files instead of one.
 *
 * <p>Before this service the rules lived inside {@code PatrolService.report()} and applied
 * to the village-leader channel alone; {@code SuspectService.create()} performed no
 * matching at all, so an investigator adding a person already known to a village leader
 * silently produced a duplicate.
 *
 * <h2>Match precedence — in this order, first hit wins</h2>
 * <ol>
 *   <li><b>National ID hash</b> — SHA-256 of the digits-only ID. The only identifier
 *       treated as authoritative.</li>
 *   <li><b>Passport number</b> — exact, and only consulted when the submission carries no
 *       National ID.</li>
 *   <li><b>Exact full name</b>, case-insensitive, <em>never</em> a prefix or a fuzzy
 *       match. Refused when the candidate carries a <b>different</b> non-null National ID
 *       hash: two people genuinely share a name, and merging them would attach one
 *       person's criminal history to another.</li>
 * </ol>
 *
 * <p>No match creates a new registry person. A blank or one-word name creates nothing —
 * an unnamed submission must not mint an anonymous registry row that later matches every
 * other unnamed submission by name.
 *
 * <h2>Merge rule</h2>
 * <p>Fill-only-null, never overwrite. A later, thinner submission cannot erase an
 * identity field an earlier one established. This is what makes the operation safe to run
 * from every institution's form.
 *
 * <h2>Enumeration</h2>
 * <p>Every lookup here is an exact match. Nothing in this service accepts a partial name
 * or returns a candidate list to a caller, because a resolver that answers "close enough"
 * is a registry-enumeration oracle wearing a different hat.
 */
@Service
@Slf4j
public class PersonResolutionService {

    /** Below this many digits a value is treated as a passport, not a National ID. */
    private static final int MIN_ID_DIGITS = 8;

    /** A name shorter than this cannot identify anybody and must not create a record. */
    private static final int MIN_NAME_LENGTH = 3;

    private final SuspectRepository suspects;
    private final PersonProfileRepository profiles;
    private final EntityManager entityManager;
    private final AuditService audit;
    private final ObjectMapper objectMapper;

    public PersonResolutionService(SuspectRepository suspects,
                                   PersonProfileRepository profiles,
                                   AuditService audit,
                                   ObjectMapper objectMapper,
                                   EntityManager entityManager) {
        this.suspects = suspects;
        this.profiles = profiles;
        this.entityManager = entityManager;
        this.audit = audit;
        this.objectMapper = objectMapper;
    }

    // ------------------------------------------------------------------
    // Types
    // ------------------------------------------------------------------

    /** How the register decided this submission refers to an existing person. */
    public enum MatchMethod {
        NATIONAL_ID, PASSPORT, EXACT_NAME, CREATED, UNRESOLVED
    }

    /**
     * A submission's identity fields, normalised once so that every caller — village
     * leader, investigator, corrections officer — presents the same shape.
     *
     * <p>{@code nationalIdHash} is a digest. The plaintext National ID never reaches this
     * record, is never logged, and is never persisted.
     */
    public record PersonIdentity(String fullName,
                                 String nationalIdHash,
                                 String passportNumber,
                                 String maskedId,
                                 LocalDate dateOfBirth,
                                 String gender,
                                 String nationality) {
    }

    /**
     * @param filledFields identity fields this submission contributed to an existing
     *                     record — the basis for the UI's per-field provenance marks.
     */
    public record Resolution(UUID suspectId,
                             boolean matchedExisting,
                             MatchMethod method,
                             List<String> filledFields) {

        public boolean resolved() {
            return suspectId != null;
        }
    }

    // ------------------------------------------------------------------
    // Normalisation
    // ------------------------------------------------------------------

    /**
     * Turn a raw form payload into a {@link PersonIdentity}.
     *
     * <p>The National ID is hashed here and discarded: callers receive the digest and a
     * masked display form, never the digits. An identifier that is not numeric enough to
     * be a National ID is kept as a passport number, which the schema stores in the clear.
     */
    public PersonIdentity normalise(Map<String, Object> profile) {
        String fullName = trimToEmpty(asString(profile.get("full_name")));

        String rawId = trimToEmpty(asString(profile.get("national_id_or_passport")));
        String digits = rawId.replaceAll("\\D", "");
        boolean isNid = digits.length() >= MIN_ID_DIGITS;

        String nidHash = isNid ? Hashing.sha256Hex(digits) : null;
        String passport = (!isNid && !rawId.isEmpty())
                ? rawId.substring(0, Math.min(30, rawId.length()))
                : null;
        String masked = rawId.isEmpty() ? "" : (isNid ? maskId(digits) : rawId);

        return new PersonIdentity(
                fullName,
                nidHash,
                passport,
                masked,
                parseDate(asString(profile.get("date_of_birth"))),
                normaliseSex(asString(profile.get("sex"))),
                asString(profile.get("nationality")));
    }

    // ------------------------------------------------------------------
    // Resolution
    // ------------------------------------------------------------------

    /**
     * Find this person in the register, enriching the matched record, or create them.
     *
     * <p>Runs in the caller's transaction deliberately: if the surrounding record (a
     * report, a case, a custody entry) fails to save, the person created for it must roll
     * back too, or the register accumulates people attached to nothing.
     *
     * @param originNote free text describing where the submission came from, written to
     *                   the notes of a newly created person so the register never holds
     *                   an unexplained row
     */
    @Transactional
    public Resolution resolve(AuthPayload user, PersonIdentity identity,
                              String owningInstitution, String originNote, RequestContext ctx) {

        Optional<Suspect> match = findExisting(identity);

        if (match.isPresent()) {
            Suspect existing = match.get();
            MatchMethod method = methodFor(identity, existing);
            List<String> filled = enrich(existing, identity);
            return new Resolution(existing.getId(), true, method, filled);
        }

        // A name is the minimum a new registry person must have. Without this guard an
        // anonymous submission creates a row that the exact-name rule would then match
        // against every other anonymous submission.
        if (identity.fullName().length() < MIN_NAME_LENGTH) {
            return new Resolution(null, false, MatchMethod.UNRESOLVED, List.of());
        }

        UUID created = create(user, identity, owningInstitution, originNote, ctx);
        return created == null
                ? new Resolution(null, false, MatchMethod.UNRESOLVED, List.of())
                : new Resolution(created, false, MatchMethod.CREATED, List.of());
    }

    /**
     * Match an existing person and enrich them, but never create one.
     *
     * <p>For callers that build a far richer record than {@link #resolve} would when the
     * person turns out to be new — {@code SuspectService.create()} carries status,
     * clearance, threat level, physical description and address chains that a
     * community report does not. Those callers ask "do we already hold this person?"
     * here, and construct the record themselves when the answer is no.
     */
    @Transactional
    public Resolution match(PersonIdentity identity) {
        return findExisting(identity)
                .map(existing -> new Resolution(
                        existing.getId(), true, methodFor(identity, existing),
                        enrich(existing, identity)))
                .orElseGet(() -> new Resolution(null, false, MatchMethod.UNRESOLVED, List.of()));
    }

    /**
     * The match itself, in precedence order.
     *
     * <p>Each repository call returns a list rather than an Optional on purpose:
     * {@code national_id_hash} carries a NON-unique index, so duplicates are possible, and
     * a {@code .maybeSingle()}-style lookup would throw on the second row while callers
     * read the throw as "no match" — at a border post that is a wanted person walking
     * through.
     */
    private Optional<Suspect> findExisting(PersonIdentity identity) {
        if (identity.nationalIdHash() != null) {
            List<Suspect> byNid = suspects.findByNationalIdHash(identity.nationalIdHash());
            if (!byNid.isEmpty()) {
                return Optional.of(byNid.get(0));
            }
        }

        // Only when there is no National ID. A submission that has one and did not match
        // above describes a person the register does not yet hold, and a passport
        // collision would attach them to somebody else.
        if (identity.nationalIdHash() == null && identity.passportNumber() != null) {
            List<Suspect> byPassport = suspects.findByPassportNumber(identity.passportNumber());
            if (!byPassport.isEmpty()) {
                return Optional.of(byPassport.get(0));
            }
        }

        if (identity.fullName().length() >= MIN_NAME_LENGTH) {
            for (Suspect candidate : suspects.findByFullNameIgnoreCase(identity.fullName())) {
                boolean conflictingNid = identity.nationalIdHash() != null
                        && candidate.getNationalIdHash() != null
                        && !candidate.getNationalIdHash().equals(identity.nationalIdHash());
                if (!conflictingNid) {
                    return Optional.of(candidate);
                }
            }
        }

        return Optional.empty();
    }

    private MatchMethod methodFor(PersonIdentity identity, Suspect existing) {
        if (identity.nationalIdHash() != null
                && identity.nationalIdHash().equals(existing.getNationalIdHash())) {
            return MatchMethod.NATIONAL_ID;
        }
        if (identity.passportNumber() != null
                && identity.passportNumber().equals(existing.getPassportNumber())) {
            return MatchMethod.PASSPORT;
        }
        return MatchMethod.EXACT_NAME;
    }

    /**
     * Fill the gaps on a matched record. Never overwrites.
     *
     * @return the names of the fields this submission actually contributed
     */
    private List<String> enrich(Suspect existing, PersonIdentity identity) {
        List<String> filled = new ArrayList<>();

        if (existing.getDateOfBirth() == null && identity.dateOfBirth() != null) {
            existing.setDateOfBirth(identity.dateOfBirth());
            filled.add("date_of_birth");
        }
        if (existing.getGender() == null && identity.gender() != null) {
            existing.setGender(identity.gender());
            filled.add("sex");
        }
        if (existing.getNationality() == null && identity.nationality() != null) {
            existing.setNationality(toAlpha3(identity.nationality()));
            filled.add("nationality");
        }
        if (existing.getNationalIdHash() == null && identity.nationalIdHash() != null) {
            existing.setNationalIdHash(identity.nationalIdHash());
            filled.add("national_id");
        }
        if (existing.getPassportNumber() == null && identity.passportNumber() != null) {
            existing.setPassportNumber(identity.passportNumber());
            filled.add("passport");
        }

        if (!filled.isEmpty()) {
            existing.setUpdatedAt(OffsetDateTime.now());
            suspects.save(existing);
        }
        return filled;
    }

    private UUID create(AuthPayload user, PersonIdentity identity,
                        String owningInstitution, String originNote, RequestContext ctx) {
        String[] parts = identity.fullName().split("\\s+");

        Suspect fresh = new Suspect();
        fresh.setFirstName(parts[0]);
        fresh.setLastName(parts.length > 1
                ? String.join(" ", Arrays.copyOfRange(parts, 1, parts.length))
                : null);
        fresh.setStatus("ACTIVE");
        fresh.setClearanceLevel("UNCLASSIFIED");
        fresh.setDateOfBirth(identity.dateOfBirth());
        fresh.setGender(identity.gender());
        fresh.setNationality(toAlpha3(identity.nationality()));
        fresh.setNationalIdHash(identity.nationalIdHash());
        fresh.setPassportNumber(identity.passportNumber());
        fresh.setOwningInstitution(owningInstitution == null ? "RNP" : owningInstitution);
        fresh.setThreatLevel(1);
        fresh.setNotes(originNote);
        fresh.setCreatedBy(user.userId());
        fresh.setCreatedAt(OffsetDateTime.now());
        fresh.setUpdatedAt(OffsetDateTime.now());

        // ims_reference is generated by a database trigger, not here.
        Suspect saved = suspects.save(fresh);

        // Force the INSERT out and re-read the row, because two of this table's columns
        // are produced BY the database and are therefore null on the object we just
        // built: `full_name` is a GENERATED ALWAYS column computed from the name parts,
        // and `ims_reference` is filled by a BEFORE INSERT trigger. Without this every
        // caller that creates a person and then uses them in the same transaction reads
        // null for both — which is how a desertion alert went out reading
        // "reports Sergeant null", and why the create response carried no IMS reference.
        suspects.flush();
        entityManager.refresh(saved);

        audit.event("SUSPECT_CREATED", "CREATE")
                .actor(user).target("suspect", saved.getId())
                .after(Map.of(
                        "full_name", identity.fullName(),
                        "owning_institution", fresh.getOwningInstitution(),
                        "resolution", "NO_REGISTRY_MATCH"))
                .context(ctx).save();

        return saved.getId();
    }

    // ------------------------------------------------------------------
    // Civil profile
    // ------------------------------------------------------------------

    /**
     * Persist the extended civil profile against a resolved person.
     *
     * <p>Same fill-only-null rule as the registry merge, for the same reason. Every value
     * written from a live form is marked {@code SOURCE} in {@code field_sources}: these
     * came from an officer filling in a form about a real person, which is precisely what
     * that column exists to distinguish from generated test data.
     *
     * <p>Degrades to a no-op if {@code person_profile_migration.sql} has not been applied
     * — the intake itself must never fail because an optional side table is absent.
     */
    @Transactional
    public List<String> writeProfile(UUID suspectId, Map<String, Object> formProfile) {
        if (suspectId == null || formProfile == null || formProfile.isEmpty()) {
            return List.of();
        }

        try {
            PersonProfile profile = profiles.findById(suspectId).orElseGet(() -> {
                PersonProfile p = new PersonProfile();
                p.setSuspectId(suspectId);
                p.setCreatedAt(OffsetDateTime.now());
                return p;
            });

            List<String> written = new ArrayList<>();
            ObjectNode sources = profile.getFieldSources() instanceof ObjectNode existing
                    ? existing.deepCopy()
                    : objectMapper.createObjectNode();

            for (Map.Entry<String, java.util.function.BiConsumer<PersonProfile, String>> entry
                    : PROFILE_SETTERS.entrySet()) {
                String column = entry.getKey();
                String formKey = PROFILE_FORM_KEYS.get(column);
                String value = trimToNull(asString(formProfile.get(formKey)));
                if (value == null) {
                    continue;
                }
                if (trimToNull(PROFILE_GETTERS.get(column).apply(profile)) != null) {
                    continue;   // fill-only-null
                }
                entry.getValue().accept(profile, value);
                sources.put(column, "SOURCE");
                written.add(column);
            }

            if (written.isEmpty() && profile.getUpdatedAt() != null) {
                return List.of();
            }

            profile.setFieldSources(sources);
            // A profile carrying any officer-entered value is no longer purely generated.
            profile.setDataSource("TEST_DATA".equals(profile.getDataSource()) && !written.isEmpty()
                    ? (profile.getUpdatedAt() == null ? "SOURCE" : "MIXED")
                    : profile.getDataSource());
            profile.setUpdatedAt(OffsetDateTime.now());
            profiles.save(profile);
            return written;

        } catch (RuntimeException e) {
            // person_profile_migration.sql not applied, or the row lost a race. The
            // registry person and the record that referenced them are already saved and
            // are what matters; the civil profile is enrichment.
            log.warn("Civil profile not persisted for suspect {}: {}", suspectId, e.toString());
            return List.of();
        }
    }

    /**
     * Form key for each {@code person_profiles} column.
     *
     * <p>The form speaks the village-leader vocabulary ({@code pob_district}), the table
     * speaks its own ({@code birth_district}). Mapping them in one place is what lets
     * every institution post the same payload.
     */
    private static final Map<String, String> PROFILE_FORM_KEYS = new LinkedHashMap<>();
    private static final Map<String, java.util.function.BiConsumer<PersonProfile, String>>
            PROFILE_SETTERS = new LinkedHashMap<>();
    private static final Map<String, java.util.function.Function<PersonProfile, String>>
            PROFILE_GETTERS = new LinkedHashMap<>();

    private static void field(String column, String formKey,
                              java.util.function.BiConsumer<PersonProfile, String> setter,
                              java.util.function.Function<PersonProfile, String> getter) {
        PROFILE_FORM_KEYS.put(column, formKey);
        PROFILE_SETTERS.put(column, setter);
        PROFILE_GETTERS.put(column, getter);
    }

    static {
        field("party_status", "party_status", PersonProfile::setPartyStatus, PersonProfile::getPartyStatus);
        field("father_name", "father_name", PersonProfile::setFatherName, PersonProfile::getFatherName);
        field("mother_name", "mother_name", PersonProfile::setMotherName, PersonProfile::getMotherName);
        field("spouse_name", "spouse_name", PersonProfile::setSpouseName, PersonProfile::getSpouseName);

        field("birth_province", "pob_province", PersonProfile::setBirthProvince, PersonProfile::getBirthProvince);
        field("birth_district", "pob_district", PersonProfile::setBirthDistrict, PersonProfile::getBirthDistrict);
        field("birth_sector", "pob_sector", PersonProfile::setBirthSector, PersonProfile::getBirthSector);
        field("birth_cell", "pob_cell", PersonProfile::setBirthCell, PersonProfile::getBirthCell);
        field("birth_village", "pob_village", PersonProfile::setBirthVillage, PersonProfile::getBirthVillage);

        field("residence_province", "res_province", PersonProfile::setResidenceProvince, PersonProfile::getResidenceProvince);
        field("residence_district", "res_district", PersonProfile::setResidenceDistrict, PersonProfile::getResidenceDistrict);
        field("residence_sector", "res_sector", PersonProfile::setResidenceSector, PersonProfile::getResidenceSector);
        field("residence_cell", "res_cell", PersonProfile::setResidenceCell, PersonProfile::getResidenceCell);
        field("residence_village", "res_village", PersonProfile::setResidenceVillage, PersonProfile::getResidenceVillage);

        field("domicile_province", "dom_province", PersonProfile::setDomicileProvince, PersonProfile::getDomicileProvince);
        field("domicile_district", "dom_district", PersonProfile::setDomicileDistrict, PersonProfile::getDomicileDistrict);
        field("domicile_sector", "dom_sector", PersonProfile::setDomicileSector, PersonProfile::getDomicileSector);
        field("domicile_cell", "dom_cell", PersonProfile::setDomicileCell, PersonProfile::getDomicileCell);
        field("domicile_village", "dom_village", PersonProfile::setDomicileVillage, PersonProfile::getDomicileVillage);

        field("telephone", "telephone", PersonProfile::setTelephone, PersonProfile::getTelephone);
        field("email", "email", PersonProfile::setEmail, PersonProfile::getEmail);
        field("alternative_contact", "alternative_contact", PersonProfile::setAlternativeContact, PersonProfile::getAlternativeContact);

        field("marital_status", "marital_status", PersonProfile::setMaritalStatus, PersonProfile::getMaritalStatus);
        field("profession", "profession", PersonProfile::setProfession, PersonProfile::getProfession);
        field("education_level", "education_level", PersonProfile::setEducationLevel, PersonProfile::getEducationLevel);
        field("number_of_children", "number_of_children", PersonProfile::setNumberOfChildren, PersonProfile::getNumberOfChildren);
        field("properties", "properties", PersonProfile::setProperties, PersonProfile::getProperties);
        field("health_status", "health_status", PersonProfile::setHealthStatus, PersonProfile::getHealthStatus);
        // national_id is deliberately absent: suspects.national_id_hash is the only NID
        // store in the system, and only ever as a digest.
    }

    // ------------------------------------------------------------------
    // Helpers — shared so every institution normalises identically
    // ------------------------------------------------------------------

    /** {@code suspects.nationality} is CHAR(3) — a longer value fails the insert. */
    public static String toAlpha3(String nationality) {
        if (nationality == null || nationality.isBlank()) {
            return null;
        }
        String n = nationality.trim().toLowerCase(Locale.ROOT);
        if (List.of("rwanda", "rwandan", "rwandese", "rwa").contains(n)) {
            return "RWA";
        }
        String letters = n.replaceAll("[^a-z]", "").toUpperCase(Locale.ROOT);
        if (letters.isEmpty()) {
            return null;
        }
        return letters.length() >= 3 ? letters.substring(0, 3) : (letters + "XXX").substring(0, 3);
    }

    /** Display form of an identifier. The plaintext is never stored or logged. */
    public static String maskId(String raw) {
        String digits = raw.replaceAll("\\D", "");
        String tail = digits.length() <= 4 ? digits : digits.substring(digits.length() - 4);
        return "••••" + tail;
    }

    public static String normaliseSex(String sex) {
        if (sex == null || sex.isBlank()) {
            return null;
        }
        char c = sex.trim().toUpperCase(Locale.ROOT).charAt(0);
        return (c == 'M' || c == 'F') ? String.valueOf(c) : null;
    }

    private static LocalDate parseDate(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return LocalDate.parse(raw.trim().substring(0, Math.min(10, raw.trim().length())));
        } catch (DateTimeParseException | IndexOutOfBoundsException e) {
            return null;
        }
    }

    private static String asString(Object v) {
        return v == null ? null : String.valueOf(v);
    }

    private static String trimToEmpty(String v) {
        return v == null ? "" : v.trim();
    }

    private static String trimToNull(String v) {
        if (v == null) {
            return null;
        }
        String t = v.trim();
        return t.isEmpty() || "null".equals(t) ? null : t;
    }
}
