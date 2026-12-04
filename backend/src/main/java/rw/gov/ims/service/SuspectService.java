package rw.gov.ims.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import jakarta.persistence.EntityManager;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.Pagination;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.PersonProfile;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.dto.suspect.CreateSuspectRequest;
import rw.gov.ims.dto.suspect.SuspectResponse;
import rw.gov.ims.repository.PersonProfileRepository;
import rw.gov.ims.repository.SuspectRepository;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.Rbac;
import rw.gov.ims.service.location.RwLocationService;
import rw.gov.ims.service.location.RwLocationService.LocationCheck;

import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Registry reads and writes.
 *
 * <p>Two access rules apply to every read here:
 *
 * <ul>
 *   <li><strong>Clearance.</strong> A record classified above the caller's clearance
 *       is not returned and is not counted. Filtering happens in SQL rather than after
 *       the fetch, so a restricted caller cannot infer the existence of a file it
 *       cannot read from a total that does not match the rows it received.</li>
 *   <li><strong>Justification.</strong> Reading a TOP_SECRET file requires a written
 *       justification, which is recorded against the reader.</li>
 * </ul>
 */
@Service
@Slf4j
public class SuspectService {

    private static final int MIN_JUSTIFICATION_LENGTH = 10;

    private final SuspectRepository repository;
    private final RwLocationService locations;
    private final AuditService audit;
    private final PersonResolutionService persons;
    private final PersonProfileRepository profiles;
    private final EntityManager entityManager;

    public SuspectService(SuspectRepository repository,
                          RwLocationService locations,
                          AuditService audit,
                          PersonResolutionService persons,
                          PersonProfileRepository profiles,
                          EntityManager entityManager) {
        this.repository = repository;
        this.locations = locations;
        this.audit = audit;
        this.persons = persons;
        this.profiles = profiles;
        this.entityManager = entityManager;
    }

    /**
     * The extended civil profile — parents, addresses, contact, occupation.
     *
     * <p>Served as its own endpoint rather than folded into {@code GET /suspects/{id}}
     * for the same reason as desertions and transits: the existing response shape stays
     * unchanged for every current caller.
     *
     * <p>Access is not re-implemented here. It delegates to {@link #get} first, so the
     * clearance rule, the TOP_SECRET justification requirement and the audit entry are
     * exactly the ones that guard the record itself — a second copy of that logic is
     * how a side endpoint ends up being the way around the front door.
     *
     * <p>Returns {@code null} when the person has no profile row, and also when
     * {@code person_profile_migration.sql} has not been applied: an absent optional side
     * table must not turn a file read into a 500.
     */
    @Transactional(readOnly = true)
    public PersonProfile profile(AuthPayload user, UUID id, String justification,
                                 RequestContext ctx) {
        get(user, id, justification, ctx);
        try {
            return profiles.findById(id).orElse(null);
        } catch (Exception e) {
            log.warn("person_profiles unavailable for {}: {}", id, e.getMessage());
            return null;
        }
    }

    /**
     * The list envelope.
     *
     * <p>{@code page_size} is snake-case because the clients read it by that name;
     * Jackson would otherwise emit {@code pageSize} and every paging control would
     * silently read undefined.
     */
    public record SuspectPage(List<SuspectResponse> suspects,
                              long total,
                              int page,
                              @com.fasterxml.jackson.annotation.JsonProperty("page_size") int pageSize) {
    }

    // ------------------------------------------------------------------
    // Read
    // ------------------------------------------------------------------

    @Transactional(readOnly = true)
    public SuspectPage list(AuthPayload user,
                            String status,
                            String name,
                            String clearanceLevel,
                            String institution,
                            Pagination pagination) {

        // Commas, parentheses and wildcards terminate a filter list in the previous
        // implementation's query language. They are stripped rather than escaped so a
        // search box cannot append predicates of its own.
        String safeName = (name == null || name.isBlank())
                ? null
                : name.replaceAll("[,()*%]", " ").trim();
        if (safeName != null && safeName.isEmpty()) {
            safeName = null;
        }

        Page<Suspect> page = repository.search(
                Rbac.allowedClearances(user.clearance()),
                blankToNull(status),
                blankToNull(institution),
                blankToNull(clearanceLevel),
                safeName,
                PageRequest.of(pagination.offset() / pagination.pageSize(), pagination.pageSize()));

        return new SuspectPage(
                page.getContent().stream().map(SuspectResponse::from).toList(),
                page.getTotalElements(),
                pagination.page(),
                pagination.pageSize());
    }

    /**
     * A single file, subject to clearance and — above SECRET — a justification.
     *
     * <p>Both denials are audited. A refused read is at least as interesting to a
     * security officer as a successful one.
     */
    @Transactional(readOnly = true)
    public SuspectResponse get(AuthPayload user, UUID id, String justification, RequestContext ctx) {
        Suspect suspect = repository.findById(id)
                .orElseThrow(() -> ApiException.notFound("Suspect not found"));

        if (Rbac.clearanceRank(user.clearance()) < Rbac.clearanceRank(suspect.getClearanceLevel())
                && !user.can("suspects:classify")) {
            audit.event("SUSPECT_READ_DENIED", "READ")
                    .actor(user)
                    .target("suspect", id)
                    .classification(suspect.getClearanceLevel())
                    .context(ctx)
                    .save();
            throw ApiException.forbidden(
                    "Your clearance does not permit access to this record.");
        }

        if ("TOP_SECRET".equals(suspect.getClearanceLevel())) {
            if (justification == null || justification.trim().length() < MIN_JUSTIFICATION_LENGTH) {
                audit.event("SUSPECT_READ_DENIED", "READ")
                        .actor(user)
                        .target("suspect", id)
                        .classification(suspect.getClearanceLevel())
                        .context(ctx)
                        .save();
                throw ApiException.forbidden(
                        "A written justification of at least " + MIN_JUSTIFICATION_LENGTH
                                + " characters is required to access this record.");
            }
        }

        audit.event("SUSPECT_READ", "READ")
                .actor(user)
                .target("suspect", id)
                .classification(suspect.getClearanceLevel())
                .justification(justification)
                .context(ctx)
                .save();

        return SuspectResponse.from(suspect);
    }

    // ------------------------------------------------------------------
    // Write
    // ------------------------------------------------------------------

    @Transactional
    public SuspectResponse create(AuthPayload user, CreateSuspectRequest request, RequestContext ctx) {
        // Foreign-origin records skip the Rwandan location dataset entirely. A subject
        // resident in Kampala has no Rwandan district, and validating them against it
        // would reject every record the INTERPOL channel exists to file.
        boolean international = Boolean.TRUE.equals(request.international());
        if (!international) {
            List<String> locationErrors = locations.validateAll(List.of(
                    new LocationCheck("Place of birth", request.birthplace(), null, "district", false),
                    LocationCheck.of("Residential address", request.residence()),
                    LocationCheck.of("Domicile address", request.domicile())));
            if (!locationErrors.isEmpty()) {
                throw ApiException.badRequest(String.join("; ", locationErrors));
            }
        }

        // Does the register already hold this person? Before this check every
        // institution's intake created its own row, so one human being accumulated a
        // separate partial file per institution — the exact failure mandate clause 1
        // exists to prevent. Resolution is by National ID hash, then passport, then
        // exact name; see PersonResolutionService for the precedence and its guards.
        Map<String, Object> identityInput = new LinkedHashMap<>();
        // Concatenate defensively: blankToNull returns null, and string-joining a null
        // yields the literal "null", which would then be matched against the registry
        // as if it were somebody's surname.
        String composedName = ((request.firstName() == null ? "" : request.firstName().trim())
                + " " + (request.lastName() == null ? "" : request.lastName().trim())).trim();
        identityInput.put("full_name", composedName);
        identityInput.put("national_id_or_passport", request.nationalIdOrPassport());
        identityInput.put("date_of_birth",
                request.dateOfBirth() == null ? null : request.dateOfBirth().toString());
        identityInput.put("sex", request.gender());
        identityInput.put("nationality", request.nationality());

        PersonResolutionService.PersonIdentity identity = persons.normalise(identityInput);
        PersonResolutionService.Resolution existing = persons.match(identity);

        if (existing.resolved()) {
            // Return the record we already hold, enriched with anything this submission
            // added. Creating a second row here is what produced the duplicates.
            persons.writeProfile(existing.suspectId(), request.personProfile());
            Suspect held = repository.findById(existing.suspectId()).orElseThrow();

            audit.event("SUSPECT_INTAKE_MERGED", "UPDATE")
                    .actor(user)
                    .target("suspect", held.getId())
                    .classification(held.getClearanceLevel())
                    .after(Map.of(
                            "match_method", existing.method().name(),
                            "identity_fields_filled", existing.filledFields(),
                            "submitting_institution", String.valueOf(request.owningInstitution())))
                    .context(ctx)
                    .save();

            return SuspectResponse.from(held);
        }

        Suspect suspect = new Suspect();
        suspect.setFirstName(request.firstName());
        suspect.setLastName(request.lastName());
        suspect.setStatus(orDefault(request.status(), "ACTIVE"));
        suspect.setClearanceLevel(orDefault(request.clearanceLevel(), "CONFIDENTIAL"));
        suspect.setDateOfBirth(request.dateOfBirth());
        suspect.setNationality(blankToNull(request.nationality()));
        suspect.setGender(blankToNull(request.gender()));
        suspect.setOwningInstitution(request.owningInstitution());
        suspect.setThreatLevel(request.threatLevel());
        suspect.setNotes(composeNotes(request, international));
        suspect.setKnownAssociates(request.knownAssociates());
        suspect.setDistinguishingMarks(blankToNull(request.distinguishingMarks()));
        suspect.setPhysicalDescription(blankToNull(request.physicalDescription()));
        suspect.setPassportNumber(blankToNull(request.passportNumber()));
        // Only ever the digest. The plaintext identifier does not survive normalise().
        suspect.setNationalIdHash(identity.nationalIdHash());
        if (suspect.getPassportNumber() == null) {
            suspect.setPassportNumber(identity.passportNumber());
        }
        suspect.setInterpolFileNo(blankToNull(request.interpolFileNo()));
        suspect.setInterpolNotice(blankToNull(request.interpolNotice()));
        suspect.setCreatedBy(user.userId());
        suspect.setCreatedAt(OffsetDateTime.now());
        suspect.setUpdatedAt(OffsetDateTime.now());

        Suspect saved = repository.save(suspect);
        // Two columns are produced BY the database: `ims_reference` by the
        // trg_suspects_ims_ref trigger, and `full_name` as a GENERATED ALWAYS column
        // over the name parts. A flush alone is not enough — findById returns the same
        // instance out of the persistence context, still holding nulls — so the row has
        // to be re-read. Without the refresh the response to the very request that
        // created the person carries no name and no reference.
        repository.flush();
        Suspect reloaded = repository.findById(saved.getId()).orElse(saved);
        entityManager.refresh(reloaded);

        persons.writeProfile(reloaded.getId(), request.personProfile());

        SuspectResponse response = SuspectResponse.from(reloaded);
        audit.event("SUSPECT_CREATED", "CREATE")
                .actor(user)
                .target("suspect", reloaded.getId())
                .classification(reloaded.getClearanceLevel())
                .after(response)
                .context(ctx)
                .save();

        return response;
    }

    /**
     * Fold the structured address chains into the free-text notes column.
     *
     * <p>{@code suspects} has no columns for addresses; the chains are validated for
     * correctness and then stored as readable text alongside whatever notes the
     * officer wrote.
     */
    private String composeNotes(CreateSuspectRequest request, boolean international) {
        StringBuilder out = new StringBuilder();
        if (request.notes() != null && !request.notes().isBlank()) {
            out.append(request.notes().trim());
        }
        if (international) {
            appendForeign(out, "Place of birth", request.birthplace());
            appendForeign(out, "Residence", request.residence());
            appendForeign(out, "Domicile", request.domicile());
            if (request.interpolFileNo() != null && !request.interpolFileNo().isBlank()) {
                appendLine(out, "INTERPOL file: " + request.interpolFileNo().trim());
            }
            if (request.interpolNotice() != null && !request.interpolNotice().isBlank()) {
                appendLine(out, "INTERPOL notice: " + request.interpolNotice().trim());
            }
        } else {
            appendChain(out, "Place of birth", request.birthplace(), "district");
            appendChain(out, "Residence", request.residence(), "village");
            appendChain(out, "Domicile", request.domicile(), "village");
        }
        return out.isEmpty() ? null : out.toString();
    }

    /**
     * A foreign address, written out in the order it is read rather than validated.
     *
     * <p>The same three keys the Rwandan form uses carry different levels here —
     * {@code country / province / district} is read as country, state or region, and
     * city. Nothing checks them against a dataset, because no dataset this system holds
     * covers them, and inventing one would assert a precision the source never had.
     */
    private void appendForeign(StringBuilder out, String label, Map<String, Object> raw) {
        if (raw == null || raw.isEmpty()) {
            return;
        }
        List<String> parts = new java.util.ArrayList<>();
        for (String key : List.of("street", "city", "district", "province", "state", "country")) {
            Object v = raw.get(key);
            if (v != null && !String.valueOf(v).isBlank() && !parts.contains(String.valueOf(v).trim())) {
                parts.add(String.valueOf(v).trim());
            }
        }
        if (parts.isEmpty()) {
            return;
        }
        appendLine(out, label + ": " + String.join(", ", parts));
    }

    private static void appendLine(StringBuilder out, String line) {
        if (!out.isEmpty()) {
            out.append('\n');
        }
        out.append(line);
    }

    private void appendChain(StringBuilder out, String label, Map<String, Object> raw, String depth) {
        if (raw == null || raw.isEmpty()) {
            return;
        }
        String formatted = RwLocationService.format(RwLocationService.chainFrom(raw, null), depth);
        if (formatted.isBlank()) {
            return;
        }
        if (!out.isEmpty()) {
            out.append('\n');
        }
        out.append(label).append(": ").append(formatted);
    }

    private static String orDefault(String value, String fallback) {
        return (value == null || value.isBlank()) ? fallback : value;
    }

    private static String blankToNull(String value) {
        return (value == null || value.isBlank()) ? null : value;
    }
}
