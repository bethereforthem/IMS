package rw.gov.ims.util;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/**
 * The one place National IDs and tokens are hashed.
 *
 * <p>Lower-case hex SHA-256, matching Postgres's
 * {@code encode(sha256('…'::bytea), 'hex')} and the digest every existing row was
 * written with. A different encoding here — upper case, base64, a salt — would not
 * fail; it would simply never match, so a wanted person would come back clean.
 */
public final class Hashing {

    private Hashing() {
    }

    public static String sha256Hex(String value) {
        return sha256Hex(value.getBytes(StandardCharsets.UTF_8));
    }

    /**
     * Digest of raw bytes — for file content, where the hash deduplicates an
     * identical upload and gives an audit entry a handle on the object that does
     * not name its subject.
     *
     * <p>Same encoding as the string form on purpose. Two hashing conventions in
     * one system is how a stored digest silently stops matching a computed one.
     */
    public static String sha256Hex(byte[] value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value);
            StringBuilder hex = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                hex.append(Character.forDigit((b >> 4) & 0xF, 16));
                hex.append(Character.forDigit(b & 0xF, 16));
            }
            return hex.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }
}
