package rw.gov.ims.service.auth;

import java.util.Locale;

/**
 * Classifies a User-Agent string into the device/browser/OS triple stored on every
 * session and login attempt, and rendered by the Live Activity console.
 *
 * <p>Order matters in both ladders. Edge and Opera both carry {@code chrome/} in their
 * User-Agent and every Chromium browser carries {@code safari/}, so the more specific
 * token has to be tested first or everything collapses into "Chrome".
 */
public final class UserAgentParser {

    private UserAgentParser() {
    }

    public record UserAgentInfo(String deviceType, String browser, String os) {
        public static final UserAgentInfo UNKNOWN = new UserAgentInfo("DESKTOP", "Unknown", "Unknown");
    }

    public static UserAgentInfo parse(String userAgent) {
        if (userAgent == null || userAgent.isBlank()) {
            return UserAgentInfo.UNKNOWN;
        }
        String s = userAgent.toLowerCase(Locale.ROOT);

        String deviceType;
        if (s.matches(".*(ipad|tablet|playbook|silk).*")) {
            deviceType = "TABLET";
        } else if (s.matches(".*(mobile|iphone|ipod|android.*mobile|windows phone).*")) {
            deviceType = "MOBILE";
        } else {
            deviceType = "DESKTOP";
        }

        String browser;
        if (s.contains("edg/")) {
            browser = "Edge";
        } else if (s.contains("opr/") || s.contains("opera")) {
            browser = "Opera";
        } else if (s.contains("chrome/")) {
            browser = "Chrome";
        } else if (s.contains("firefox/")) {
            browser = "Firefox";
        } else if (s.contains("safari/")) {
            browser = "Safari";
        } else if (s.contains("msie") || s.contains("trident")) {
            browser = "IE";
        } else {
            browser = "Unknown";
        }

        String os;
        if (s.contains("windows nt 10")) {
            os = "Windows 10/11";
        } else if (s.contains("windows nt")) {
            os = "Windows";
        } else if (s.contains("mac os x")) {
            os = "macOS";
        } else if (s.contains("android")) {
            os = "Android";
        } else if (s.contains("iphone") || s.contains("ipad") || s.contains("ipod")) {
            os = "iOS";
        } else if (s.contains("linux")) {
            os = "Linux";
        } else {
            os = "Unknown";
        }

        return new UserAgentInfo(deviceType, browser, os);
    }
}
