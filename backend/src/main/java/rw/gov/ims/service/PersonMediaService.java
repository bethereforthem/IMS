package rw.gov.ims.service;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.config.ImsProperties;
import rw.gov.ims.domain.PersonMedia;
import rw.gov.ims.repository.PersonMediaRepository;
import rw.gov.ims.repository.SuspectRepository;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.Rbac;
import rw.gov.ims.storage.LocalMediaStore;
import rw.gov.ims.util.Hashing;

import java.io.IOException;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Photographs and scanned identity documents for a registry person.
 *
 * <p>"Whoever is recorded in the system, his/her images should be stored."
 *
 * <h2>Where the files are</h2>
 * On this server's disk, in the {@code person-media} folder of {@link LocalMediaStore}
 * (they used to be in Supabase Storage, outside Rwanda). These are faces and identity
 * documents: every read is a short-lived signed link minted after an authorisation
 * check, never an open URL that would publish the biometric corpus to anyone who saw it.
 */
@Service
public class PersonMediaService {

    /** Still images and scanned documents only. Video belongs in field-media. */
    private static final Set<String> ALLOWED_TYPES = Set.of(
            "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif",
            "application/pdf");

    private static final String BUCKET = "person-media";
    private static final long MAX_BYTES = 20L * 1024 * 1024;
    /** Long enough to render a page, short enough that a leaked link is stale fast. */

    private static final Set<String> MEDIA_TYPES =
            Set.of("FACE", "ID_DOCUMENT", "PASSPORT", "SCENE", "OTHER");
    private static final Set<String> CAPTURE_SOURCES =
            // EDGE_NODE (camera nodes) is out of scope; the enum keeps it for old rows only.
            Set.of("MOBILE_CAMERA", "UPLOAD");

    private final ImsProperties properties;
    private final PersonMediaRepository media;
    private final SuspectRepository suspects;
    private final AuditService audit;
    private final LocalMediaStore store;

    public PersonMediaService(ImsProperties properties,
                              PersonMediaRepository media,
                              SuspectRepository suspects,
                              AuditService audit, LocalMediaStore store) {
        this.store = store;
        this.properties = properties;
        this.media = media;
        this.suspects = suspects;
        this.audit = audit;
    }

    // ------------------------------------------------------------------
    // Write
    // ------------------------------------------------------------------

    @Transactional
    public Map<String, Object> upload(AuthPayload user, UUID suspectId, MultipartFile file,
                                      String mediaType, String captureSource, boolean primary,
                                      RequestContext ctx) {

        if (file == null || file.isEmpty()) {
            throw ApiException.badRequest("No file in form data (field: \"file\")");
        }

        String type = mediaType == null ? "FACE" : mediaType.trim().toUpperCase(java.util.Locale.ROOT);
        if (!MEDIA_TYPES.contains(type)) {
            throw ApiException.badRequest("media_type must be one of " + MEDIA_TYPES);
        }
        String source = captureSource == null ? "UPLOAD" : captureSource.trim().toUpperCase(java.util.Locale.ROOT);
        if (!CAPTURE_SOURCES.contains(source)) {
            throw ApiException.badRequest("capture_source must be one of " + CAPTURE_SOURCES);
        }

        var subject = suspects.findById(suspectId)
                .orElseThrow(() -> ApiException.notFound("Registry record not found"));

        // Clearance is enforced on the subject, not the file: an officer who may not read
        // this person's file must not be able to attach a photograph to it either.
        if (!Rbac.allowedClearances(user.clearance()).contains(subject.getClearanceLevel())) {
            audit.event("PERSON_MEDIA_WRITE_DENIED", "DENY")
                    .actor(user).target("suspect", suspectId)
                    .classification(subject.getClearanceLevel())
                    .context(ctx).save();
            throw ApiException.forbidden("Insufficient clearance for this record");
        }

        String contentType = file.getContentType();
        if (contentType == null || !ALLOWED_TYPES.contains(contentType)) {
            throw new ApiException("File type not allowed: " + contentType, 415);
        }
        if (file.getSize() > MAX_BYTES) {
            throw new ApiException("File exceeds " + (MAX_BYTES / (1024 * 1024)) + " MB limit", 413);
        }

        byte[] bytes;
        try {
            bytes = file.getBytes();
        } catch (IOException e) {
            throw new ApiException("Could not read the uploaded file", 400);
        }

        // Content hash first: an identical image already held needs no second copy, and
        // the hash is what lets an audit entry name the object without naming the person.
        String sha256 = Hashing.sha256Hex(bytes);
        for (PersonMedia existing : media.findBySha256(sha256)) {
            if (existing.getSuspectId().equals(suspectId)) {
                return describe(existing, false);
            }
        }

        String extension = extensionOf(file.getOriginalFilename(), contentType);
        String path = suspectId + "/" + type.toLowerCase(java.util.Locale.ROOT)
                + "-" + System.currentTimeMillis() + "." + extension;

        // On this server's disk (LocalMediaStore): nothing leaves the country.
        store.put(BUCKET, path, bytes);

        // Demote any current primary of this type before claiming it — the partial unique
        // index would otherwise reject the insert, and the officer would see a 500 for
        // what is a perfectly ordinary "use this photo instead".
        if (primary) {
            media.findPrimary(suspectId, type).ifPresent(current -> {
                current.setPrimary(false);
                current.setUpdatedAt(OffsetDateTime.now());
                media.save(current);
            });
        }

        PersonMedia row = new PersonMedia();
        row.setSuspectId(suspectId);
        row.setMediaType(type);
        row.setCaptureSource(source);
        row.setStorageBucket(BUCKET);
        row.setStoragePath(path);
        row.setMimeType(contentType);
        row.setSizeBytes(file.getSize());
        row.setSha256(sha256);
        row.setPrimary(primary);
        row.setCapturedBy(user.userId());
        row.setCapturedAt(OffsetDateTime.now());
        row.setClearanceLevel(subject.getClearanceLevel());
        row.setCreatedAt(OffsetDateTime.now());
        row.setUpdatedAt(OffsetDateTime.now());
        PersonMedia saved = media.save(row);

        audit.event("PERSON_MEDIA_UPLOADED", "CREATE")
                .actor(user).target("person_media", saved.getId())
                .classification(subject.getClearanceLevel())
                .after(Map.of(
                        "suspect_id", String.valueOf(suspectId),
                        "media_type", type,
                        "capture_source", source,
                        "sha256", sha256))
                .context(ctx).save();

        return describe(saved, true);
    }

    // ------------------------------------------------------------------
    // Read
    // ------------------------------------------------------------------

    /**
     * Metadata plus a freshly signed URL per object.
     *
     * <p>Listing somebody's photographs is a read of biometric data, so it is audited as
     * one — not silently, the way a metadata query might otherwise slip through.
     */
    @Transactional(readOnly = true)
    public List<Map<String, Object>> list(AuthPayload user, UUID suspectId, RequestContext ctx) {
        var subject = suspects.findById(suspectId)
                .orElseThrow(() -> ApiException.notFound("Registry record not found"));

        if (!Rbac.allowedClearances(user.clearance()).contains(subject.getClearanceLevel())) {
            audit.event("PERSON_MEDIA_READ_DENIED", "DENY")
                    .actor(user).target("suspect", suspectId)
                    .classification(subject.getClearanceLevel())
                    .context(ctx).save();
            throw ApiException.forbidden("Insufficient clearance for this record");
        }

        List<PersonMedia> rows = media.findBySuspectIdOrderByCapturedAtDesc(suspectId);

        List<Map<String, Object>> out = new ArrayList<>();
        for (PersonMedia row : rows) {
            out.add(describe(row, true));
        }

        if (!rows.isEmpty()) {
            audit.event("PERSON_MEDIA_VIEWED", "READ")
                    .actor(user).target("suspect", suspectId)
                    .classification(subject.getClearanceLevel())
                    .after(Map.of("objects", String.valueOf(rows.size())))
                    .context(ctx).save();
        }
        return out;
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    private Map<String, Object> describe(PersonMedia row, boolean sign) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", row.getId());
        m.put("suspect_id", row.getSuspectId());
        m.put("media_type", row.getMediaType());
        m.put("capture_source", row.getCaptureSource());
        m.put("storage_bucket", row.getStorageBucket());
        m.put("storage_path", row.getStoragePath());
        m.put("mime_type", row.getMimeType());
        m.put("size_bytes", row.getSizeBytes());
        m.put("sha256", row.getSha256());
        m.put("is_primary", row.isPrimary());
        m.put("captured_by", row.getCapturedBy());
        m.put("captured_at", row.getCapturedAt());
        m.put("clearance_level", row.getClearanceLevel());
        m.put("signed_url", sign ? store.signedLink(BUCKET, row.getStoragePath()) : null);
        return m;
    }

    private static String extensionOf(String originalFilename, String contentType) {
        String original = originalFilename == null ? "" : originalFilename;
        int dot = original.lastIndexOf('.');
        String ext = (dot >= 0 && dot < original.length() - 1)
                ? original.substring(dot + 1).replaceAll("[^A-Za-z0-9]", "")
                : "";
        if (!ext.isEmpty()) {
            return ext;
        }
        return switch (contentType) {
            case "image/png" -> "png";
            case "image/webp" -> "webp";
            case "image/heic", "image/heif" -> "heic";
            case "application/pdf" -> "pdf";
            default -> "jpg";
        };
    }
}
