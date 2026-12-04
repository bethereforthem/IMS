package rw.gov.ims.service.mail;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The letters this system sends to operators.
 *
 * <h2>Why the markup looks like 2004</h2>
 * <p>Tables, inline styles, no flexbox, no external stylesheet, no images. Mail clients
 * are not browsers: Outlook renders through Word's HTML engine, Gmail strips
 * {@code <style>} blocks in its mobile apps, and almost every client blocks remote
 * images until the reader clicks "show images". A layout built the modern way collapses
 * into a single unstyled column in exactly the clients Rwandan government staff use.
 * The one concession is a {@code <style>} block holding a dark-mode media query, which
 * clients that ignore it simply skip.
 *
 * <p>The crest is drawn with text and colour rather than fetched, so the letter looks
 * complete before any images are loaded — a credentials mail whose header is a broken
 * image placeholder reads as a phishing attempt, which is the one impression it must
 * never give.
 *
 * <h2>Every value is escaped</h2>
 * <p>Names and badge numbers come from an administrator's keyboard and go into markup.
 * {@link #esc} runs over all of them. The password is escaped too — the default
 * contains an {@code @}, and a future policy could introduce {@code &} or {@code <},
 * which would silently corrupt the one string in the letter that must arrive exactly
 * as typed.
 */
public final class EmailTemplates {

    private EmailTemplates() {
    }

    // ── Palette ───────────────────────────────────────────────────────────────
    // Sentinel's own: the deep institutional blue of the header, the green that
    // marks the primary action everywhere in the product, and a gold rule that
    // separates them. Fixed hex values — CSS custom properties do not survive a
    // mail client.
    private static final String INK = "#0B2A45";
    private static final String GREEN = "#0F6B44";
    private static final String GOLD = "#C9A227";
    private static final String PAPER = "#F4F6F8";
    private static final String CARD = "#FFFFFF";
    private static final String TEXT = "#1F2933";
    private static final String MUTED = "#5B6B7C";
    private static final String LINE = "#DFE5EB";

    private static final String FONT =
            "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

    private static final DateTimeFormatter STAMP =
            DateTimeFormatter.ofPattern("d MMMM yyyy 'at' HH:mm 'UTC'");

    /**
     * The welcome letter: an account exists, here is how to get into it, change the
     * password once you are in.
     *
     * @param signInUrl absolute URL of the sign-in page
     * @param issuedBy  the administrator who opened the account, named so the recipient
     *                  can verify with a real person that the letter is genuine —
     *                  an unexplained mail containing a password is indistinguishable
     *                  from an attack
     */
    public static MailService.Message welcome(String fullName, String badgeNumber,
                                              String temporaryPassword, String role,
                                              String clearance, String institution,
                                              String signInUrl, String issuedBy) {
        Map<String, String> facts = new LinkedHashMap<>();
        facts.put("Institution", institution);
        facts.put("Role", role);
        facts.put("Clearance", clearance);
        if (issuedBy != null && !issuedBy.isBlank()) {
            facts.put("Account opened by", issuedBy);
        }

        String body = ""
                + paragraph("Welcome, <strong>" + esc(firstName(fullName)) + "</strong>. "
                    + "An operator account has been opened for you on Sentinel, the national "
                    + "intelligence platform. Your credentials are below.")
                + credentialsCard(badgeNumber, temporaryPassword)
                + button(signInUrl, "Sign in to Sentinel")
                + noticeCard(GOLD, "Change this password once you are in",
                    "The password above is temporary and was set by an administrator, which "
                    + "means it is known to someone other than you. Open <strong>Settings → "
                    + "Password</strong> after your first sign-in and replace it. Until you do, "
                    + "it is not a secret and nothing done under this account is provably yours.")
                + factTable("Your access", facts)
                + paragraph("On first sign-in you will be asked to accept the platform's "
                    + "acceptable-use and data-handling policies before you can reach any "
                    + "operational screen. That is expected — every account starts that way.")
                + securityFooterNote();

        String text = String.join("\n",
                "SENTINEL — NATIONAL INTELLIGENCE PLATFORM",
                "Republic of Rwanda",
                "",
                "Welcome, " + firstName(fullName) + ".",
                "",
                "An operator account has been opened for you. Sign in with:",
                "",
                "  Badge number       : " + badgeNumber,
                "  Temporary password : " + temporaryPassword,
                "",
                "  Sign in at: " + signInUrl,
                "",
                "CHANGE THIS PASSWORD ONCE YOU ARE IN.",
                "It was set by an administrator and is therefore known to someone other",
                "than you. Open Settings > Password after your first sign-in.",
                "",
                "Your access:",
                textFacts(facts),
                "",
                "On first sign-in you will be asked to accept the platform's acceptable-use",
                "and data-handling policies before reaching any operational screen.",
                "",
                "If you were not expecting this account, do not sign in — report it to your",
                "system administrator immediately.",
                "",
                "This is an automated message; replies are not monitored. All access to",
                "Sentinel is logged and permanently audited.");

        return new MailService.Message(
                "Your Sentinel account — " + badgeNumber,
                layout("Your Sentinel account is ready",
                        "Badge " + badgeNumber + " — temporary password enclosed", body),
                text);
    }

    /**
     * An administrator has reset someone's password.
     *
     * <p>Carries the new password for the same reason the welcome letter does: the
     * administrator chose it and has to convey it somehow, and a mailbox is a better
     * channel than a corridor conversation or a chat message that stays on screen.
     */
    public static MailService.Message credentialsReset(String fullName, String badgeNumber,
                                                       String newPassword, String signInUrl,
                                                       String resetBy) {
        String body = ""
                + paragraph("Hello <strong>" + esc(firstName(fullName)) + "</strong>. "
                    + "An administrator has reset the password on your Sentinel account"
                    + (resetBy == null || resetBy.isBlank() ? "" : " (" + esc(resetBy) + ")")
                    + ". Your previous password no longer works and every signed-in device "
                    + "has been signed out.")
                + credentialsCard(badgeNumber, newPassword)
                + button(signInUrl, "Sign in to Sentinel")
                + noticeCard(GOLD, "Replace it after you sign in",
                    "This password was typed by somebody else, so it is not yet private to "
                    + "you. Open <strong>Settings → Password</strong> and set your own.")
                + noticeCard("#B42318", "If you did not ask for this",
                    "A reset you did not request means somebody with administrative access "
                    + "has taken control of your account. Do not sign in. Contact your system "
                    + "administrator and report it as a security incident immediately.")
                + securityFooterNote();

        String text = String.join("\n",
                "SENTINEL — NATIONAL INTELLIGENCE PLATFORM",
                "",
                "Hello " + firstName(fullName) + ".",
                "",
                "An administrator has reset the password on your account. Your previous",
                "password no longer works and every signed-in device has been signed out.",
                "",
                "  Badge number : " + badgeNumber,
                "  New password : " + newPassword,
                "",
                "  Sign in at: " + signInUrl,
                "",
                "Replace it after you sign in: Settings > Password.",
                "",
                "IF YOU DID NOT ASK FOR THIS, do not sign in. Contact your system",
                "administrator and report it as a security incident immediately.",
                "",
                "This is an automated message; replies are not monitored. All access to",
                "Sentinel is logged and permanently audited.");

        return new MailService.Message(
                "Your Sentinel password was reset — " + badgeNumber,
                layout("Your password was reset",
                        "A new password for badge " + badgeNumber, body),
                text);
    }

    /**
     * Confirmation that the account holder changed their own password.
     *
     * <p>Contains no password. Its whole job is to reach the real owner if somebody
     * else made the change — which is why it is sent even though the person who did it
     * already knows.
     */
    public static MailService.Message passwordChanged(String fullName, String badgeNumber,
                                                      OffsetDateTime when, String ipAddress) {
        Map<String, String> facts = new LinkedHashMap<>();
        facts.put("Account", badgeNumber);
        facts.put("Changed", when.withOffsetSameInstant(ZoneOffset.UTC).format(STAMP));
        if (ipAddress != null && !ipAddress.isBlank()) {
            facts.put("From address", ipAddress);
        }

        String body = ""
                + paragraph("Hello <strong>" + esc(firstName(fullName)) + "</strong>. "
                    + "The password on your Sentinel account was changed. Your other signed-in "
                    + "devices have been signed out and will need the new password.")
                + factTable("What changed", facts)
                + noticeCard("#B42318", "If this was not you",
                    "Somebody else knows your credentials. Contact your system administrator "
                    + "at once and ask for the account to be locked — every minute it stays "
                    + "open is a minute of access under your name.")
                + paragraph("If it was you, nothing further is needed. This notice is sent on "
                    + "every password change so that a change you did not make cannot pass "
                    + "unnoticed.")
                + securityFooterNote();

        String text = String.join("\n",
                "SENTINEL — NATIONAL INTELLIGENCE PLATFORM",
                "",
                "Hello " + firstName(fullName) + ".",
                "",
                "The password on your Sentinel account was changed. Your other signed-in",
                "devices have been signed out.",
                "",
                textFacts(facts),
                "",
                "IF THIS WAS NOT YOU, somebody else knows your credentials. Contact your",
                "system administrator at once and ask for the account to be locked.",
                "",
                "This is an automated message; replies are not monitored. All access to",
                "Sentinel is logged and permanently audited.");

        return new MailService.Message(
                "Your Sentinel password was changed",
                layout("Your password was changed",
                        "Security notice for badge " + badgeNumber, body),
                text);
    }

    /**
     * A locked-out operator has asked an administrator to reset their password.
     *
     * <p>Sent <em>to the administrator</em>, not to the requester — which makes it the
     * only letter in this class whose entire body is attacker-controlled text. Anyone on
     * the internet can cause this message to be composed and can choose what most of it
     * says. Two consequences, both load-bearing:
     *
     * <ul>
     *   <li>Every self-reported value goes through {@link #esc}, via {@link #factTable}.
     *       Unescaped, a "full name" of {@code <a href=…>} would put a live link of the
     *       sender's choosing into the system administrator's mailbox, in a letter whose
     *       header says Republic of Rwanda.</li>
     *   <li><strong>There is no action button.</strong> Every other letter here has one;
     *       this one deliberately does not. A one-click "reset this account" link mailed
     *       to an administrator would hand the entire mechanism back to the attacker —
     *       the whole point of routing through a human is that the human first checks,
     *       by telephone, that the person exists.</li>
     * </ul>
     *
     * <p>The verification block is the part the administrator is meant to read first, and
     * it is stated as findings rather than as a recommendation. "No account holds this
     * badge" and "the address does not match the one on file" are facts the server can
     * assert; whether the request is genuine is not, and the letter does not pretend
     * otherwise.
     *
     * @param badgeExists  whether any account holds the badge number as typed
     * @param emailMatches whether the stated address is the one on that account —
     *                     meaningless, and not rendered, when {@code badgeExists} is false
     * @param accountName  the name on the matched account, so a mismatch between it and
     *                     the self-reported name is visible at a glance; null when unmatched
     * @param consoleUrl   where the administrator reviews the queue. A link to a screen
     *                     behind their own sign-in, never to an action.
     */
    public static MailService.Message passwordResetRequested(
            String fullName, String institution, String badgeNumber, String email, String phone,
            boolean badgeExists, boolean emailMatches, String accountName,
            OffsetDateTime when, String ipAddress, String consoleUrl) {

        Map<String, String> claimed = new LinkedHashMap<>();
        claimed.put("Name given", fullName);
        claimed.put("Institution given", institution);
        claimed.put("Badge number", badgeNumber);
        claimed.put("E-mail given", email);
        claimed.put("Phone given", phone);

        Map<String, String> checks = new LinkedHashMap<>();
        checks.put("Badge on record", badgeExists ? "Yes — an account holds this badge" : "NO — no account holds this badge");
        if (badgeExists) {
            checks.put("Name on that account", accountName == null || accountName.isBlank() ? "—" : accountName);
            checks.put("E-mail matches file", emailMatches
                    ? "Yes — matches the address on the account"
                    : "NO — differs from the address on the account");
        }
        checks.put("Received", when.withOffsetSameInstant(ZoneOffset.UTC).format(STAMP));
        if (ipAddress != null && !ipAddress.isBlank()) {
            checks.put("From address", ipAddress);
        }

        // The one line that decides how the letter should be read, chosen from what the
        // server actually established rather than from a score.
        String verdictTitle;
        String verdictBody;
        String verdictColour;
        if (!badgeExists) {
            verdictColour = "#B42318";
            verdictTitle = "No account holds this badge";
            verdictBody = "Nothing can be reset, because there is nothing to reset. A request "
                    + "naming a badge that does not exist is somebody guessing at the shape of "
                    + "your badge numbers. If several of these arrive, treat it as reconnaissance "
                    + "rather than as a mistake.";
        } else if (!emailMatches) {
            verdictColour = "#B42318";
            verdictTitle = "The address given is not the address on file";
            verdictBody = "The badge is real, but this person gave a different e-mail address "
                    + "from the one the account holds. That is what an account takeover attempt "
                    + "looks like. <strong>Do not send anything to the address above.</strong> "
                    + "Reach the officer on the number your institution already holds for them.";
        } else {
            verdictColour = GOLD;
            verdictTitle = "Verify by telephone before resetting anything";
            verdictBody = "The badge is real and the address matches the account. That is still "
                    + "not proof of identity — all of it is knowable by someone who has met this "
                    + "officer. Ring them on a number you hold independently, not one from this "
                    + "message, and only then reset the credential.";
        }

        String body = ""
                + paragraph("An operator says they cannot sign in and has asked for their "
                    + "password to be reset. <strong>Nothing has been changed.</strong> This "
                    + "message is a request for you to act, and no part of the system will act "
                    + "on it by itself.")
                + noticeCard(verdictColour, verdictTitle, verdictBody)
                + factTable("What the server established", checks)
                + factTable("What the requester typed (unverified)", claimed)
                + paragraph("Everything in the second table was typed by somebody the system "
                    + "could not identify — the sign-in screen asks for it precisely so that you "
                    + "have something to check a person against, not because any of it is known "
                    + "to be true.")
                + paragraph("Review the queue in the administration console under "
                    + "<strong>Access requests</strong>. To reset the credential once you are "
                    + "satisfied, use <strong>User management → Reset credentials</strong> on "
                    + "that account, which issues a fresh temporary password and records who "
                    + "authorised it.")
                + paragraph("<span style=\"color:" + MUTED + ";font-size:13px;\">"
                    + "Console: " + esc(consoleUrl) + "</span>");

        String text = String.join("\n",
                "SENTINEL — NATIONAL INTELLIGENCE PLATFORM",
                "",
                "PASSWORD RESET REQUESTED — NOTHING HAS BEEN CHANGED.",
                "",
                "An operator says they cannot sign in. The system has taken no action and",
                "will take none by itself.",
                "",
                verdictTitle.toUpperCase() + ".",
                "",
                "What the server established:",
                textFacts(checks),
                "",
                "What the requester typed (UNVERIFIED — typed by somebody the system",
                "could not identify):",
                textFacts(claimed),
                "",
                "Verify the person by telephone on a number you hold independently of this",
                "message. Then reset via User management > Reset credentials, which records",
                "who authorised it.",
                "",
                "Console: " + consoleUrl,
                "",
                "This is an automated message; replies are not monitored. All access to",
                "Sentinel is logged and permanently audited.");

        return new MailService.Message(
                "Password reset requested — " + badgeNumber,
                layout("Password reset requested",
                        "Awaiting your review — nothing has been changed", body),
                text);
    }

    // ------------------------------------------------------------------
    // Building blocks
    // ------------------------------------------------------------------

    /**
     * The frame every letter shares: crest band, gold rule, white card, footer.
     *
     * @param preheader the grey line of text a client shows next to the subject in the
     *                  inbox list. Left unset, clients scrape it from the first words of
     *                  the body — which for these letters would be "Welcome," followed by
     *                  a name. It is hidden inside the message itself.
     */
    private static String layout(String heading, String preheader, String content) {
        return """
                <!DOCTYPE html>
                <html lang="en"><head>
                <meta charset="utf-8">
                <!-- Without this, mobile Safari and several Android clients render the
                     600px table at desktop width and then zoom out, which makes the
                     password unreadable at the exact moment it matters. -->
                <meta name="viewport" content="width=device-width,initial-scale=1">
                <meta name="x-apple-disable-message-reformatting">
                <!-- Tells clients the message is designed for both schemes; without it
                     some of them invert the palette themselves and produce dark text on
                     dark. -->
                <meta name="color-scheme" content="light dark">
                <meta name="supported-color-schemes" content="light dark">
                <title>%HEADING%</title>
                <!--[if mso]><style>body,table,td{font-family:Arial,Helvetica,sans-serif !important}</style><![endif]-->
                <style>
                  body { margin: 0; padding: 0; }
                  @media (prefers-color-scheme: dark) {
                    .sn-paper { background: #0d1117 !important; }
                    .sn-card  { background: #161b22 !important; }
                    .sn-text  { color: #e6edf3 !important; }
                    .sn-muted { color: #9aa7b4 !important; }
                    .sn-line  { border-color: #30363d !important; }
                  }
                  @media only screen and (max-width: 620px) {
                    .sn-pad { padding-left: 22px !important; padding-right: 22px !important; }
                    .sn-cred-value { font-size: 17px !important; }
                  }
                </style>
                </head><body style="margin:0;padding:0;background:%PAPER%;">
                <div style="display:none;max-height:0;overflow:hidden;opacity:0;">%PREHEADER%</div>
                <table role="presentation" class="sn-paper" width="100%" cellpadding="0" cellspacing="0" border="0"
                       style="background:%PAPER%;margin:0;padding:28px 12px;">
                  <tr><td align="center">
                    <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"
                           style="width:600px;max-width:100%;">

                      <!-- Crest band -->
                      <tr><td style="background:%INK%;border-radius:10px 10px 0 0;padding:26px 34px 22px;">
                        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
                          <td width="46" valign="middle" style="width:46px;">
                            <div style="width:42px;height:42px;border-radius:50%;background:%GREEN%;
                                        border:2px solid %GOLD%;color:#ffffff;font:700 17px/40px %FONT%;
                                        text-align:center;letter-spacing:0.5px;">RW</div>
                          </td>
                          <td valign="middle" style="padding-left:14px;">
                            <div style="font:800 19px/23px %FONT%;color:#ffffff;letter-spacing:0.3px;">Sentinel</div>
                            <div style="font:400 12px/17px %FONT%;color:#9DB2C6;letter-spacing:0.6px;
                                        text-transform:uppercase;">Republic of Rwanda — National Intelligence Platform</div>
                          </td>
                        </tr></table>
                      </td></tr>
                      <tr><td style="height:4px;background:%GOLD%;font-size:0;line-height:0;">&nbsp;</td></tr>

                      <!-- Card -->
                      <tr><td class="sn-card" style="background:%CARD%;padding:0;">
                        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                          <tr><td class="sn-pad" style="padding:30px 34px 8px;">
                            <h1 class="sn-text" style="margin:0;font:700 22px/28px %FONT%;color:%TEXT%;">%HEADING%</h1>
                          </td></tr>
                          <tr><td class="sn-pad" style="padding:0 34px 30px;">%CONTENT%</td></tr>
                        </table>
                      </td></tr>

                      <!-- Footer -->
                      <tr><td class="sn-card sn-line" style="background:%CARD%;border-top:1px solid %LINE%;
                                 border-radius:0 0 10px 10px;padding:20px 34px 26px;">
                        <p class="sn-muted" style="margin:0 0 6px;font:400 12px/18px %FONT%;color:%MUTED%;">
                          This is an automated message from Sentinel. Replies to this address are not monitored.
                        </p>
                        <p class="sn-muted" style="margin:0;font:400 12px/18px %FONT%;color:%MUTED%;">
                          All access to this system is logged and permanently audited under the
                          Republic of Rwanda's information-security policy.
                        </p>
                      </td></tr>

                    </table>
                  </td></tr>
                </table>
                </body></html>
                """
                .replace("%PREHEADER%", esc(preheader))
                .replace("%HEADING%", esc(heading))
                .replace("%CONTENT%", content)
                .replace("%FONT%", FONT)
                .replace("%PAPER%", PAPER)
                .replace("%CARD%", CARD)
                .replace("%INK%", INK)
                .replace("%GREEN%", GREEN)
                .replace("%GOLD%", GOLD)
                .replace("%TEXT%", TEXT)
                .replace("%MUTED%", MUTED)
                .replace("%LINE%", LINE);
    }

    private static String paragraph(String html) {
        return "<p class=\"sn-text\" style=\"margin:14px 0;font:400 15px/23px " + FONT
                + ";color:" + TEXT + ";\">" + html + "</p>";
    }

    /**
     * The credentials block.
     *
     * <p>Monospace, letter-spaced and on its own line because the reader will retype it.
     * {@code user-select:all} is a small kindness in the clients that honour it. The
     * badge number is included beside the password because <em>the badge number is the
     * username</em> — Sentinel signs people in by badge, not by e-mail address, and a
     * letter that gave only a password would leave the recipient guessing.
     */
    private static String credentialsCard(String badgeNumber, String password) {
        return """
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"
                       style="margin:22px 0;">
                  <tr><td style="background:#F0F5F2;border:1px solid #CBE0D5;border-left:4px solid %GREEN%;
                                 border-radius:8px;padding:18px 20px;">
                    <div style="font:700 11px/16px %FONT%;color:%GREEN%;letter-spacing:0.9px;
                                text-transform:uppercase;margin-bottom:12px;">Your sign-in credentials</div>

                    <div style="font:600 11px/16px %FONT%;color:%MUTED%;letter-spacing:0.6px;
                                text-transform:uppercase;">Badge number</div>
                    <div class="sn-cred-value" style="font:700 18px/26px Consolas,'Courier New',monospace;
                                color:%TEXT%;letter-spacing:1px;margin-bottom:12px;-webkit-user-select:all;user-select:all;">%BADGE%</div>

                    <div style="font:600 11px/16px %FONT%;color:%MUTED%;letter-spacing:0.6px;
                                text-transform:uppercase;">Temporary password</div>
                    <div class="sn-cred-value" style="font:700 18px/26px Consolas,'Courier New',monospace;
                                color:%TEXT%;letter-spacing:1px;-webkit-user-select:all;user-select:all;">%PASSWORD%</div>
                  </td></tr>
                </table>
                """
                .replace("%BADGE%", esc(badgeNumber))
                .replace("%PASSWORD%", esc(password))
                .replace("%FONT%", FONT)
                .replace("%GREEN%", GREEN)
                .replace("%TEXT%", TEXT)
                .replace("%MUTED%", MUTED);
    }

    /**
     * The call to action.
     *
     * <p>A padded table cell rather than a styled {@code <a>}: Outlook ignores padding on
     * an anchor, which would render the button as bare underlined text.
     */
    private static String button(String url, String label) {
        return """
                <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0 6px;">
                  <tr><td style="background:%GREEN%;border-radius:7px;">
                    <a href="%URL%" style="display:inline-block;padding:13px 30px;font:700 15px/20px %FONT%;
                              color:#ffffff;text-decoration:none;border-radius:7px;">%LABEL%</a>
                  </td></tr>
                </table>
                <p class="sn-muted" style="margin:8px 0 0;font:400 12px/18px %FONT%;color:%MUTED%;
                          word-break:break-all;">Or open: %URL%</p>
                """
                .replace("%URL%", esc(url))
                .replace("%LABEL%", esc(label))
                .replace("%FONT%", FONT)
                .replace("%GREEN%", GREEN)
                .replace("%MUTED%", MUTED);
    }

    /** A coloured, left-ruled callout. Used for the two things the reader must not skip. */
    private static String noticeCard(String accent, String title, String html) {
        return """
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"
                       style="margin:20px 0;">
                  <tr><td style="border-left:4px solid %ACCENT%;background:#FBFAF5;border-radius:0 8px 8px 0;
                                 padding:14px 18px;">
                    <div style="font:700 13px/19px %FONT%;color:%ACCENT%;margin-bottom:4px;">%TITLE%</div>
                    <div class="sn-text" style="font:400 14px/21px %FONT%;color:%TEXT%;">%BODY%</div>
                  </td></tr>
                </table>
                """
                .replace("%ACCENT%", accent)
                .replace("%TITLE%", esc(title))
                .replace("%BODY%", html)
                .replace("%FONT%", FONT)
                .replace("%TEXT%", TEXT);
    }

    /** Label/value rows — role, clearance, timestamps. */
    private static String factTable(String caption, Map<String, String> facts) {
        StringBuilder rows = new StringBuilder();
        facts.forEach((k, v) -> rows.append("""
                <tr>
                  <td class="sn-muted sn-line" style="padding:8px 0;border-bottom:1px solid %LINE%;
                             font:600 12px/18px %FONT%;color:%MUTED%;text-transform:uppercase;
                             letter-spacing:0.5px;width:44%;">%K%</td>
                  <td class="sn-text sn-line" style="padding:8px 0;border-bottom:1px solid %LINE%;
                             font:600 14px/20px %FONT%;color:%TEXT%;">%V%</td>
                </tr>
                """
                .replace("%K%", esc(k))
                .replace("%V%", esc(v))
                .replace("%FONT%", FONT)
                .replace("%LINE%", LINE)
                .replace("%TEXT%", TEXT)
                .replace("%MUTED%", MUTED)));

        return """
                <div class="sn-muted" style="margin:24px 0 4px;font:700 11px/16px %FONT%;color:%MUTED%;
                            letter-spacing:0.9px;text-transform:uppercase;">%CAPTION%</div>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">%ROWS%</table>
                """
                .replace("%CAPTION%", esc(caption))
                .replace("%ROWS%", rows.toString())
                .replace("%FONT%", FONT)
                .replace("%MUTED%", MUTED);
    }

    /**
     * The line that makes an unexpected credentials mail actionable.
     *
     * <p>Anyone can send a letter that looks like this one. Telling the recipient what
     * to do when they were not expecting it is the difference between a phishing attempt
     * that works and one that gets reported.
     */
    private static String securityFooterNote() {
        return paragraph("<span style=\"color:" + MUTED + ";font-size:13px;\">"
                + "If you were not expecting this message, do not sign in and do not share "
                + "anything in it. Report it to your system administrator.</span>");
    }

    private static String textFacts(Map<String, String> facts) {
        StringBuilder out = new StringBuilder();
        facts.forEach((k, v) -> out.append("  ").append(k).append(": ").append(v).append('\n'));
        return out.toString().stripTrailing();
    }

    /** The name to greet by. "Inspecteur Jean Uwimana" → "Inspecteur" reads oddly, so the
     *  whole name is kept when it is short and the first two words otherwise. */
    private static String firstName(String fullName) {
        if (fullName == null || fullName.isBlank()) {
            return "Officer";
        }
        String[] parts = fullName.trim().split("\\s+");
        return parts.length <= 2 ? fullName.trim() : parts[0] + " " + parts[1];
    }

    private static String esc(String value) {
        if (value == null) {
            return "";
        }
        return value.replace("&", "&amp;")
                .replace("<", "&lt;")
                .replace(">", "&gt;")
                .replace("\"", "&quot;")
                .replace("'", "&#39;");
    }
}
