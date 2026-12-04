package rw.gov.ims.config;

import jakarta.validation.constraints.NotBlank;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;

/**
 * Application-level configuration, bound from {@code ims.*}.
 *
 * <p>Everything security-sensitive is required rather than defaulted: a backend that
 * silently starts with a throwaway signing key would mint tokens the rest of the
 * estate cannot verify, and would accept none of the ones already in circulation.
 */
@Validated
@ConfigurationProperties(prefix = "ims")
public class ImsProperties {

    private final Jwt jwt = new Jwt();
    private final Security security = new Security();
    private final Cors cors = new Cors();
    private final Geo geo = new Geo();
    private final Storage storage = new Storage();
    private final Identity identity = new Identity();
    private final Mail mail = new Mail();

    public Jwt getJwt() {
        return jwt;
    }

    public Mail getMail() {
        return mail;
    }

    /**
     * Outbound mail.
     *
     * <p>Deliberately not validated, for the same reason {@link Storage} is not: an
     * instance with no SMTP credentials must still boot and serve every other function.
     * {@link #isConfigured()} is what the sender consults, and an unconfigured instance
     * reports "not delivered" to the administrator rather than failing the operation
     * that triggered the mail — an account that exists but whose welcome letter did not
     * go out is a message to relay by hand, not a failed enrolment.
     */
    public static class Mail {

        /** Envelope sender. Must be the mailbox {@code spring.mail.username} authenticates as — Gmail rewrites anything else. */
        private String from = "";

        /** Display name shown in the recipient's client. */
        private String fromName = "Sentinel";

        /**
         * Where the sign-in page lives, for the button in the welcome letter.
         * A relative link is meaningless in an inbox, so this must be absolute.
         */
        private String appUrl = "http://localhost:3000";

        /** Kill switch. False sends nothing at all, credentials included. */
        private boolean enabled = true;

        /**
         * How long account creation waits to learn whether the welcome letter went out
         * before answering the administrator anyway.
         *
         * <p>Not an SMTP timeout — the send continues in the background past this. It is
         * the point at which "I still do not know" becomes the answer, and it is short
         * because the alternative is an administrator watching a spinner. A healthy
         * server answers in one to two seconds; a Gmail account with a rejected app
         * password takes 13.5, which is what made account creation exceed the client's
         * 15s timeout and report failure for an account that had been created.
         */
        private Duration sendTimeout = Duration.ofSeconds(4);

        public Duration getSendTimeout() {
            return sendTimeout;
        }

        public void setSendTimeout(Duration sendTimeout) {
            this.sendTimeout = sendTimeout;
        }

        public String getFrom() {
            return from;
        }

        public void setFrom(String from) {
            this.from = from;
        }

        public String getFromName() {
            return fromName;
        }

        public void setFromName(String fromName) {
            this.fromName = fromName;
        }

        public String getAppUrl() {
            return appUrl;
        }

        public void setAppUrl(String appUrl) {
            this.appUrl = appUrl;
        }

        public boolean isEnabled() {
            return enabled;
        }

        public void setEnabled(boolean enabled) {
            this.enabled = enabled;
        }

        public boolean isConfigured() {
            return enabled && from != null && !from.isBlank();
        }
    }

    public Storage getStorage() {
        return storage;
    }

    /**
     * Object storage for field media.
     *
     * <p>Not required, and deliberately not validated: this is the only part of the
     * service that talks to Supabase over HTTP, and an instance that never handles a
     * mobile upload has no reason to hold the key. The upload endpoint reports 503 when
     * it is unconfigured rather than failing at the point of upload.
     */
    public static class Storage {
        private String supabaseUrl = "";
        private String serviceKey = "";
        private String bucket = "field-media";
        private long maxFileBytes = 52_428_800L;

        public String getSupabaseUrl() {
            return supabaseUrl;
        }

        public void setSupabaseUrl(String supabaseUrl) {
            this.supabaseUrl = supabaseUrl;
        }

        public String getServiceKey() {
            return serviceKey;
        }

        public void setServiceKey(String serviceKey) {
            this.serviceKey = serviceKey;
        }

        public String getBucket() {
            return bucket;
        }

        public void setBucket(String bucket) {
            this.bucket = bucket;
        }

        public long getMaxFileBytes() {
            return maxFileBytes;
        }

        public void setMaxFileBytes(long maxFileBytes) {
            this.maxFileBytes = maxFileBytes;
        }

        public boolean isConfigured() {
            return supabaseUrl != null && !supabaseUrl.isBlank()
                    && serviceKey != null && !serviceKey.isBlank();
        }
    }

    public Security getSecurity() {
        return security;
    }

    public Cors getCors() {
        return cors;
    }

    public Geo getGeo() {
        return geo;
    }

    public Identity getIdentity() {
        return identity;
    }

    /**
     * Face matching (P11).
     *
     * <h2>The false-match rate this is designed to</h2>
     * <p>The threshold is set for a <b>1 in 10,000 false match rate (FMR 1e-4)</b> on
     * an ArcFace/InsightFace 512-d embedding. On the published benchmarks for that
     * family, a cosine similarity of ~0.55 sits near FMR 1e-3 and ~0.65 near 1e-5;
     * {@value #DEFAULT_FACE_MATCH_THRESHOLD} is chosen between them, nearer the strict
     * end.
     *
     * <p>That operating point is deliberately conservative, and the reason is what
     * the two errors cost here. A false <em>non</em>-match wastes an officer's time:
     * they fall back to the National ID, which is the universal method and is exact.
     * A false match puts another citizen's criminal record in front of an officer
     * standing next to the person it does not belong to. Those are not symmetric, so
     * the threshold is not set where accuracy is maximised.
     *
     * <p>It also does not decide anything on its own. Above the threshold the system
     * proposes candidates; a human confirms, and the confirmation is the record. The
     * threshold governs what is worth showing a person, not who somebody is.
     *
     * <p>Configurable because the right value depends on the extractor actually
     * deployed and on the corpus size — false matches accumulate with the number of
     * faces compared, so a national corpus needs a higher bar than a district one.
     * Set {@code ims.identity.face-match-threshold} rather than editing a constant.
     */
    public static class Identity {

        /** See the class comment. Changing this changes who gets proposed to an officer. */
        private double faceMatchThreshold = DEFAULT_FACE_MATCH_THRESHOLD;

        /**
         * Candidates returned at most.
         *
         * <p>Small on purpose. A long list invites an officer to scroll for the face
         * they expected, which converts a match into a confirmation of their own
         * assumption. Five is enough to cover a genuine near-tie.
         */
        private int faceMatchMaxCandidates = 5;

        /**
         * The extractor whose embeddings the corpus holds. Vectors from different
         * models are not comparable, so the matcher filters on this rather than
         * scoring whatever it finds.
         */
        private String faceModel = "buffalo_l";

        private int faceEmbeddingDimension = 512;

        /**
         * Whether the NIDA adapter talks to anything real. False keeps the mock behind
         * the boundary, which is where P11 leaves it.
         */
        private boolean nidaEnabled = false;

        public double getFaceMatchThreshold() {
            return faceMatchThreshold;
        }

        public void setFaceMatchThreshold(double faceMatchThreshold) {
            this.faceMatchThreshold = faceMatchThreshold;
        }

        public int getFaceMatchMaxCandidates() {
            return faceMatchMaxCandidates;
        }

        public void setFaceMatchMaxCandidates(int faceMatchMaxCandidates) {
            this.faceMatchMaxCandidates = faceMatchMaxCandidates;
        }

        public String getFaceModel() {
            return faceModel;
        }

        public void setFaceModel(String faceModel) {
            this.faceModel = faceModel;
        }

        public int getFaceEmbeddingDimension() {
            return faceEmbeddingDimension;
        }

        public void setFaceEmbeddingDimension(int faceEmbeddingDimension) {
            this.faceEmbeddingDimension = faceEmbeddingDimension;
        }

        public boolean isNidaEnabled() {
            return nidaEnabled;
        }

        public void setNidaEnabled(boolean nidaEnabled) {
            this.nidaEnabled = nidaEnabled;
        }
    }

    /** Named rather than inline so the value can be cited in documentation and tests. */
    public static final double DEFAULT_FACE_MATCH_THRESHOLD = 0.62;

    public static class Jwt {
        /**
         * HMAC-SHA256 signing secret. Must be byte-identical to the value the web
         * application used ({@code web/.env.local} → {@code JWT_SECRET}) or every
         * token issued before the migration stops verifying and all sessions drop.
         */
        @NotBlank
        private String secret;

        private Duration accessTtl = Duration.ofHours(8);
        private Duration refreshTtl = Duration.ofDays(7);
        private Duration otpStepTtl = Duration.ofMinutes(5);

        public String getSecret() {
            return secret;
        }

        public void setSecret(String secret) {
            this.secret = secret;
        }

        public Duration getAccessTtl() {
            return accessTtl;
        }

        public void setAccessTtl(Duration accessTtl) {
            this.accessTtl = accessTtl;
        }

        public Duration getRefreshTtl() {
            return refreshTtl;
        }

        public void setRefreshTtl(Duration refreshTtl) {
            this.refreshTtl = refreshTtl;
        }

        public Duration getOtpStepTtl() {
            return otpStepTtl;
        }

        public void setOtpStepTtl(Duration otpStepTtl) {
            this.otpStepTtl = otpStepTtl;
        }
    }

    public static class Security {
        /** Cost factor for BCrypt. The existing hashes were generated at 12. */
        private int bcryptRounds = 12;

        /** TTL for the session-revocation cache consulted on every request. */
        private Duration sessionCacheTtl = Duration.ofSeconds(15);

        /** TTL for the System Controls cache. Every write path invalidates it explicitly. */
        private Duration controlsCacheTtl = Duration.ofSeconds(60);

        /** Whether to run the IP geolocation lookup during login (IDS enrichment). */
        private boolean geoLookupEnabled = true;

        /**
         * Hops allowed to set {@code X-Forwarded-For} on behalf of a client, as literal
         * addresses or CIDR ranges. Anything arriving from elsewhere is attributed to
         * its socket address instead, so the audit trail cannot be told a false origin.
         *
         * <p>Loopback covers the standard layout (Next.js rewriting to this service on
         * the same host). Add the reverse proxy's address when it sits on another.
         */
        private List<String> trustedProxies = new ArrayList<>(List.of("127.0.0.0/8", "::1/128"));

        public int getBcryptRounds() {
            return bcryptRounds;
        }

        public void setBcryptRounds(int bcryptRounds) {
            this.bcryptRounds = bcryptRounds;
        }

        public Duration getSessionCacheTtl() {
            return sessionCacheTtl;
        }

        public void setSessionCacheTtl(Duration sessionCacheTtl) {
            this.sessionCacheTtl = sessionCacheTtl;
        }

        public Duration getControlsCacheTtl() {
            return controlsCacheTtl;
        }

        public void setControlsCacheTtl(Duration controlsCacheTtl) {
            this.controlsCacheTtl = controlsCacheTtl;
        }

        public boolean isGeoLookupEnabled() {
            return geoLookupEnabled;
        }

        public void setGeoLookupEnabled(boolean geoLookupEnabled) {
            this.geoLookupEnabled = geoLookupEnabled;
        }

        public List<String> getTrustedProxies() {
            return trustedProxies;
        }

        public void setTrustedProxies(List<String> trustedProxies) {
            this.trustedProxies = trustedProxies;
        }
    }

    public static class Cors {
        /**
         * Origins allowed to call the API directly. The web app reaches the backend
         * through a same-origin Next.js rewrite and needs no entry here; the mobile
         * clients call it cross-origin and do.
         */
        private List<String> allowedOrigins = List.of();

        public List<String> getAllowedOrigins() {
            return allowedOrigins;
        }

        public void setAllowedOrigins(List<String> allowedOrigins) {
            this.allowedOrigins = allowedOrigins;
        }
    }

    public static class Geo {
        private String nominatimUrl = "https://nominatim.openstreetmap.org";
        private String osrmUrl = "https://router.project-osrm.org";
        private String userAgent = "IMS-Rwanda/3.0 (government intelligence platform)";
        private Duration searchCacheTtl = Duration.ofMinutes(10);
        private Duration routeCacheTtl = Duration.ofMinutes(5);

        public String getNominatimUrl() {
            return nominatimUrl;
        }

        public void setNominatimUrl(String nominatimUrl) {
            this.nominatimUrl = nominatimUrl;
        }

        public String getOsrmUrl() {
            return osrmUrl;
        }

        public void setOsrmUrl(String osrmUrl) {
            this.osrmUrl = osrmUrl;
        }

        public String getUserAgent() {
            return userAgent;
        }

        public void setUserAgent(String userAgent) {
            this.userAgent = userAgent;
        }

        public Duration getSearchCacheTtl() {
            return searchCacheTtl;
        }

        public void setSearchCacheTtl(Duration searchCacheTtl) {
            this.searchCacheTtl = searchCacheTtl;
        }

        public Duration getRouteCacheTtl() {
            return routeCacheTtl;
        }

        public void setRouteCacheTtl(Duration routeCacheTtl) {
            this.routeCacheTtl = routeCacheTtl;
        }
    }
}
