package rw.gov.ims.service;

import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import org.springframework.web.multipart.MultipartFile;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.config.ImsProperties;
import rw.gov.ims.security.AuthPayload;

import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

/**
 * Field media (photos and video from the mobile agents) in Supabase Storage.
 *
 * <p>The only part of this service that speaks to Supabase over HTTP — everything else
 * reaches Postgres over JDBC. Media is deliberately not in the database: these are
 * tens of megabytes per incident, and a bytea column would drag every query that
 * touches the row.
 */
@Service
public class MediaStorageService {

    /** What an incident camera actually produces. Anything else is refused. */
    private static final Set<String> ALLOWED_TYPES = Set.of(
            "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif",
            "video/mp4", "video/quicktime", "video/x-msvideo", "video/webm");

    private final ImsProperties properties;
    private final RestClient restClient;

    public MediaStorageService(ImsProperties properties) {
        this.properties = properties;
        this.restClient = RestClient.builder().build();
    }

    /**
     * Store one file and return its public URL.
     *
     * <p>The path is scoped to the uploading agent, so one agent's media cannot collide
     * with another's and the owner is evident from the key alone. {@code upsert} is off:
     * a repeated upload must not overwrite an existing exhibit.
     */
    public Map<String, Object> upload(AuthPayload user, MultipartFile file) {
        ImsProperties.Storage storage = properties.getStorage();
        if (!storage.isConfigured()) {
            throw ApiException.unavailable(
                    "Media storage is not configured — set SUPABASE_URL and SUPABASE_SERVICE_KEY");
        }

        if (file == null || file.isEmpty()) {
            throw ApiException.badRequest("No file in form data (field: \"file\")");
        }

        String contentType = file.getContentType();
        if (contentType == null || !ALLOWED_TYPES.contains(contentType)) {
            throw new ApiException("File type not allowed: " + contentType, 415);
        }

        if (file.getSize() > storage.getMaxFileBytes()) {
            throw new ApiException(
                    "File exceeds " + (storage.getMaxFileBytes() / (1024 * 1024)) + " MB limit", 413);
        }

        String original = file.getOriginalFilename() == null ? "" : file.getOriginalFilename();
        int dot = original.lastIndexOf('.');
        String extension = (dot >= 0 && dot < original.length() - 1)
                ? original.substring(dot + 1).replaceAll("[^A-Za-z0-9]", "")
                : "bin";
        if (extension.isEmpty()) {
            extension = "bin";
        }

        String path = user.userId() + "/" + System.currentTimeMillis() + "." + extension;
        String base = storage.getSupabaseUrl().replaceAll("/+$", "");
        String uploadUrl = base + "/storage/v1/object/" + storage.getBucket() + "/" + path;

        try {
            restClient.post()
                    .uri(uploadUrl)
                    .header("Authorization", "Bearer " + storage.getServiceKey())
                    .header("apikey", storage.getServiceKey())
                    // Refuse to replace an existing object rather than silently
                    // overwriting evidence someone else uploaded.
                    .header("x-upsert", "false")
                    .contentType(MediaType.parseMediaType(contentType))
                    .body(file.getBytes())
                    .retrieve()
                    .toBodilessEntity();
        } catch (IOException e) {
            throw new ApiException("Could not read the uploaded file", 400);
        } catch (RuntimeException e) {
            throw new ApiException("Upload failed: " + e.getMessage(), 502);
        }

        String publicUrl = base + "/storage/v1/object/public/" + storage.getBucket() + "/" + path;

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("url", publicUrl);
        out.put("path", path);
        out.put("bucket", storage.getBucket());
        out.put("content_type", contentType);
        out.put("size", file.getSize());
        return out;
    }
}
