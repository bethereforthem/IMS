package rw.gov.ims.service.auth;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;
import rw.gov.ims.domain.LoginAttempt;
import rw.gov.ims.domain.SecurityIncident;
import rw.gov.ims.repository.LoginAttemptRepository;
import rw.gov.ims.service.auth.GeoIpService.GeoInfo;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Sign-in intrusion detection.
 *
 * <p>Each finding raises a {@code security_incidents} row and a paired CRITICAL/HIGH
 * alert. The alert insert previously wrote {@code type}, {@code description} and
 * {@code source_institution} — none of which exist on {@code alerts} — while omitting
 * the NOT NULL {@code source_tag} and {@code message}. PostgREST rejects the whole
 * statement on an unknown column, so <em>no intrusion alert was ever created</em>
 * even though the detection logic ran on every login. The column set below is the one
 * the live table actually has.
 *
 * <p>Checks run off the request thread: detection must not add latency to a sign-in,
 * and a failing check must not fail the sign-in that triggered it.
 */
@Service
public class IntrusionDetectionService {

    private static final Logger log = LoggerFactory.getLogger(IntrusionDetectionService.class);

    private static final int CREDENTIAL_STUFFING_THRESHOLD = 10;
    private static final int REPEATED_FAILURE_THRESHOLD = 5;

    private final SecurityIncidentRecorder recorder;
    private final LoginAttemptRepository loginAttemptRepository;

    public IntrusionDetectionService(SecurityIncidentRecorder recorder,
                                     LoginAttemptRepository loginAttemptRepository) {
        this.recorder = recorder;
        this.loginAttemptRepository = loginAttemptRepository;
    }

    /** Identity of the sign-in under inspection. */
    public record LoginContext(UUID userId,
                               UUID sessionId,
                               String badgeNumber,
                               String fullName,
                               String institution,
                               String ipAddress,
                               GeoInfo geo) {
    }

    // ------------------------------------------------------------------
    // Incident creation
    // ------------------------------------------------------------------

    /** Raise an incident and its paired alert. Delegates so the new transaction applies. */
    private void raise(String incidentType,
                       String severity,
                       LoginContext ctx,
                       String description,
                       Map<String, Object> rawData,
                       boolean autoBlocked) {
        recorder.record(incidentType, severity, ctx, description, rawData, autoBlocked);
    }

    // ------------------------------------------------------------------
    // Post-authentication checks
    // ------------------------------------------------------------------

    /** Runs every post-login check. Failures are logged, never propagated. */
    @Async
    public void runPostLoginChecks(LoginContext ctx) {
        try {
            checkAccessOutsideRwanda(ctx);
            checkAnonymisers(ctx);
            checkRepeatedFailures(ctx);
            checkImpossibleTravel(ctx);
            checkUnusualHour(ctx);
        } catch (RuntimeException e) {
            log.error("[IDS] background check failed: {}", e.getMessage(), e);
        }
    }

    private void checkAccessOutsideRwanda(LoginContext ctx) {
        GeoInfo geo = ctx.geo();
        if (geo == null || geo.countryCode() == null || "RW".equals(geo.countryCode())) {
            return;
        }
        String where = (geo.city() == null ? "" : geo.city() + ", ") + geo.countryName();
        raise(SecurityIncident.ACCESS_OUTSIDE_RWANDA, SecurityIncident.SEVERITY_CRITICAL, ctx,
                "Login from outside Rwanda: " + where + " (" + geo.countryCode() + ") — IP: "
                        + ctx.ipAddress(),
                Map.of("country_code", nz(geo.countryCode()),
                        "country_name", nz(geo.countryName()),
                        "city", nz(geo.city()),
                        "ip", nz(ctx.ipAddress())),
                false);
    }

    private void checkAnonymisers(LoginContext ctx) {
        GeoInfo geo = ctx.geo();
        if (geo == null) {
            return;
        }
        if (geo.vpn()) {
            raise(SecurityIncident.VPN_DETECTED, SecurityIncident.SEVERITY_HIGH, ctx,
                    "VPN/hosting provider detected for " + ctx.fullName() + " (" + ctx.badgeNumber()
                            + ") — ISP: " + (geo.isp() == null ? "unknown" : geo.isp())
                            + ", IP: " + ctx.ipAddress(),
                    Map.of("isp", nz(geo.isp()), "ip", nz(ctx.ipAddress())), false);
        }
        if (geo.proxy()) {
            raise(SecurityIncident.PROXY_DETECTED, SecurityIncident.SEVERITY_HIGH, ctx,
                    "Proxy/anonymizer detected for " + ctx.fullName() + " (" + ctx.badgeNumber()
                            + ") — ISP: " + (geo.isp() == null ? "unknown" : geo.isp())
                            + ", IP: " + ctx.ipAddress(),
                    Map.of("isp", nz(geo.isp()), "ip", nz(ctx.ipAddress())), false);
        }
    }

    /** More than five failures for this badge in the quarter hour before it succeeded. */
    private void checkRepeatedFailures(LoginContext ctx) {
        OffsetDateTime cutoff = OffsetDateTime.now().minusMinutes(15);
        long count = loginAttemptRepository
                .countByBadgeNumberAndSuccessFalseAndAttemptedAtGreaterThanEqual(ctx.badgeNumber(), cutoff);
        if (count >= REPEATED_FAILURE_THRESHOLD) {
            raise(SecurityIncident.MULTIPLE_FAILED_LOGINS, SecurityIncident.SEVERITY_HIGH, ctx,
                    count + " failed login attempts for " + ctx.badgeNumber()
                            + " in the last 15 minutes before successful login.",
                    Map.of("fail_count", count, "cutoff", cutoff.toString()), false);
        }
    }

    /** A successful login from a different country within the previous two hours. */
    private void checkImpossibleTravel(LoginContext ctx) {
        GeoInfo geo = ctx.geo();
        if (geo == null || geo.countryCode() == null || ctx.userId() == null) {
            return;
        }
        OffsetDateTime twoHoursAgo = OffsetDateTime.now().minusHours(2);
        Optional<LoginAttempt> previous = loginAttemptRepository
                .findFirstByUserIdAndSuccessTrueAndAttemptedAtGreaterThanEqualOrderByAttemptedAtDesc(
                        ctx.userId(), twoHoursAgo);

        previous.filter(p -> p.getCountryCode() != null
                        && !p.getCountryCode().equals(geo.countryCode()))
                .ifPresent(p -> raise(SecurityIncident.IMPOSSIBLE_TRAVEL,
                        SecurityIncident.SEVERITY_CRITICAL, ctx,
                        "Impossible travel: " + ctx.fullName() + " logged in from " + geo.countryName()
                                + " but had a recent login from "
                                + (p.getCountryName() == null ? p.getCountryCode() : p.getCountryName())
                                + " within 2 hours.",
                        Map.of(
                                "previous", Map.of(
                                        "country_code", nz(p.getCountryCode()),
                                        "country_name", nz(p.getCountryName()),
                                        "at", String.valueOf(p.getAttemptedAt())),
                                "current", Map.of(
                                        "country_code", nz(geo.countryCode()),
                                        "country_name", nz(geo.countryName()))),
                        false));
    }

    /** Off-hours window, 00:00–04:59 UTC. */
    private void checkUnusualHour(LoginContext ctx) {
        int hour = OffsetDateTime.now(ZoneOffset.UTC).getHour();
        if (hour < 5) {
            raise(SecurityIncident.UNUSUAL_HOUR_ACCESS, SecurityIncident.SEVERITY_MEDIUM, ctx,
                    "Unusual hour access: " + ctx.fullName() + " (" + ctx.badgeNumber()
                            + ") logged in at " + String.format("%02d", hour)
                            + ":xx UTC (off-hours window 00:00–04:59).",
                    Map.of("utc_hour", hour), false);
        }
    }

    // ------------------------------------------------------------------
    // Failure-path check
    // ------------------------------------------------------------------

    /**
     * Credential stuffing: a burst of failures from a single IP.
     *
     * <p>Counts failed attempts rather than distinct badges — that is what the original
     * implementation measured, and it is the more sensitive signal of the two.
     */
    @Async
    public void checkCredentialStuffing(LoginContext ctx) {
        if (ctx.ipAddress() == null || ctx.ipAddress().isBlank()) {
            return;
        }
        try {
            OffsetDateTime cutoff = OffsetDateTime.now().minusMinutes(10);
            long count = loginAttemptRepository
                    .countByIpAddressAndSuccessFalseAndAttemptedAtGreaterThanEqual(ctx.ipAddress(), cutoff);
            if (count >= CREDENTIAL_STUFFING_THRESHOLD) {
                raise(SecurityIncident.CREDENTIAL_STUFFING, SecurityIncident.SEVERITY_CRITICAL, ctx,
                        "Credential stuffing detected: " + count
                                + " failed login attempts from IP " + ctx.ipAddress() + " in 10 minutes.",
                        Map.of("ip", ctx.ipAddress(), "fail_count", count, "cutoff", cutoff.toString()),
                        false);
            }
        } catch (RuntimeException e) {
            log.error("[IDS] credential stuffing check failed: {}", e.getMessage());
        }
    }

    private static String nz(String value) {
        return value == null ? "" : value;
    }
}
