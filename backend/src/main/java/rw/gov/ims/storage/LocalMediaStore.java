package rw.gov.ims.storage;

import org.springframework.stereotype.Service;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.config.ImsProperties;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Media files (suspect photographs, identity documents, field exhibits) on this
 * server's own disk.
 *
 * <p>Replaces Supabase Storage: the platform's data stays on infrastructure in
 * Rwanda that the institutions control. Files live under {@code ims.storage.root},
 * one folder per bucket, outside anything the web server serves.
 *
 * <h2>References and links</h2>
 * The database stores a reference, {@code media://<bucket>/<path>}, never a URL.
 * A browser gets a <b>signed link</b> — the reference, an expiry and an HMAC — made
 * by the endpoint that returned the record, after that endpoint checked the
 * caller may see it. {@code GET /api/v1/media/file} serves a file only for a valid,
 * unexpired signature, so an {@code <img>} tag works without exposing an open URL.
 */
@Service
public class LocalMediaStore {

    public static final String SCHEME = "media://";
    public static final Set<String> BUCKETS = Set.of("person-media", "field-media");
    private static final Pattern SAFE_PATH = Pattern.compile("^[A-Za-z0-9][A-Za-z0-9._-]*(/[A-Za-z0-9][A-Za-z0-9._-]*)*$");
    private static final long LINK_TTL_SECONDS = 300;

    private final Path root;
    private final byte[] signingKey;

    public LocalMediaStore(ImsProperties properties) {
        this.root = Path.of(properties.getStorage().getRoot()).toAbsolutePath().normalize();
        // A separate key when configured; otherwise one derived from the JWT secret, so
        // there is nothing extra to provision and links die when that secret rotates.
        String configured = properties.getStorage().getSigningKey();
        String material = configured != null && !configured.isBlank() ? configured
                : "media-links:" + properties.getJwt().getSecret();
        this.signingKey = sha256(material.getBytes(StandardCharsets.UTF_8));
    }

    public Path root() {
        return root;
    }

    /**
     * Store bytes at {@code bucket/path}. Never overwrites: evidence someone already
     * uploaded must not be silently replaced.
     *
     * @return the reference to keep in the database
     */
    public String put(String bucket, String path, byte[] bytes) {
        Path target = resolve(bucket, path);
        try {
            Files.createDirectories(target.getParent());
            // Write beside the target and move into place, so a reader never sees half a file.
            Path tmp = Files.createTempFile(target.getParent(), ".upload-", ".tmp");
            Files.write(tmp, bytes, StandardOpenOption.TRUNCATE_EXISTING);
            try {
                // No ATOMIC_MOVE: on Windows it silently replaces an existing file. A
                // plain move refuses an existing target, and within one folder it is
                // still a single rename.
                Files.move(tmp, target);
            } catch (FileAlreadyExistsException e) {
                Files.deleteIfExists(tmp);
                throw new ApiException("A file already exists at that path", 409);
            }
        } catch (IOException e) {
            throw new ApiException("Could not store the file", 500);
        }
        return SCHEME + bucket + "/" + path;
    }

    /** The file behind a reference, if it exists. */
    public Optional<Path> file(String ref) {
        String[] parts = parse(ref);
        if (parts == null) {
            return Optional.empty();
        }
        Path p = resolve(parts[0], parts[1]);
        return Files.isRegularFile(p) ? Optional.of(p) : Optional.empty();
    }

    /**
     * A link the browser can use for the next five minutes. Anything that is not one
     * of our references (an old external URL) is returned unchanged.
     */
    public String signedLink(String ref) {
        if (ref == null || !ref.startsWith(SCHEME)) {
            return ref;
        }
        long exp = Instant.now().getEpochSecond() + LINK_TTL_SECONDS;
        return "/api/v1/media/file?r=" + URLEncoder.encode(ref, StandardCharsets.UTF_8) + "&exp=" + exp
                + "&sig=" + sign(ref, exp);
    }

    public String signedLink(String bucket, String path) {
        return signedLink(SCHEME + bucket + "/" + path);
    }

    public boolean verify(String ref, long exp, String sig) {
        if (ref == null || sig == null || exp < Instant.now().getEpochSecond()) {
            return false;
        }
        return MessageDigest.isEqual(sign(ref, exp).getBytes(StandardCharsets.US_ASCII),
                sig.getBytes(StandardCharsets.US_ASCII));
    }

    // ------------------------------------------------------------------

    private String sign(String ref, long exp) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(signingKey, "HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal((ref + "|" + exp).getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /** {bucket, path} for a well-formed reference to a known bucket, else null. */
    static String[] parse(String ref) {
        if (ref == null || !ref.startsWith(SCHEME)) {
            return null;
        }
        String rest = ref.substring(SCHEME.length());
        int slash = rest.indexOf('/');
        if (slash <= 0) {
            return null;
        }
        String bucket = rest.substring(0, slash);
        String path = rest.substring(slash + 1);
        return BUCKETS.contains(bucket) && SAFE_PATH.matcher(path).matches() && !path.contains("..")
                ? new String[]{bucket, path} : null;
    }

    /** Resolve inside the root, refusing anything that would step outside it. */
    private Path resolve(String bucket, String path) {
        if (!BUCKETS.contains(bucket) || path == null || !SAFE_PATH.matcher(path).matches() || path.contains("..")) {
            throw ApiException.badRequest("Invalid media path");
        }
        Path p = root.resolve(bucket).resolve(path).normalize();
        if (!p.startsWith(root.resolve(bucket))) {
            throw ApiException.badRequest("Invalid media path");
        }
        return p;
    }

    private static byte[] sha256(byte[] in) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(in);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
