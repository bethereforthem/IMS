package rw.gov.ims.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.UuidGenerator;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * A stored photograph or scanned identity document.
 *
 * <p>"Whoever is recorded in the system, his/her images should be stored" — this
 * is the store behind face scan, the photograph on every intake form, and visual
 * confirmation at a checkpoint.
 *
 * <p><strong>No bytes, no public URLs.</strong> A row holds a bucket and an
 * object path. The {@code person-media} bucket is PRIVATE, unlike the existing
 * public {@code field-media} bucket: biometric and identity-document images must
 * be served through a short-lived signed URL minted after an authorisation
 * check, and every such read is audited.
 *
 * <p>{@code media_type} is the {@code person_media_type} enum (FACE,
 * ID_DOCUMENT, PASSPORT, SCENE, OTHER); {@code capture_source} is
 * {@code media_capture_source} (MOBILE_CAMERA, UPLOAD, EDGE_NODE).
 */
@Entity
@Table(name = "person_media")
@Getter
@Setter
public class PersonMedia {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "suspect_id", nullable = false)
    private UUID suspectId;

    /** person_media_type enum. */
    @Column(name = "media_type", nullable = false)
    private String mediaType;

    /** media_capture_source enum. */
    @Column(name = "capture_source", nullable = false)
    private String captureSource = "UPLOAD";

    @Column(name = "storage_bucket", nullable = false)
    private String storageBucket = "person-media";

    @Column(name = "storage_path", nullable = false)
    private String storagePath;

    @Column(name = "mime_type")
    private String mimeType;

    @Column(name = "size_bytes")
    private Long sizeBytes;

    /**
     * SHA-256 of the file. Deduplicates re-uploads, detects tampering, and gives
     * an audit entry a handle on the object that does not name the subject.
     */
    @Column(name = "sha256")
    private String sha256;

    /**
     * The single image shown as "the" photograph of this person, enforced by a
     * partial unique index on (suspect_id, media_type) rather than by
     * convention — otherwise two rows both claim it and the profile picture
     * depends on scan order.
     */
    @Column(name = "is_primary", nullable = false)
    private boolean primary = false;

    @Column(name = "captured_by")
    private UUID capturedBy;

    @Column(name = "captured_at", nullable = false)
    private OffsetDateTime capturedAt = OffsetDateTime.now();

    @Column(name = "clearance_level", nullable = false)
    private String clearanceLevel = "CONFIDENTIAL";

    @Column(name = "notes")
    private String notes;

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();

    @Column(name = "updated_at", nullable = false)
    private OffsetDateTime updatedAt = OffsetDateTime.now();
}
