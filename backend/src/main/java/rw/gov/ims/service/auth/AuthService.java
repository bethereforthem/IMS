package rw.gov.ims.service.auth;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.LoginAttempt;
import rw.gov.ims.domain.OtpVerification;
import rw.gov.ims.domain.User;
import rw.gov.ims.domain.UserSession;
import rw.gov.ims.dto.auth.ChangePasswordRequest;
import rw.gov.ims.dto.auth.LoginRequest;
import rw.gov.ims.dto.auth.TokenResponse;
import rw.gov.ims.dto.auth.VerifyOtpRequest;
import rw.gov.ims.repository.LoginAttemptRepository;
import rw.gov.ims.repository.OtpVerificationRepository;
import rw.gov.ims.repository.UserRepository;
import rw.gov.ims.repository.UserSessionRepository;
import rw.gov.ims.security.AccessEnforcementService;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.JwtService;
import rw.gov.ims.security.Rbac;
import rw.gov.ims.service.AdminService;
import rw.gov.ims.service.AfterCommit;
import rw.gov.ims.service.AuditService;
import rw.gov.ims.service.auth.GeoIpService.GeoInfo;
import rw.gov.ims.service.auth.UserAgentParser.UserAgentInfo;
import rw.gov.ims.service.mail.EmailTemplates;
import rw.gov.ims.service.mail.MailService;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.OffsetDateTime;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Sign-in, token rotation and sign-out.
 *
 * <p>Two properties shape the order of operations here:
 *
 * <ul>
 *   <li>An administrative lockdown is checked <em>after</em> the password so the
 *       lockdown message is never an oracle for whether a badge/password pair is
 *       valid, and <em>before</em> any session is issued so a locked institution
 *       cannot obtain a token at all.</li>
 *   <li>A wrong badge and a wrong password return the same message and status. The
 *       response must not reveal which of the two was wrong.</li>
 * </ul>
 */
@Service
public class AuthService {

    private static final Logger log = LoggerFactory.getLogger(AuthService.class);

    private static final String INVALID_CREDENTIALS = "Invalid credentials";

    /**
     * Shown when a correct but already-spent issued password is presented.
     *
     * <p>Deliberately specific rather than the generic {@link #INVALID_CREDENTIALS}. The
     * usual reason to blur a login failure is to avoid confirming that an account exists,
     * but reaching this point already required the right password for a real badge — the
     * caller has learned nothing here they did not already know. What they need is the
     * one thing that gets them moving: the credential was one-time, it is gone, and an
     * administrator has to issue another.
     */
    private static final String ISSUED_PASSWORD_SPENT =
            "That password has already been used. A password issued by an administrator "
                    + "works for one sign-in only, and had to be replaced with your own "
                    + "during it. Ask your administrator to reset your credentials.";

    /** Same floor the administration portal enforces when it issues one. */
    private static final int MIN_PASSWORD_LENGTH = 8;

    private final UserRepository userRepository;
    private final UserSessionRepository sessionRepository;
    private final LoginAttemptRepository loginAttemptRepository;
    private final OtpVerificationRepository otpRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;
    private final GeoIpService geoIpService;
    private final IntrusionDetectionService ids;
    private final AccessEnforcementService accessEnforcement;
    private final AuditService audit;
    /** Sends the "your password was changed" notice. Never throws — see MailService. */
    private final MailService mail;

    public AuthService(UserRepository userRepository,
                       UserSessionRepository sessionRepository,
                       LoginAttemptRepository loginAttemptRepository,
                       OtpVerificationRepository otpRepository,
                       PasswordEncoder passwordEncoder,
                       JwtService jwtService,
                       GeoIpService geoIpService,
                       IntrusionDetectionService ids,
                       AccessEnforcementService accessEnforcement,
                       AuditService audit,
                       MailService mail) {
        this.userRepository = userRepository;
        this.sessionRepository = sessionRepository;
        this.loginAttemptRepository = loginAttemptRepository;
        this.otpRepository = otpRepository;
        this.passwordEncoder = passwordEncoder;
        this.jwtService = jwtService;
        this.geoIpService = geoIpService;
        this.ids = ids;
        this.accessEnforcement = accessEnforcement;
        this.audit = audit;
        this.mail = mail;
    }

    // ------------------------------------------------------------------
    // Login
    // ------------------------------------------------------------------

    /**
     * Deliberately not {@code @Transactional}.
     *
     * <p>Every rejection path here throws, and a throw inside a transaction rolls the
     * whole thing back — which would discard the {@code login_attempts} row and the
     * {@code AUTH_FAILED} audit entry recording the very rejection that caused it. The
     * individual writes are each transactional on their own, which is the behaviour
     * this flow needs: a failed sign-in must leave evidence behind.
     */
    public TokenResponse login(LoginRequest request, RequestContext ctx, String userAgentRaw) {
        String badge = request.badgeNumber().trim();
        UserAgentInfo ua = UserAgentParser.parse(userAgentRaw);
        GeoInfo geo = geoIpService.lookup(ctx.ipAddress());

        Optional<User> found = userRepository.findByBadgeNumberAndActiveTrue(badge);

        if (found.isEmpty()) {
            recordAttempt(null, badge, false, LoginAttempt.UNKNOWN_BADGE, ctx, userAgentRaw, ua, geo,
                    null, null, null);
            audit.event("AUTH_FAILED", "unknown_badge")
                    .targetRef("badge", badge)
                    .context(ctx)
                    .save();
            throw ApiException.unauthorized(INVALID_CREDENTIALS);
        }

        User user = found.get();
        // The institution carried in the token is derived from the role, not read from
        // the column. The two disagree for one seeded SYSTEM_ADMIN account, and deriving
        // it keeps a token's meaning stable across login and refresh.
        String institution = Rbac.institutionForRole(user.getRole());

        if (user.isLocked()) {
            recordAttempt(user.getId(), badge, false, LoginAttempt.ACCOUNT_LOCKED, ctx, userAgentRaw,
                    ua, geo, user.getFullName(), institution, user.getRole());
            throw ApiException.forbidden("Account is locked. Contact your security officer.");
        }

        if (!passwordEncoder.matches(request.password(), user.getPasswordHash())) {
            userRepository.updateMfaFailures(user.getId(), user.getMfaFailures() + 1);
            recordAttempt(user.getId(), badge, false, LoginAttempt.INVALID_PASSWORD, ctx, userAgentRaw,
                    ua, geo, user.getFullName(), institution, user.getRole());
            audit.event("AUTH_FAILED", "invalid_password")
                    .target("user", user.getId())
                    .context(ctx)
                    .save();

            ids.checkCredentialStuffing(new IntrusionDetectionService.LoginContext(
                    user.getId(), null, badge, user.getFullName(), institution, ctx.ipAddress(), geo));

            throw ApiException.unauthorized(INVALID_CREDENTIALS);
        }

        // A password the holder did not choose is spent by its first use. The digest
        // still matches — that is why this cannot live in the check above — but the
        // credential is one-time and this is the second presentation of it.
        //
        // After the password check, not before: the state being refused belongs to the
        // account, so testing it earlier would answer "does this badge have a fresh
        // issued credential?" to someone holding no password at all.
        //
        // ACCOUNT_INACTIVE for the same reason the lockdown path below uses it — the
        // CHECK constraint on failure_reason accepts five values and none of them mean
        // this, and an unrecognised one fails the insert and loses the record entirely.
        // INVALID_PASSWORD would be the other candidate and is worse: it feeds the
        // credential-stuffing detector, so a locked-out officer retrying the password
        // from their welcome letter would raise an intrusion alert against themselves.
        if (user.isPasswordIssued() && user.getIssuedPasswordUsedAt() != null) {
            recordAttempt(user.getId(), badge, false, LoginAttempt.ACCOUNT_INACTIVE, ctx,
                    userAgentRaw, ua, geo, user.getFullName(), institution, user.getRole());
            audit.event("AUTH_FAILED", "issued_password_already_used")
                    .target("user", user.getId())
                    .context(ctx)
                    .save();
            log.info("[login] REFUSED spent issued credential: {} (issued password first used {})",
                    user.getBadgeNumber(), user.getIssuedPasswordUsedAt());
            throw ApiException.forbidden(ISSUED_PASSWORD_SPENT);
        }

        // Administrative lockdown — after the password, before any session exists.
        AccessEnforcementService.AccessDenial lockout =
                accessEnforcement.checkLoginAllowed(user.getRole(), institution);
        if (lockout != null) {
            // ADMIN_LOCKDOWN is not one of the values failure_reason's CHECK constraint
            // accepts; writing it would fail the whole insert and lose the record of the
            // blocked attempt entirely.
            recordAttempt(user.getId(), badge, false, LoginAttempt.ACCOUNT_INACTIVE, ctx, userAgentRaw,
                    ua, geo, user.getFullName(), institution, user.getRole());
            audit.event("AUTH_FAILED", "blocked_by_lockdown")
                    .target("user", user.getId())
                    .context(ctx)
                    .save();
            log.info("[login] BLOCKED by lockdown: {} ({})", user.getBadgeNumber(), institution);
            throw new ApiException(lockout.message(), lockout.status());
        }

        UUID sessionId = UUID.randomUUID();
        String accessToken = jwtService.signAccessToken(user.getId(), user.getBadgeNumber(),
                user.getFullName(), institution, user.getRole(), user.getClearanceLevel(),
                sessionId, user.isHasAcceptedPolicies(), user.isPasswordIssued());
        String refreshToken = jwtService.signRefreshToken(user.getId(), sessionId);

        persistSession(sessionId, user, institution, refreshToken, ctx, userAgentRaw, ua, geo, true);

        recordAttempt(user.getId(), badge, true, null, ctx, userAgentRaw, ua, geo,
                user.getFullName(), institution, user.getRole());

        userRepository.recordSuccessfulLogin(user.getId(), OffsetDateTime.now());
        consumeIssuedPassword(user);

        audit.event("AUTH_LOGIN", "login_success")
                .target("user", user.getId())
                .context(ctx)
                .save();

        ids.runPostLoginChecks(new IntrusionDetectionService.LoginContext(
                user.getId(), sessionId, user.getBadgeNumber(), user.getFullName(), institution,
                ctx.ipAddress(), geo));

        log.info("[login] SUCCESS: {} ({}) from {}", user.getBadgeNumber(), user.getFullName(),
                geo.countryName() != null ? geo.countryName() : ctx.ipAddress());

        return buildTokenResponse(user, institution, sessionId, accessToken, refreshToken);
    }

    // ------------------------------------------------------------------
    // Refresh — one-use tokens, rotated on every call
    // ------------------------------------------------------------------

    @Transactional
    public TokenResponse refresh(String refreshToken, RequestContext ctx) {
        Claims claims;
        try {
            claims = jwtService.parse(refreshToken);
        } catch (JwtException | IllegalArgumentException e) {
            throw ApiException.unauthorized("Invalid or expired refresh token");
        }
        if (!JwtService.TYPE_REFRESH.equals(claims.get("type", String.class))) {
            throw ApiException.unauthorized("Invalid token type");
        }

        UUID userId = parseUuid(claims.getSubject());
        UUID oldSessionId = parseUuid(claims.get("session_id", String.class));
        if (userId == null || oldSessionId == null) {
            throw ApiException.unauthorized("Invalid or expired refresh token");
        }

        String presentedHash = sha256Hex(refreshToken);
        UserSession session = sessionRepository.findById(oldSessionId)
                .filter(s -> s.getUserId().equals(userId))
                .filter(s -> presentedHash.equals(s.getRefreshTokenHash()))
                .orElseThrow(() -> ApiException.unauthorized("Refresh token not found or already used"));

        if (session.isRevoked()) {
            throw ApiException.unauthorized("Session has been revoked");
        }
        if (session.getExpiresAt() != null && session.getExpiresAt().isBefore(OffsetDateTime.now())) {
            throw ApiException.unauthorized("Refresh token has expired");
        }

        User user = userRepository.findById(userId)
                .orElseThrow(() -> ApiException.unauthorized("User not found"));
        if (!user.isActive() || user.isLocked()) {
            throw ApiException.forbidden("Account is inactive or locked");
        }

        String institution = Rbac.institutionForRole(user.getRole());

        // A refresh mints a brand-new session, so it has to respect an administrative
        // lockdown too — otherwise a locked institution could keep rotating tokens
        // indefinitely from a refresh token it already held.
        AccessEnforcementService.AccessDenial lockout =
                accessEnforcement.checkLoginAllowed(user.getRole(), institution);
        if (lockout != null) {
            throw new ApiException(lockout.message(), lockout.status());
        }

        // Rotate: the presented token is single-use.
        sessionRepository.revokeById(oldSessionId, OffsetDateTime.now());
        accessEnforcement.invalidateSession(oldSessionId);

        UUID newSessionId = UUID.randomUUID();
        String newAccess = jwtService.signAccessToken(user.getId(), user.getBadgeNumber(),
                user.getFullName(), institution, user.getRole(), user.getClearanceLevel(),
                newSessionId, user.isHasAcceptedPolicies(), user.isPasswordIssued());
        String newRefresh = jwtService.signRefreshToken(user.getId(), newSessionId);

        // Carry the originating session's device and location forward. The previous
        // implementation inserted only the four required columns, so every rotation
        // blanked the Live Activity console's view of that operator.
        UserSession rotated = new UserSession();
        rotated.setId(newSessionId);
        rotated.setUserId(user.getId());
        rotated.setRefreshTokenHash(sha256Hex(newRefresh));
        rotated.setExpiresAt(OffsetDateTime.now().plusSeconds(jwtService.refreshTtlSeconds()));
        rotated.setRevoked(false);
        rotated.setIpAddress(ctx.ipAddress() != null ? ctx.ipAddress() : session.getIpAddress());
        rotated.setUserAgent(session.getUserAgent());
        rotated.setDeviceType(session.getDeviceType());
        rotated.setBrowser(session.getBrowser());
        rotated.setOs(session.getOs());
        rotated.setCountryCode(session.getCountryCode());
        rotated.setCountryName(session.getCountryName());
        rotated.setCity(session.getCity());
        rotated.setLatitude(session.getLatitude());
        rotated.setLongitude(session.getLongitude());
        rotated.setVpn(session.isVpn());
        rotated.setProxy(session.isProxy());
        rotated.setIsp(session.getIsp());
        rotated.setFullName(user.getFullName());
        rotated.setBadgeNumber(user.getBadgeNumber());
        rotated.setInstitution(institution);
        rotated.setRole(user.getRole());
        rotated.setLastActiveAt(OffsetDateTime.now());
        rotated.setCreatedAt(OffsetDateTime.now());
        sessionRepository.save(rotated);

        audit.event("AUTH_TOKEN_REFRESH", "token_refresh")
                .target("user", user.getId())
                .context(ctx)
                .save();

        return buildTokenResponse(user, institution, newSessionId, newAccess, newRefresh);
    }

    // ------------------------------------------------------------------
    // OTP step (second factor)
    // ------------------------------------------------------------------

    /** Not transactional, for the same reason as {@link #login}: rejections must leave a trail. */
    public TokenResponse verifyOtp(VerifyOtpRequest request, RequestContext ctx, String userAgentRaw) {
        Claims step;
        try {
            step = jwtService.parse(request.sessionToken());
        } catch (JwtException | IllegalArgumentException e) {
            throw ApiException.unauthorized("Invalid or expired session token");
        }
        if (!JwtService.STEP_OTP_PENDING.equals(step.get("step", String.class))) {
            throw ApiException.unauthorized("Invalid session token");
        }

        UUID userId = parseUuid(step.get("user_id", String.class));
        if (userId == null) {
            throw ApiException.unauthorized("Invalid session token");
        }

        String otpHash = sha256Hex(request.otp().trim());
        Optional<OtpVerification> record = otpRepository
                .findFirstByUserIdAndOtpHashAndUsedFalseAndExpiresAtGreaterThanOrderByCreatedAtDesc(
                        userId, otpHash, OffsetDateTime.now());

        if (record.isEmpty()) {
            audit.event("AUTH_FAILED", "invalid_otp")
                    .target("user", userId)
                    .context(ctx)
                    .save();
            throw ApiException.unauthorized("Invalid or expired OTP");
        }

        OtpVerification otp = record.get();
        otp.setUsed(true);
        otpRepository.save(otp);

        User user = userRepository.findById(userId)
                .orElseThrow(() -> ApiException.unauthorized("User not found"));
        if (!user.isActive() || user.isLocked()) {
            throw ApiException.forbidden("Account is inactive or locked");
        }

        String institution = Rbac.institutionForRole(user.getRole());
        UUID sessionId = UUID.randomUUID();
        String accessToken = jwtService.signAccessToken(user.getId(), user.getBadgeNumber(),
                user.getFullName(), institution, user.getRole(), user.getClearanceLevel(),
                sessionId, user.isHasAcceptedPolicies(), user.isPasswordIssued());
        String refreshToken = jwtService.signRefreshToken(user.getId(), sessionId);

        UserAgentInfo ua = UserAgentParser.parse(userAgentRaw);
        persistSession(sessionId, user, institution, refreshToken, ctx, userAgentRaw, ua,
                geoIpService.lookup(ctx.ipAddress()), true);

        userRepository.recordSuccessfulLogin(user.getId(), OffsetDateTime.now());
        // The password step that led here consumed the credential already; this is the
        // idempotent belt-and-braces for a second factor that mints its own session.
        // Note there is no *rejection* of a spent credential here, only consumption:
        // by this point the stamp is expected to be set, and refusing on it would turn
        // a legitimate second factor into a lockout.
        consumeIssuedPassword(user);

        audit.event("AUTH_LOGIN", "login_success")
                .target("user", user.getId())
                .context(ctx)
                .save();

        return buildTokenResponse(user, institution, sessionId, accessToken, refreshToken);
    }

    // ------------------------------------------------------------------
    // Logout
    // ------------------------------------------------------------------

    @Transactional
    public void logout(AuthPayload actor, RequestContext ctx) {
        if (actor.sessionId() != null) {
            try {
                sessionRepository.findById(actor.sessionId())
                        .filter(s -> s.getUserId().equals(actor.userId()))
                        .ifPresent(s -> {
                            s.setRevoked(true);
                            s.setRevokedAt(OffsetDateTime.now());
                            sessionRepository.save(s);
                        });
            } catch (RuntimeException e) {
                // Log but do not fail — the client must still clear its tokens.
                log.error("[logout] session revocation error: {}", e.getMessage());
            }
            accessEnforcement.invalidateSession(actor.sessionId());
        }

        audit.event("AUTH_LOGOUT", "logout")
                .actor(actor)
                .target("session", actor.sessionId())
                .context(ctx)
                .save();
    }

    // ------------------------------------------------------------------
    // Change your own password
    // ------------------------------------------------------------------

    /**
     * An operator replaces their own password.
     *
     * <p>This is the other half of issuing accounts with a standard temporary password:
     * a password everybody knows is only acceptable if the person it was issued to can
     * get rid of it themselves, without asking an administrator — who would then know
     * the replacement too.
     *
     * <p>Four rules, and each one exists because of what it prevents:
     *
     * <ol>
     *   <li><strong>The current password is required.</strong> A live token is not
     *       enough. An unattended workstation would otherwise be a complete account
     *       takeover: change the password, and the real holder is locked out of their
     *       own account.</li>
     *   <li><strong>The new password may not be the standard temporary one.</strong>
     *       Otherwise "change your password" can be satisfied by typing back the value
     *       from the welcome letter, and the account remains open to anyone who has read
     *       one.</li>
     *   <li><strong>It may not equal the current one.</strong> A no-op change that
     *       reports success is worse than a rejection — the operator believes they have
     *       done the thing they were asked to do.</li>
     *   <li><strong>Every other session is revoked, and this one is kept.</strong> The
     *       usual reason to change a password is that someone else may have it, so their
     *       sessions must end; ending the caller's own would sign them out at the moment
     *       they did the right thing, which teaches people not to.</li>
     * </ol>
     *
     * <p>A wrong current password is audited as an {@code AUTH_FAILED} event. Someone
     * probing an unattended session looks exactly like this, and it is the only trace
     * they would leave.
     *
     * <p>This is also the only way out of the single-use rule on issued credentials.
     * An account opened or reset by an administrator holds a password good for exactly
     * one sign-in; succeeding here is what converts it into an ordinary reusable one.
     * An operator who does not get this far before their session ends needs another
     * reset — which is why the client forces this screen ahead of everything else.
     */
    @Transactional
    public Map<String, Object> changePassword(AuthPayload actor, ChangePasswordRequest request,
                                              RequestContext ctx) {
        String current = request.currentPassword();
        String next = request.newPassword();

        User user = userRepository.findById(actor.userId())
                .orElseThrow(() -> ApiException.unauthorized(INVALID_CREDENTIALS));

        if (!passwordEncoder.matches(current, user.getPasswordHash())) {
            audit.event("AUTH_FAILED", "change_password_wrong_current")
                    .actor(actor).target("user", user.getId()).context(ctx).save();
            throw ApiException.unauthorized("Your current password is not correct");
        }

        if (next.length() < MIN_PASSWORD_LENGTH) {
            throw ApiException.badRequest(
                    "Your new password must be at least " + MIN_PASSWORD_LENGTH + " characters");
        }
        if (AdminService.DEFAULT_INITIAL_PASSWORD.equals(next)) {
            throw ApiException.badRequest(
                    "That is the temporary password every new account is issued with. "
                            + "Choose one that is yours.");
        }
        if (passwordEncoder.matches(next, user.getPasswordHash())) {
            throw ApiException.badRequest(
                    "Your new password is the same as your current one");
        }

        OffsetDateTime now = OffsetDateTime.now();
        user.setPasswordHash(passwordEncoder.encode(next));
        user.setPasswordChangedAt(now);
        // The account now stands on a password only its holder knows, so the single-use
        // rule no longer applies: this one is reusable like any other. Clearing the stamp
        // alongside the flag keeps the pair in the one meaningful combination — a spent
        // marker left behind a false flag would be read as a lockout by anything that
        // looks at only one of the two.
        user.setPasswordIssued(false);
        user.setIssuedPasswordUsedAt(null);
        userRepository.save(user);

        // Everything except the session doing the changing. Each is evicted from the
        // access cache as well — without that a revoked session keeps passing the
        // enforcement check until its cached entry expires.
        int revoked = 0;
        for (UserSession s : sessionRepository.findByUserIdAndRevokedFalse(user.getId())) {
            if (s.getId().equals(actor.sessionId())) {
                continue;
            }
            revoked += sessionRepository.revokeById(s.getId(), now);
            accessEnforcement.invalidateSession(s.getId());
        }

        audit.event("ADMIN_ACTION", "self_change_password")
                .actor(actor).target("user", user.getId())
                .after(Map.of("sessions_revoked", revoked))
                .context(ctx).save();

        // After commit: a "your password changed" notice for a change that then rolled
        // back would send the recipient to raise a security incident over nothing. And
        // off the request thread — AfterCommit runs its work synchronously, so a slow
        // mail server would otherwise be added to the time the operator waits after
        // pressing "Change password".
        String to = user.getEmail();
        String name = user.getFullName();
        String badge = user.getBadgeNumber();
        String ip = ctx.ipAddress();
        AfterCommit.run("password-changed notice", () -> mail.sendAsync(to,
                EmailTemplates.passwordChanged(name, badge, now, ip)));

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("changed", true);
        out.put("sessions_revoked", revoked);
        out.put("changed_at", now);
        return out;
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    private void persistSession(UUID sessionId, User user, String institution, String refreshToken,
                                RequestContext ctx, String userAgentRaw, UserAgentInfo ua,
                                GeoInfo geo, boolean active) {
        UserSession session = new UserSession();
        session.setId(sessionId);
        session.setUserId(user.getId());
        session.setRefreshTokenHash(sha256Hex(refreshToken));
        session.setExpiresAt(OffsetDateTime.now().plusSeconds(jwtService.refreshTtlSeconds()));
        session.setRevoked(false);
        session.setIpAddress(ctx.ipAddress());
        session.setUserAgent(userAgentRaw);
        session.setDeviceType(ua.deviceType());
        session.setBrowser(ua.browser());
        session.setOs(ua.os());
        session.setCountryCode(geo.countryCode());
        session.setCountryName(geo.countryName());
        session.setCity(geo.city());
        session.setLatitude(geo.latitude());
        session.setLongitude(geo.longitude());
        session.setVpn(geo.vpn());
        session.setProxy(geo.proxy());
        session.setIsp(geo.isp());
        session.setFullName(user.getFullName());
        session.setBadgeNumber(user.getBadgeNumber());
        session.setInstitution(institution);
        session.setRole(user.getRole());
        session.setLastActiveAt(active ? OffsetDateTime.now() : null);
        session.setCreatedAt(OffsetDateTime.now());
        sessionRepository.save(session);
    }

    private void recordAttempt(UUID userId, String badge, boolean success, String failureReason,
                               RequestContext ctx, String userAgentRaw, UserAgentInfo ua, GeoInfo geo,
                               String fullName, String institution, String role) {
        try {
            LoginAttempt attempt = new LoginAttempt();
            attempt.setUserId(userId);
            attempt.setBadgeNumber(badge);
            attempt.setSuccess(success);
            attempt.setFailureReason(failureReason);
            attempt.setIpAddress(ctx.ipAddress());
            attempt.setUserAgent(userAgentRaw);
            attempt.setDeviceType(ua.deviceType());
            attempt.setBrowser(ua.browser());
            attempt.setOs(ua.os());
            attempt.setCountryCode(geo.countryCode());
            attempt.setCountryName(geo.countryName());
            attempt.setCity(geo.city());
            attempt.setLatitude(geo.latitude());
            attempt.setLongitude(geo.longitude());
            attempt.setVpn(geo.vpn());
            attempt.setProxy(geo.proxy());
            attempt.setIsp(geo.isp());
            attempt.setFullName(fullName);
            attempt.setInstitution(institution);
            attempt.setRole(role);
            attempt.setAttemptedAt(OffsetDateTime.now());
            loginAttemptRepository.save(attempt);
        } catch (RuntimeException e) {
            log.error("[login] attempt log: {}", e.getMessage());
        }
    }

    /**
     * Mark an administrator-issued password as spent, if it is one and it has not been.
     *
     * <p>Called from every path that completes a sign-in. The guard here is a fast path
     * only — the authority is the {@code where} clause on the update itself, so two
     * concurrent sign-ins cannot both believe they were the first.
     */
    private void consumeIssuedPassword(User user) {
        if (!user.isPasswordIssued() || user.getIssuedPasswordUsedAt() != null) {
            return;
        }
        try {
            userRepository.markIssuedPasswordUsed(user.getId(), OffsetDateTime.now());
        } catch (RuntimeException e) {
            // Never fail a sign-in that has already succeeded. The cost of not recording
            // this is that the credential stays usable one more time; the cost of throwing
            // is an operator holding valid credentials who cannot get in at all.
            log.error("[login] could not consume issued credential for {}: {}",
                    user.getBadgeNumber(), e.getMessage());
        }
    }

    private TokenResponse buildTokenResponse(User user, String institution, UUID sessionId,
                                             String accessToken, String refreshToken) {
        long ttl = jwtService.accessTtlSeconds();
        return TokenResponse.bearer(accessToken, refreshToken, ttl,
                new TokenResponse.AuthenticatedUser(
                        user.getId(),
                        user.getBadgeNumber(),
                        user.getFullName(),
                        institution,
                        user.getRole(),
                        user.getClearanceLevel(),
                        user.isHasAcceptedPolicies(),
                        // The flag alone, not the spent stamp: what the client needs to
                        // know is "this password is not yours yet", which is true for the
                        // whole of this one session.
                        user.isPasswordIssued(),
                        sessionId,
                        System.currentTimeMillis() / 1000 + ttl));
    }

    /** SHA-256 hex, the digest form used for refresh tokens and OTP codes alike. */
    public static String sha256Hex(String value) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    private static UUID parseUuid(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return UUID.fromString(raw);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}
