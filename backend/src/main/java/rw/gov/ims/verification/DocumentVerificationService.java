package rw.gov.ims.verification;

import org.springframework.dao.DataAccessException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.AuditService;

import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * The registry behind the QR code on every exported PDF.
 *
 * <p>Issuing is authenticated: the exporting officer's identity is taken from the token,
 * never from the body, so a document always names the person who really produced it.
 * Looking a code up is public — the person scanning a sheet of paper has no account —
 * and therefore answers only with what identifies the document, never what it says
 * (see {@code 20261205_document_verifications.sql}).
 */
@Service
public class DocumentVerificationService {

    /** Crockford base32: no I, L, O or U, so a code read aloud or retyped survives. */
    private static final char[] ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ".toCharArray();
    private static final Pattern HASH = Pattern.compile("^[0-9a-f]{64}$");
    private static final Pattern CODE = Pattern.compile("^[A-Z0-9-]{8,40}$");

    private static final Map<String, String> PREFIX = Map.of(
            "INVESTIGATION_REPORT", "RIB",
            "INTEL_REPORT", "INT",
            "CUSTODY_RECORD", "RCS");

    private final JdbcTemplate jdbc;
    private final AuditService audit;
    private final SecureRandom random = new SecureRandom();

    public DocumentVerificationService(JdbcTemplate jdbc, AuditService audit) {
        this.jdbc = jdbc;
        this.audit = audit;
    }

    public record IssueRequest(String doc_type, String reference, String classification,
                               String content_hash, Integer page_count) {
    }

    public record Issued(String code, String doc_type, String content_hash,
                         OffsetDateTime issued_at, String issued_by_name,
                         String issued_by_badge, String institution) {
    }

    /** What an unauthenticated scanner is told. Nothing in it is classified content. */
    public record Verification(boolean valid, String status, String code, String doc_type,
                               String reference, String classification, String fingerprint,
                               String content_hash, OffsetDateTime issued_at,
                               String issued_by_name, String issued_by_badge,
                               String institution, OffsetDateTime revoked_at,
                               String revoked_reason, int scan_count) {
    }

    public Issued issue(AuthPayload user, IssueRequest body) {
        if (body == null) throw ApiException.badRequest("request body is required");
        String prefix = PREFIX.get(body.doc_type());
        if (prefix == null) {
            throw ApiException.badRequest("doc_type must be one of: " + String.join(", ", PREFIX.keySet()));
        }
        String hash = body.content_hash() == null ? "" : body.content_hash().toLowerCase();
        if (!HASH.matcher(hash).matches()) {
            throw ApiException.badRequest("content_hash must be a SHA-256 hex digest");
        }
        String reference = clip(body.reference(), 120);
        String classification = clip(body.classification(), 40);
        Integer pages = body.page_count() != null && body.page_count() > 0 && body.page_count() <= 10000
                ? body.page_count() : null;

        // 80 random bits; a collision is astronomically unlikely, but the UNIQUE
        // constraint is the real guarantee, so retry rather than assume.
        for (int attempt = 0; attempt < 5; attempt++) {
            String code = newCode(prefix);
            try {
                OffsetDateTime at = jdbc.queryForObject("""
                        INSERT INTO public.document_verifications
                          (code, doc_type, reference, classification, content_hash, page_count,
                           issued_by, issued_by_name, issued_by_badge, institution)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        RETURNING issued_at
                        """, OffsetDateTime.class,
                        code, body.doc_type(), reference, classification, hash, pages,
                        user.userId(), user.fullName(), user.badgeNumber(), user.institution());

                audit.event("DOCUMENT_ISSUED", "CREATE")
                        .actor(user)
                        .targetRef("document_verification", code)
                        .classification(classification)
                        .after(Map.of("code", code, "doc_type", body.doc_type(),
                                "reference", reference == null ? "" : reference, "content_hash", hash))
                        .currentContext()
                        .save();

                return new Issued(code, body.doc_type(), hash, at, user.fullName(),
                        user.badgeNumber(), user.institution());
            } catch (DuplicateKeyException e) {
                // try another code
            } catch (DataAccessException e) {
                throw ApiException.unavailable(
                        "Document verification registry is unavailable (apply 20261205_document_verifications.sql)");
            }
        }
        throw ApiException.unavailable("Could not allocate a verification code");
    }

    /** The public lookup. Counts the scan; an unknown code is a plain 404. */
    public Verification verify(String rawCode) {
        String code = rawCode == null ? "" : rawCode.trim().toUpperCase();
        if (!CODE.matcher(code).matches()) throw ApiException.notFound("No document is registered under this code");

        Optional<Verification> found;
        try {
            found = jdbc.query("""
                    UPDATE public.document_verifications
                       SET scan_count = scan_count + 1, last_scanned_at = now()
                     WHERE code = ?
                    RETURNING code, doc_type, reference, classification, content_hash, issued_at,
                              issued_by_name, issued_by_badge, institution, revoked_at,
                              revoked_reason, scan_count
                    """, (rs, i) -> {
                OffsetDateTime revokedAt = rs.getObject("revoked_at", OffsetDateTime.class);
                String hash = rs.getString("content_hash");
                return new Verification(
                        revokedAt == null,
                        revokedAt == null ? "AUTHENTIC" : "REVOKED",
                        rs.getString("code"),
                        rs.getString("doc_type"),
                        rs.getString("reference"),
                        rs.getString("classification"),
                        hash.substring(0, 16).toUpperCase(),
                        hash,
                        rs.getObject("issued_at", OffsetDateTime.class),
                        rs.getString("issued_by_name"),
                        rs.getString("issued_by_badge"),
                        rs.getString("institution"),
                        revokedAt,
                        rs.getString("revoked_reason"),
                        rs.getInt("scan_count"));
            }, code).stream().findFirst();
        } catch (DataAccessException e) {
            throw ApiException.unavailable("Document verification is temporarily unavailable");
        }
        return found.orElseThrow(() -> ApiException.notFound("No document is registered under this code"));
    }

    public record RevokeRequest(String reason) {
    }

    /** The issuing officer may revoke their own document; security administrators any. */
    public Verification revoke(AuthPayload user, String rawCode, RevokeRequest body) {
        String code = rawCode == null ? "" : rawCode.trim().toUpperCase();
        String reason = body == null ? null : clip(body.reason(), 500);
        if (reason == null || reason.length() < 5) {
            throw ApiException.badRequest("A reason of at least 5 characters is required");
        }
        UUID issuer = jdbc.query("SELECT issued_by FROM public.document_verifications WHERE code = ?",
                (rs, i) -> rs.getObject(1, UUID.class), code).stream().findFirst()
                .orElseThrow(() -> ApiException.notFound("No document is registered under this code"));
        if (!user.userId().equals(issuer) && !user.can("admin:security")) {
            throw ApiException.forbidden("Only the issuing officer or a security administrator can revoke this document");
        }
        int n = jdbc.update("""
                UPDATE public.document_verifications
                   SET revoked_at = now(), revoked_by = ?, revoked_reason = ?
                 WHERE code = ? AND revoked_at IS NULL
                """, user.userId(), reason, code);
        if (n == 0) throw ApiException.conflict("This document is already revoked");

        audit.event("DOCUMENT_REVOKED", "UPDATE")
                .actor(user)
                .targetRef("document_verification", code)
                .justification(reason)
                .currentContext()
                .save();
        return verify(code);
    }

    private String newCode(String prefix) {
        StringBuilder sb = new StringBuilder(prefix);
        for (int i = 0; i < 16; i++) {
            if (i % 4 == 0) sb.append('-');
            sb.append(ALPHABET[random.nextInt(ALPHABET.length)]);
        }
        return sb.toString();
    }

    private static String clip(String s, int max) {
        if (s == null) return null;
        String t = s.trim();
        if (t.isEmpty()) return null;
        return t.length() > max ? t.substring(0, max) : t;
    }
}
