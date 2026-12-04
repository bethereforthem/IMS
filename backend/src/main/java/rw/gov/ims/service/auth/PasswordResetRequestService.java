package rw.gov.ims.service.auth;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.PasswordResetRequest;
import rw.gov.ims.domain.User;
import rw.gov.ims.dto.auth.PasswordResetRequestSubmission;
import rw.gov.ims.repository.PasswordResetRequestRepository;
import rw.gov.ims.repository.UserRepository;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.AuditService;
import rw.gov.ims.service.SiemSignal;
import rw.gov.ims.service.mail.EmailTemplates;
import rw.gov.ims.service.mail.MailService;

import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * "I have forgotten my password" — filed as a request to a human, never acted on.
 *
 * <h2>Why there is no reset link in this file</h2>
 * <p>The conventional answer to a forgotten password is a signed link e-mailed to the
 * address on file. That is refused here, and the refusal is the design rather than an
 * omission. Sentinel holds classified material and signs people in by badge number; the
 * mailbox behind an operator's address is not controlled by their institution, so a
 * self-service link would make "attacker reads one inbox" and "attacker holds a national
 * security account" the same event, with no human ever looking at it. Routing through an
 * administrator costs the locked-out officer a phone call and costs an attacker the
 * entire attack.
 *
 * <p>So {@link #submit} writes a row and sends a letter. It does not touch {@code users},
 * it does not mint a token, and it cannot be made to. The credential change happens later,
 * on a different endpoint, performed by an authenticated administrator who has verified
 * the person by telephone.
 *
 * <h2>The response never varies</h2>
 * <p>Every submission returns the same body — same words for a real badge, an unknown
 * badge, a duplicate, and a request dropped for flooding. This form is reachable by
 * anyone with a browser and takes a badge number as input, so any observable difference
 * in its answer is a badge-number oracle: an attacker would simply feed it candidates and
 * read the replies. It is a strictly worse leak than the sign-in screen's, because it
 * needs no password guess to operate, which is why the uniformity is enforced by there
 * being exactly one return statement's worth of content rather than by remembering to
 * keep several in step.
 *
 * <p>The same reasoning bars timing tells. The badge lookup runs on every path, including
 * the ones that discard the result, so a caller cannot distinguish "no such badge" from
 * "badge exists" by the clock.
 *
 * <h2>Flooding</h2>
 * <p>Two ceilings per address per hour, and they do different jobs. Past
 * {@value #MAIL_LIMIT} the row is still written but the letter is suppressed — otherwise
 * this form is a mail bomb aimed at the one mailbox that must stay readable during an
 * incident. Past {@value #HARD_LIMIT} nothing is written at all, because unbounded
 * attacker-controlled inserts are their own denial of service. Both file a SIEM detection,
 * and the requester is told the same thing either way.
 */
@Service
public class PasswordResetRequestService {

    private static final Logger log = LoggerFactory.getLogger(PasswordResetRequestService.class);

    /** Requests per address per hour past which the administrator stops being e-mailed. */
    static final int MAIL_LIMIT = 5;

    /** Requests per address per hour past which nothing is recorded at all. */
    static final int HARD_LIMIT = 20;

    static final int WINDOW_MINUTES = 60;

    /**
     * The single answer this endpoint gives.
     *
     * <p>Deliberately says what happened to the <em>request</em> and nothing about the
     * account. "If that badge exists…" phrasing is avoided too: it invites the reader to
     * conclude that the sentence would differ if it did not.
     */
    private static final String UNIFORM_REPLY =
            "Your request has been sent to the system administrator. Nothing about your "
                    + "account has changed. An administrator will contact you on the phone "
                    + "number you gave to confirm who you are before any password is reset — "
                    + "if you are not contacted within one working day, raise it through your "
                    + "institution's chain of command.";

    private final PasswordResetRequestRepository requests;
    private final UserRepository users;
    private final MailService mail;
    private final AuditService audit;
    private final SiemSignal siem;

    public PasswordResetRequestService(PasswordResetRequestRepository requests,
                                       UserRepository users,
                                       MailService mail,
                                       AuditService audit,
                                       SiemSignal siem) {
        this.requests = requests;
        this.users = users;
        this.mail = mail;
        this.audit = audit;
        this.siem = siem;
    }

    // ------------------------------------------------------------------
    // The public side
    // ------------------------------------------------------------------

    /**
     * File a request. Returns the same thing no matter what it found.
     *
     * <p>Not {@code @Transactional}: the only write on the happy path is one insert, and
     * the audit and SIEM rows are {@code REQUIRES_NEW} and commit independently anyway.
     * Staying outside a transaction means the letter goes out against a row that is
     * already durable, so an administrator who acts on the mail cannot arrive at a queue
     * that does not yet contain it. If a future change does wrap this method, the send
     * must move inside {@code AfterCommit.run(() -> mail.sendAsync(…))} — otherwise an
     * administrator is told about a request that then rolled back.
     */
    public Map<String, Object> submit(PasswordResetRequestSubmission body, RequestContext ctx) {
        String fullName = trim(body.fullName());
        String institution = trim(body.institution());
        String badge = trim(body.badgeNumber());
        String email = trim(body.email());
        String phone = trim(body.phone());

        // Run before any branch below, and on every path including the ones that throw the
        // answer away, so the endpoint takes the same time for a real badge as for an
        // invented one. A lookup moved inside an `if` here would reintroduce by the clock
        // exactly the disclosure the uniform reply exists to prevent.
        Optional<User> matched = users.findByBadgeNumber(badge.toUpperCase(Locale.ROOT));

        String ip = ctx.ipAddress();
        long recent = recentFromAddress(ip);

        if (recent >= HARD_LIMIT) {
            siem.raise("PASSWORD_RESET_REQUEST_FLOOD", "CRITICAL", null, null,
                    recent + " password-reset requests from " + describe(ip) + " in "
                            + WINDOW_MINUTES + " minutes. Past the recording ceiling; this "
                            + "one was discarded without being written.",
                    Map.of("surface", "password-reset-request",
                            "requests_in_window", recent,
                            "hard_limit", HARD_LIMIT,
                            "badge_claimed", badge));
            return reply();
        }

        // One person pressing the button three times must not produce three tickets, and
        // must not be told they did anything wrong. Collapsed silently: the administrator
        // already has an identical request in front of them.
        if (requests.countPendingForBadge(badge) > 0) {
            audit.event("PASSWORD_RESET_REQUESTED", "duplicate_collapsed")
                    .targetRef("badge", badge).context(ctx).saveAsync();
            return reply();
        }

        PasswordResetRequest row = new PasswordResetRequest();
        row.setFullName(fullName);
        row.setInstitution(institution);
        row.setBadgeNumber(badge);
        row.setEmail(email);
        row.setPhone(phone);
        row.setIpAddress(ip);
        row.setUserAgent(ctx.deviceInfo());
        row.setMatchedUserId(matched.map(User::getId).orElse(null));
        row.setRequestedAt(OffsetDateTime.now());

        try {
            requests.save(row);
        } catch (RuntimeException e) {
            // A failure to record must not become a hint. The caller is told the same
            // thing as always; the operator on the other end will follow up by phone when
            // nobody calls, which is the fallback the reply already names.
            log.warn("[reset-request] could not record a request for {}: {}", badge, e.toString());
            return reply();
        }

        audit.event("PASSWORD_RESET_REQUESTED", "filed")
                .targetRef("badge", badge)
                .after(Map.of("request_id", row.getId(),
                        "badge_on_record", matched.isPresent(),
                        "matched_user", matched.map(u -> u.getId().toString()).orElse("none")))
                .context(ctx).saveAsync();

        if (recent >= MAIL_LIMIT) {
            siem.raise("PASSWORD_RESET_REQUEST_FLOOD", "HIGH", null, null,
                    recent + " password-reset requests from " + describe(ip) + " in "
                            + WINDOW_MINUTES + " minutes. Recorded, but the administrator "
                            + "notification was suppressed to keep the mailbox usable.",
                    Map.of("surface", "password-reset-request",
                            "requests_in_window", recent,
                            "mail_limit", MAIL_LIMIT,
                            "badge_claimed", badge));
            return reply();
        }

        notifyAdministrators(row, matched);
        return reply();
    }

    /**
     * Hand the letter to every active system administrator.
     *
     * <p>Addressed by role rather than to a configured address: an estate that changes
     * administrators would otherwise keep mailing the person who left, and the one thing
     * this notification must not do is arrive nowhere. Fire-and-forget — a mail outage
     * must not fail a request that has already been recorded, and the queue in the console
     * is the durable copy either way.
     */
    private void notifyAdministrators(PasswordResetRequest row, Optional<User> matched) {
        List<User> admins = users.findByRole("SYSTEM_ADMIN").stream()
                .filter(User::isActive)
                .filter(u -> u.getEmail() != null && !u.getEmail().isBlank())
                .toList();

        if (admins.isEmpty()) {
            log.warn("[reset-request] {} filed but no active SYSTEM_ADMIN has an e-mail address",
                    row.getBadgeNumber());
            return;
        }

        boolean badgeExists = matched.isPresent();
        boolean emailMatches = matched
                .map(u -> u.getEmail() != null && u.getEmail().equalsIgnoreCase(row.getEmail()))
                .orElse(false);
        String accountName = matched.map(User::getFullName).orElse(null);

        MailService.Message letter = EmailTemplates.passwordResetRequested(
                row.getFullName(), row.getInstitution(), row.getBadgeNumber(),
                row.getEmail(), row.getPhone(),
                badgeExists, emailMatches, accountName,
                row.getRequestedAt(), row.getIpAddress(),
                mail.appUrl() + "/admin/access-requests");

        for (User admin : admins) {
            mail.sendAsync(admin.getEmail(), letter);
        }
    }

    private long recentFromAddress(String ip) {
        if (ip == null || ip.isBlank()) {
            return 0;
        }
        try {
            return requests.countFromAddressSince(
                    ip, OffsetDateTime.now().minusMinutes(WINDOW_MINUTES));
        } catch (RuntimeException e) {
            // Fail open on the counter rather than refusing a genuine request: the
            // ceilings are a courtesy to the administrator's mailbox, not a security
            // control, and the SIEM trail below is the part that actually matters.
            log.warn("[reset-request] flood check unavailable: {}", e.toString());
            return 0;
        }
    }

    private static Map<String, Object> reply() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("received", true);
        out.put("message", UNIFORM_REPLY);
        return out;
    }

    private static String trim(String value) {
        return value == null ? "" : value.trim();
    }

    private static String describe(String ip) {
        return ip == null || ip.isBlank() ? "an unknown address" : ip;
    }

    // ------------------------------------------------------------------
    // The administrator's side
    // ------------------------------------------------------------------

    /**
     * One row as the console shows it.
     *
     * <p>{@code badgeOnRecord} and {@code emailMatchesFile} are the server's findings and
     * are the reason this screen exists rather than the administrator reading the e-mail:
     * they are the two things the requester could not have faked and could not see.
     */
    public record RequestView(UUID id,
                              String fullName,
                              String institution,
                              String badgeNumber,
                              String email,
                              String phone,
                              String ipAddress,
                              OffsetDateTime requestedAt,
                              String status,
                              boolean badgeOnRecord,
                              boolean emailMatchesFile,
                              String accountName,
                              UUID matchedUserId,
                              String reviewedByName,
                              OffsetDateTime reviewedAt,
                              String reviewNote) {
    }

    public record RequestList(List<RequestView> requests, long pending, int total) {
    }

    /**
     * The queue.
     *
     * @param includeReviewed false for the working queue, true for the full history —
     *                        a dismissed request is evidence and stays readable
     */
    @Transactional(readOnly = true)
    public RequestList list(boolean includeReviewed) {
        List<PasswordResetRequest> rows = includeReviewed
                ? requests.findAllByOrderByRequestedAtDesc()
                : requests.findByStatusOrderByRequestedAtAsc(PasswordResetRequest.PENDING);

        List<RequestView> views = rows.stream().map(this::view).toList();
        return new RequestList(views, requests.countByStatus(PasswordResetRequest.PENDING),
                views.size());
    }

    /** Just the count, for the console's notification badge. */
    @Transactional(readOnly = true)
    public long pendingCount() {
        return requests.countByStatus(PasswordResetRequest.PENDING);
    }

    private RequestView view(PasswordResetRequest row) {
        Optional<User> account = row.getMatchedUserId() == null
                ? Optional.empty()
                : users.findById(row.getMatchedUserId());

        // Resolved live rather than read from the row: an account can be renamed or have
        // its address corrected between the request arriving and somebody reading it, and
        // the administrator needs to compare the claim against the file as it stands now.
        boolean emailMatches = account
                .map(u -> u.getEmail() != null && u.getEmail().equalsIgnoreCase(row.getEmail()))
                .orElse(false);

        String reviewer = row.getReviewedBy() == null ? null
                : users.findById(row.getReviewedBy()).map(User::getFullName).orElse(null);

        return new RequestView(row.getId(), row.getFullName(), row.getInstitution(),
                row.getBadgeNumber(), row.getEmail(), row.getPhone(), row.getIpAddress(),
                row.getRequestedAt(), row.getStatus(),
                account.isPresent(), emailMatches,
                account.map(User::getFullName).orElse(null),
                row.getMatchedUserId(), reviewer, row.getReviewedAt(), row.getReviewNote());
    }

    /**
     * Close a request.
     *
     * <p><strong>This changes no password.</strong> {@code HANDLED} records that an
     * administrator dealt with the person; the credential itself is reset through
     * {@code POST /admin/users/{id}/reset}, which is a separate, separately audited act.
     * Keeping them apart is what stops this table from implying a credential change that
     * never happened — and stops "I rang them and it was not them" from having to be
     * filed as a success.
     */
    @Transactional
    public Map<String, Object> review(AuthPayload actor, UUID id, String status, String note,
                                      RequestContext ctx) {
        String next = status == null ? "" : status.trim().toUpperCase(Locale.ROOT);
        if (!PasswordResetRequest.HANDLED.equals(next)
                && !PasswordResetRequest.DISMISSED.equals(next)) {
            throw ApiException.badRequest("Status must be HANDLED or DISMISSED");
        }

        PasswordResetRequest row = requests.findById(id)
                .orElseThrow(() -> ApiException.notFound("No such request"));

        if (!PasswordResetRequest.PENDING.equals(row.getStatus())) {
            throw ApiException.badRequest(
                    "That request was already reviewed by somebody else — reload the queue");
        }

        row.setStatus(next);
        row.setReviewedBy(actor.userId());
        row.setReviewedAt(OffsetDateTime.now());
        row.setReviewNote(note == null || note.isBlank() ? null : note.trim());
        requests.save(row);

        audit.event("ADMIN_ACTION", "password_reset_request_" + next.toLowerCase(Locale.ROOT))
                .actor(actor).target("password_reset_request", row.getId())
                .after(Map.of("badge_claimed", row.getBadgeNumber(), "status", next))
                .context(ctx).save();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", row.getId());
        out.put("status", row.getStatus());
        // Said plainly in the response because the button that triggers it sits a few
        // pixels from the one that does reset a credential.
        out.put("message", PasswordResetRequest.HANDLED.equals(next)
                ? "Marked as handled. No password was changed by this action."
                : "Dismissed. No password was changed by this action.");
        return out;
    }
}
