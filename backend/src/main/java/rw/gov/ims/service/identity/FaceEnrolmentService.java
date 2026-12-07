package rw.gov.ims.service.identity;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.config.ImsProperties;
import rw.gov.ims.domain.PersonMedia;
import rw.gov.ims.repository.PersonMediaRepository;
import rw.gov.ims.repository.SuspectRepository;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.Rbac;
import rw.gov.ims.service.AuditService;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * Adds a stored photograph to the face-match corpus.
 *
 * <h2>Why enrolment is a separate step from upload</h2>
 * <p>Storing somebody's photograph and making them findable by their face are two
 * different acts with two different consequences, and collapsing them would mean
 * that attaching a picture to a file silently enrolled that person in a national
 * biometric search index. They stay separate so that the second one is a decision
 * somebody makes, and one that appears in the audit trail as its own entry.
 *
 * <p>It also keeps the model out of the server. Extraction runs on the capture
 * device (the officer's phone, which already runs InsightFace) and the backend
 * receives a vector. A Spring service that decoded images and ran a neural
 * network would be a different system with different operational requirements, and
 * P11 does not need it to match faces.
 *
 * <h2>The embedding is bound to the image, not to the person</h2>
 * <p>{@code person_face_embeddings.media_id} cascades from {@code person_media}, so
 * deleting a photograph deletes the biometric derived from it. An erasure request
 * under Law No. 058/2021 that removed the picture but left a vector that still
 * matches the person's face would not be an erasure.
 */
@Service
public class FaceEnrolmentService {

    private final ImsProperties properties;
    private final FaceEmbeddingStore embeddings;
    private final PersonMediaRepository media;
    private final SuspectRepository suspects;
    private final VerificationLog verifications;
    private final AuditService audit;

    public FaceEnrolmentService(ImsProperties properties,
                                FaceEmbeddingStore embeddings,
                                PersonMediaRepository media,
                                SuspectRepository suspects,
                                VerificationLog verifications,
                                AuditService audit) {
        this.properties = properties;
        this.embeddings = embeddings;
        this.media = media;
        this.suspects = suspects;
        this.verifications = verifications;
        this.audit = audit;
    }

    @Transactional
    public Map<String, Object> enrol(AuthPayload user, Map<String, Object> body,
                                     RequestContext ctx) {
        ImsProperties.Identity cfg = properties.getIdentity();

        if (!embeddings.tableExists()) {
            throw ApiException.unavailable(
                    "The face corpus is not available — apply "
                            + "database/identity_p11_migration.sql");
        }

        UUID mediaId = uuid(body.get("media_id"));
        PersonMedia object = media.findById(mediaId)
                .orElseThrow(() -> ApiException.notFound("No such media object"));

        if (!"FACE".equalsIgnoreCase(object.getMediaType())) {
            // Enrolling an ID document photograph would put a picture of a card into
            // the face index, where it will never match a live face and will quietly
            // dilute the corpus.
            throw ApiException.badRequest(
                    "Only FACE images can be enrolled; this object is " + object.getMediaType());
        }

        var subject = suspects.findById(object.getSuspectId())
                .orElseThrow(() -> ApiException.notFound("Registry record not found"));

        String subjectClearance = subject.getClearanceLevel() == null
                ? "UNCLASSIFIED" : subject.getClearanceLevel();
        if (!Rbac.allowedClearances(user.clearance()).contains(subjectClearance)) {
            audit.event("FACE_ENROLMENT_DENIED", "DENY")
                    .actor(user).target("person_media", mediaId)
                    .classification(subjectClearance)
                    .context(ctx).save();
            throw ApiException.forbidden("Insufficient clearance for this record");
        }

        float[] vector = embedding(body.get("embedding"), cfg.getFaceEmbeddingDimension());
        String model = model(body.get("model"), cfg.getFaceModel());
        String source = source(body.get("capture_source"));

        UUID id = embeddings.store(mediaId, object.getSuspectId(), model, vector,
                source, user.userId(), subjectClearance);

        audit.event("FACE_ENROLLED", "CREATE")
                .actor(user).target("person_media", mediaId)
                .classification(subjectClearance)
                .after(Map.of(
                        "suspect_id", String.valueOf(object.getSuspectId()),
                        "model", model,
                        "dimension", String.valueOf(vector.length),
                        "capture_source", source,
                        // The image's content hash, not the vector. An audit row can
                        // name the object without carrying the biometric itself.
                        "media_sha256", String.valueOf(object.getSha256())))
                .context(ctx).save();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("enrolled", true);
        out.put("embedding_id", id);
        out.put("media_id", mediaId);
        out.put("suspect_id", object.getSuspectId());
        out.put("model", model);
        out.put("dimension", vector.length);
        // The vector is not echoed. Nothing that leaves this service ever carries one.
        out.put("corpus_size", embeddings.size());
        return out;
    }

    /**
     * Whether face matching can usefully be offered, and against how much.
     *
     * <p>The size is scoped to what the caller could match against, for the same
     * reason the dashboard counters are: an estate-wide total tells an under-cleared
     * officer how many classified files exist.
     */
    @Transactional(readOnly = true)
    public Map<String, Object> corpusStatus(AuthPayload user) {
        Map<String, Object> out = new LinkedHashMap<>();
        boolean table = embeddings.tableExists();
        int visible = table
                ? embeddings.corpus(properties.getIdentity().getFaceModel(),
                        properties.getIdentity().getFaceEmbeddingDimension(),
                        Rbac.allowedClearances(user.clearance())).size()
                : 0;
        out.put("available", table && visible > 0 && user.can("person_media:read"));
        out.put("corpus_size", visible);
        // Told apart deliberately: "the migration is missing" and "nobody has been
        // enrolled yet" both produce no matches and need completely different actions.
        out.put("reason", !table ? "MIGRATION_NOT_APPLIED"
                : !user.can("person_media:read") ? "NO_PERMISSION"
                : visible == 0 ? "CORPUS_EMPTY"
                : null);
        return out;
    }

    public boolean logGeneralised() {
        return verifications.generalised();
    }

    // ------------------------------------------------------------------

    private static float[] embedding(Object raw, int expected) {
        if (!(raw instanceof List<?> list) || list.isEmpty()) {
            throw ApiException.badRequest("embedding must be an array of numbers");
        }
        if (list.size() != expected) {
            throw ApiException.badRequest(
                    "embedding must have " + expected + " dimensions; received " + list.size());
        }
        float[] out = new float[list.size()];
        for (int i = 0; i < list.size(); i++) {
            if (!(list.get(i) instanceof Number n)) {
                throw ApiException.badRequest("embedding[" + i + "] is not a number");
            }
            float f = n.floatValue();
            if (Float.isNaN(f) || Float.isInfinite(f)) {
                throw ApiException.badRequest("embedding[" + i + "] is not finite");
            }
            out[i] = f;
        }
        return out;
    }

    private static String model(Object raw, String fallback) {
        String v = raw == null ? null : String.valueOf(raw).trim();
        return v == null || v.isEmpty() ? fallback : v;
    }

    /** Mirrors the {@code media_capture_source} enum. */
    private static final java.util.Set<String> CAPTURE_SOURCES =
            // EDGE_NODE (camera nodes) is out of scope; the enum keeps it for old rows only.
            java.util.Set.of("MOBILE_CAMERA", "UPLOAD");

    private static String source(Object raw) {
        String v = raw == null ? "MOBILE_CAMERA" : String.valueOf(raw).trim().toUpperCase(Locale.ROOT);
        if (!CAPTURE_SOURCES.contains(v)) {
            throw ApiException.badRequest("capture_source must be one of " + CAPTURE_SOURCES);
        }
        return v;
    }

    private static UUID uuid(Object raw) {
        if (raw == null) {
            throw ApiException.badRequest("media_id is required");
        }
        try {
            return UUID.fromString(String.valueOf(raw).trim());
        } catch (IllegalArgumentException e) {
            throw ApiException.badRequest("media_id must be a UUID");
        }
    }

}
