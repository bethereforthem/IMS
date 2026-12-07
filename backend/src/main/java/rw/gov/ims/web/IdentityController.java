package rw.gov.ims.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.config.ImsProperties;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.identity.FaceEnrolmentService;
import rw.gov.ims.service.identity.IdentityVerificationService;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * How the system establishes who a person is (P11, mandate verification clause).
 *
 * <p>Five methods, one endpoint. What separates this from
 * {@code /clearance-check} is the question asked: this one answers "who is this",
 * that one answers "is this person clear". They carry different permissions and
 * different audit trails on purpose — an identity lookup must not be a criminal
 * record disclosure.
 */
@RestController
@RequestMapping("/api/v1/identity")
@Tag(name = "Identity verification",
        description = "ID scan, passport scan, manual entry, face scan, name and telephone.")
public class IdentityController {

    private final IdentityVerificationService identity;
    private final FaceEnrolmentService enrolment;
    private final ImsProperties properties;

    public IdentityController(IdentityVerificationService identity,
                              FaceEnrolmentService enrolment,
                              ImsProperties properties) {
        this.identity = identity;
        this.enrolment = enrolment;
        this.properties = properties;
    }

    /**
     * {@code nid:scan} rather than {@code nid:scan:result_only}: this returns a name,
     * which is exactly what the result-only permission exists to withhold. A village
     * leader establishes whether somebody is clear, not who they are.
     */
    @PostMapping("/verify")
    @PreAuthorize("hasAuthority('nid:scan')")
    @Operation(summary = "Establish who a person is",
            description = """
                    One entry point, five methods, chosen by `method`:

                    * `ID_SCAN` — camera + OCR on the device. Send `national_id_hash`
                      (hashed where it was read) or `national_id` if OCR failed and the
                      officer typed it.
                    * `PASSPORT_SCAN` — send `passport`, parsed from the MRZ on the device.
                    * `MANUAL_ID` — send `national_id`. The universal fallback: every
                      platform, no peripheral, and where every other method degrades to.
                    * `FACE_SCAN` — send `embedding`, an array of floats extracted on the
                      device. Returns **candidates for a human to confirm**, never an
                      identification, whatever the score.
                    * `NAME_SEARCH` / `PHONE_SEARCH` — send `full_name` or `phone`. Exact
                      match only; the anti-enumeration rules are P10's and are shared.

                    The plaintext National ID is never stored. A scan hashes on the
                    device; a `national_id` sent here is hashed before anything is logged
                    or written.

                    Every attempt is recorded in `nid_verifications` with method,
                    outcome, confidence, actor and GPS — including the misses, which are
                    the shape of somebody probing the register.

                    The response answers who, not what is held against them. Run
                    `/clearance-check` for that.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Resolved, candidates, or nothing"),
            @ApiResponse(responseCode = "400", description = "Unknown method, or a missing or malformed identifier"),
            @ApiResponse(responseCode = "403", description = "Role cannot use this method")
    })
    public Map<String, Object> verify(@AuthenticationPrincipal AuthPayload user,
                                      @RequestBody Map<String, Object> body,
                                      HttpServletRequest http) {
        return identity.verify(user, body, RequestContext.from(http));
    }

    @PostMapping("/confirm")
    @PreAuthorize("hasAuthority('suspects:read')")
    @Operation(summary = "Confirm a proposed candidate is the person present",
            description = """
                    The step that turns a face match into something the system may act
                    on. A similarity score proposes; a named officer confirms; the
                    confirmation is the record.

                    Deliberately a separate call from the match. A confirmation that
                    could ride along in the same request would be sent by a client that
                    had decided on the officer's behalf.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Confirmed and recorded"),
            @ApiResponse(responseCode = "400", description = "Missing verification_id or subject_id"),
            @ApiResponse(responseCode = "403", description = "Insufficient clearance for the subject"),
            @ApiResponse(responseCode = "404", description = "No such registry record")
    })
    public Map<String, Object> confirm(@AuthenticationPrincipal AuthPayload user,
                                       @RequestBody Map<String, Object> body,
                                       HttpServletRequest http) {
        return identity.confirm(user, body, RequestContext.from(http));
    }

    @PostMapping("/face-enrolment")
    @PreAuthorize("hasAuthority('person_media:write')")
    @Operation(summary = "Register a face embedding for a stored photograph",
            description = """
                    Adds one image to the face-match corpus. The embedding is extracted
                    on the capture device (the officer's phone) — the server runs no model
                    — and is stored against an existing `person_media` FACE object so
                    that a photograph and its biometric are deleted together.

                    Embeddings are never returned by any endpoint. A client holding the
                    corpus could match against everyone, offline, forever.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Enrolled"),
            @ApiResponse(responseCode = "400", description = "Bad embedding, or the media object is not a FACE"),
            @ApiResponse(responseCode = "403", description = "Insufficient clearance for the subject"),
            @ApiResponse(responseCode = "404", description = "No such media object"),
            @ApiResponse(responseCode = "503", description = "identity_p11_migration.sql not applied")
    })
    public Map<String, Object> enrol(@AuthenticationPrincipal AuthPayload user,
                                     @RequestBody Map<String, Object> body,
                                     HttpServletRequest http) {
        return enrolment.enrol(user, body, RequestContext.from(http));
    }

    /**
     * What the client needs in order to decide which methods to offer, without
     * hardcoding any of it.
     *
     * <p>The threshold is disclosed because an officer shown a similarity score has to
     * be able to see what bar it cleared, and because a client that hardcoded 0.62
     * would silently disagree with the server the day it is retuned.
     */
    @GetMapping("/capabilities")
    @PreAuthorize("hasAuthority('nid:scan')")
    @Operation(summary = "Server-side identity capabilities",
            description = """
                    Which methods this deployment can actually serve. Face matching
                    reports unavailable when the corpus table is absent or empty, so a
                    client can hide a method that would return nothing rather than
                    offering a button that always says "no match".

                    Client-side capability — is there a camera on this device — is
                    detected in the browser or the app by feature detection, never by
                    user agent, and never here.""")
    @ApiResponses({@ApiResponse(responseCode = "200", description = "Capabilities")})
    public Map<String, Object> capabilities(@AuthenticationPrincipal AuthPayload user) {
        ImsProperties.Identity cfg = properties.getIdentity();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("methods", java.util.List.of(
                "ID_SCAN", "PASSPORT_SCAN", "MANUAL_ID", "FACE_SCAN", "NAME_SEARCH", "PHONE_SEARCH"));
        out.put("face_match", enrolment.corpusStatus(user));
        out.put("face_match_threshold", cfg.getFaceMatchThreshold());
        out.put("face_model", cfg.getFaceModel());
        out.put("face_embedding_dimension", cfg.getFaceEmbeddingDimension());
        out.put("face_match_max_candidates", cfg.getFaceMatchMaxCandidates());
        // Three states, never two. "Not checked" is an absent integration, not a
        // failed check, and a UI that renders them the same way is lying about one.
        out.put("nida_live", cfg.isNidaEnabled());
        out.put("verification_log_generalised", enrolment.logGeneralised());
        return out;
    }
}
