package rw.gov.ims.service.mail;

import jakarta.annotation.PreDestroy;
import jakarta.mail.internet.InternetAddress;
import jakarta.mail.internet.MimeMessage;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Service;
import rw.gov.ims.config.ImsProperties;

import java.io.UnsupportedEncodingException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * Outbound mail.
 *
 * <p>Two things about this service are deliberate.
 *
 * <p><strong>It never throws.</strong> Every caller is announcing something that has
 * already happened — an account that now exists, a password that has already changed.
 * A refused SMTP handshake must not turn a completed operation into a 500, or an
 * administrator would be told the enrolment failed while the account sits in the
 * database. {@link #send} returns whether delivery was accepted and the caller reports
 * that to the operator, who then hands the credentials over by another route.
 *
 * <p><strong>Every message is sent as both parts.</strong> A multipart/alternative with
 * a plain-text body beside the HTML one: text-only clients, and the mobile previews
 * that render the text part, would otherwise show a wall of markup — and the one thing
 * these letters must convey unambiguously is a password.
 *
 * <p>The {@link JavaMailSender} arrives through an {@link ObjectProvider} rather than as
 * a hard dependency so an instance with no mail configuration still starts. Spring Boot
 * does auto-configure a sender even with a blank username, which is exactly the case
 * that fails at connect time rather than at startup — hence the {@code isConfigured}
 * check as well.
 */
@Service
public class MailService {

    private static final Logger log = LoggerFactory.getLogger(MailService.class);

    private final ObjectProvider<JavaMailSender> senders;
    private final ImsProperties.Mail config;

    /**
     * Where sends actually happen.
     *
     * <p>An SMTP conversation is not a fast operation and its worst case is far worse
     * than its typical one. Measured against Gmail with a rejected app password:
     * <strong>13.5 seconds</strong> to fail, every time — Google deliberately answers a
     * bad credential slowly. With the send inline, opening an account took 15.2s against
     * a 15s client timeout, so the administrator was told "timeout of 15000ms exceeded"
     * for an account that had in fact been created. The per-operation SMTP timeouts do
     * not bound that, because the handshake is several operations.
     *
     * <p>Virtual threads: these tasks are almost entirely blocked on a socket, which is
     * exactly what they are for, and the pool needs no sizing decision.
     */
    private final ExecutorService pool = Executors.newVirtualThreadPerTaskExecutor();

    public MailService(ObjectProvider<JavaMailSender> senders, ImsProperties properties) {
        this.senders = senders;
        this.config = properties.getMail();
    }

    @PreDestroy
    void shutdown() {
        pool.shutdown();
    }

    /** A rendered message: one subject, two representations of the same content. */
    public record Message(String subject, String html, String text) {
    }

    /** Whether this instance is able to deliver anything at all. */
    public boolean isEnabled() {
        return config.isConfigured() && senders.getIfAvailable() != null;
    }

    /** Where the sign-in link in outgoing mail points. */
    public String appUrl() {
        return config.getAppUrl();
    }

    /** How long {@link #sendWithin} should be given, per configuration. */
    public Duration sendTimeout() {
        return config.getSendTimeout();
    }

    /**
     * Hand a message to the mail thread and return immediately.
     *
     * <p>For every letter whose outcome the caller does not report back — a reset
     * notice, a password-changed notice. The response must not wait on an SMTP
     * handshake to tell the operator something that has already happened.
     */
    public void sendAsync(String to, Message message) {
        if (to == null || to.isBlank() || !config.isConfigured()) {
            // Logged by send() itself when it is worth logging; nothing to schedule.
            send(to, message);
            return;
        }
        pool.execute(() -> send(to, message));
    }

    /**
     * Send, and wait a bounded time to find out whether it worked.
     *
     * <p>This is for the one caller that genuinely reports delivery to a human —
     * opening an account, where the administrator has to know whether to pass the
     * password on by hand. A healthy SMTP server answers in a second or two, so the
     * usual case gets a true answer; a sick one is abandoned at the deadline and the
     * work carries on in the background, where it still logs its own outcome and may
     * still deliver.
     *
     * <p><strong>A timeout is reported as false</strong>, i.e. as "assume they did not
     * get it". That direction is deliberate: telling an administrator to hand over a
     * password that was in fact e-mailed costs a redundant sentence, while telling them
     * it was sent when it was not leaves a new operator locked out with nobody aware.
     * The task is not cancelled — a slow server should still deliver.
     */
    public boolean sendWithin(String to, Message message, Duration deadline) {
        if (to == null || to.isBlank() || !config.isConfigured()) {
            return send(to, message);
        }
        Future<Boolean> pending = pool.submit(() -> send(to, message));
        try {
            return Boolean.TRUE.equals(pending.get(deadline.toMillis(), TimeUnit.MILLISECONDS));
        } catch (TimeoutException e) {
            log.warn("[mail] \"{}\" to {} not confirmed within {} — still being attempted",
                    message.subject(), to, deadline);
            return false;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        } catch (ExecutionException e) {
            // send() catches its own failures, so reaching here means something
            // unexpected escaped it.
            log.warn("[mail] \"{}\" to {} failed unexpectedly: {}",
                    message.subject(), to, e.getCause() == null ? e : e.getCause().toString());
            return false;
        }
    }

    /**
     * Deliver one message, on the calling thread.
     *
     * @return true only if the SMTP server accepted it. False covers both "this
     *         instance cannot send mail" and "the attempt failed", because to the
     *         caller — and to the administrator reading the result — those have the
     *         same consequence: the recipient does not have the message.
     */
    public boolean send(String to, Message message) {
        if (to == null || to.isBlank()) {
            return false;
        }
        if (!config.isConfigured()) {
            log.info("[mail] not configured — \"{}\" to {} was not sent", message.subject(), to);
            return false;
        }
        JavaMailSender sender = senders.getIfAvailable();
        if (sender == null) {
            log.info("[mail] no mail sender available — \"{}\" to {} was not sent",
                    message.subject(), to);
            return false;
        }

        try {
            MimeMessage mime = sender.createMimeMessage();
            // true = multipart, so the text alternative can be attached alongside.
            MimeMessageHelper helper =
                    new MimeMessageHelper(mime, true, StandardCharsets.UTF_8.name());
            helper.setFrom(from());
            helper.setTo(to);
            helper.setSubject(message.subject());
            // Text first, HTML second — that argument order is what makes the HTML the
            // preferred alternative. Reversed, well-behaved clients show the plain text.
            helper.setText(message.text(), message.html());
            sender.send(mime);
            log.info("[mail] sent \"{}\" to {}", message.subject(), to);
            return true;
        } catch (Exception e) {
            // Swallowed on purpose — see the class comment.
            log.warn("[mail] could not send \"{}\" to {}: {}",
                    message.subject(), to, e.getMessage());
            return false;
        }
    }

    private InternetAddress from() throws UnsupportedEncodingException {
        return new InternetAddress(config.getFrom(), config.getFromName(),
                StandardCharsets.UTF_8.name());
    }
}
