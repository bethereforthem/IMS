package rw.gov.ims.storage;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.core.io.FileSystemResource;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.MediaTypeFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.AuditService;

import java.io.IOException;
import java.nio.file.Path;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Uploading field exhibits, and serving any stored media through a signed link.
 * See {@link LocalMediaStore}.
 */
@RestController
@RequestMapping("/api/v1/media")
@Tag(name = "Media", description = "Locally stored photographs, documents and field exhibits.")
public class MediaController {

    /** What a field report can carry: photographs, short video, scanned documents. */
    private static final Set<String> EXHIBIT_TYPES = Set.of(
            "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif",
            "video/mp4", "video/quicktime", "video/webm", "application/pdf");
    private static final long MAX_EXHIBIT_BYTES = 52_428_800L;

    private final LocalMediaStore store;
    private final AuditService audit;

    public MediaController(LocalMediaStore store, AuditService audit) {
        this.store = store;
        this.audit = audit;
    }

    @PostMapping(value = "/exhibits", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize("hasAuthority('intel:report')")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Upload a field exhibit",
            description = "Stores one photo, video or document on this server. Returns `ref`, which the report "
                    + "keeps, and a short-lived `url` to preview it.")
    public Map<String, Object> uploadExhibit(@AuthenticationPrincipal AuthPayload user,
                                             @RequestPart("file") MultipartFile file) {
        if (file == null || file.isEmpty()) {
            throw ApiException.badRequest("No file in form data (field: \"file\")");
        }
        String type = file.getContentType();
        if (type == null || !EXHIBIT_TYPES.contains(type)) {
            throw new ApiException("File type not allowed: " + type, 415);
        }
        if (file.getSize() > MAX_EXHIBIT_BYTES) {
            throw new ApiException("File exceeds 50 MB", 413);
        }
        String original = file.getOriginalFilename() == null ? "" : file.getOriginalFilename();
        int dot = original.lastIndexOf('.');
        String ext = dot >= 0 ? original.substring(dot + 1).replaceAll("[^A-Za-z0-9]", "") : "";
        if (ext.isEmpty() || ext.length() > 8) {
            ext = "bin";
        }
        String path = user.userId() + "/" + UUID.randomUUID() + "." + ext.toLowerCase();
        String ref;
        try {
            ref = store.put("field-media", path, file.getBytes());
        } catch (IOException e) {
            throw ApiException.badRequest("Could not read the uploaded file");
        }
        audit.event("MEDIA_EXHIBIT_UPLOADED", "CREATE").actor(user)
                .after(Map.of("ref", ref, "content_type", type, "size", file.getSize()))
                .currentContext().saveAsync();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ref", ref);
        out.put("url", store.signedLink(ref));
        out.put("content_type", type);
        out.put("size", file.getSize());
        return out;
    }

    /**
     * Serve one file for a valid signed link. No session is needed: the signature is
     * the authorisation, issued only by an endpoint that checked the caller, and it
     * expires within minutes.
     */
    @GetMapping("/file")
    @Operation(summary = "Fetch a stored file through a signed link")
    public ResponseEntity<FileSystemResource> file(@RequestParam("r") String ref, @RequestParam("exp") long exp,
                                                   @RequestParam("sig") String sig) {
        if (!store.verify(ref, exp, sig)) {
            throw ApiException.forbidden("This link is invalid or has expired.");
        }
        Path p = store.file(ref).orElseThrow(() -> ApiException.notFound("File not found"));
        MediaType type = MediaTypeFactory.getMediaType(p.getFileName().toString())
                .orElse(MediaType.APPLICATION_OCTET_STREAM);
        return ResponseEntity.ok()
                .contentType(type)
                .cacheControl(CacheControl.maxAge(Duration.ofMinutes(5)).cachePrivate())
                .header("X-Content-Type-Options", "nosniff")
                .header(HttpHeaders.CONTENT_DISPOSITION, "inline")
                .body(new FileSystemResource(p));
    }
}
