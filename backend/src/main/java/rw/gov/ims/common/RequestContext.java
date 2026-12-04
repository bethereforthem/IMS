package rw.gov.ims.common;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.math.BigDecimal;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.List;

/**
 * Client-side context attached to an audited action.
 *
 * <p>GPS arrives as {@code X-GPS-Lat}/{@code X-GPS-Lng} headers, injected by the
 * {@code useGeoAudit} hook on web and by the location provider on mobile. It is
 * advisory — a client that declines to share position still gets its action audited,
 * just without coordinates.
 *
 * <p>The IP address is not advisory: the audit trail exists so an action can be
 * attributed afterwards, so it must not be something the caller can choose. See
 * {@link #clientIp(HttpServletRequest)} for how the forwarding headers are trusted.
 */
public record RequestContext(String ipAddress,
                             String deviceInfo,
                             BigDecimal gpsLat,
                             BigDecimal gpsLng) {

    public static final RequestContext EMPTY = new RequestContext(null, null, null, null);

    /**
     * Hops permitted to speak for the client via {@code X-Forwarded-For}.
     *
     * <p>Defaults to loopback only, which covers the normal deployment: the Next.js
     * server rewrites {@code /api/v1/*} to this service on the same host. A reverse
     * proxy anywhere else — nginx on another box, a load balancer — must be named in
     * {@code ims.security.trusted-proxies} or its forwarded headers are ignored.
     *
     * <p>Volatile and set once during startup by {@code TrustedProxyConfig}. Static
     * because {@link #current()} is reached from 79 call sites that hold no bean.
     */
    private static volatile List<IpRange> trustedProxies = IpRange.parseAll(
            List.of("127.0.0.0/8", "::1/128"));

    /** Applied at startup from configuration. */
    public static void configureTrustedProxies(List<String> cidrs) {
        if (cidrs != null && !cidrs.isEmpty()) {
            trustedProxies = IpRange.parseAll(cidrs);
        }
    }

    public static RequestContext from(HttpServletRequest req) {
        if (req == null) {
            return EMPTY;
        }
        String ua = req.getHeader("User-Agent");
        return new RequestContext(
                clientIp(req),
                ua == null ? null : ua.substring(0, Math.min(ua.length(), 300)),
                decimal(req.getHeader("X-GPS-Lat")),
                decimal(req.getHeader("X-GPS-Lng")));
    }

    /**
     * The address the request really came from.
     *
     * <p>{@code X-Forwarded-For} is a client-settable header. It used to be read
     * unconditionally, and the leftmost entry taken — so anyone could write any origin
     * they liked into the audit log by sending the header themselves, which is exactly
     * the attribution the log is supposed to guarantee.
     *
     * <p>Now the peer must itself be a trusted proxy before its forwarding claims count.
     * The chain is then walked from the right (the hop nearest us, which we trust) back
     * towards the client, and the first address that is not a trusted proxy is the
     * caller. Anything the client prepended beyond that point sits further left and is
     * never reached.
     */
    public static String clientIp(HttpServletRequest req) {
        String peer = normalize(req.getRemoteAddr());
        if (!isTrustedProxy(peer)) {
            // Direct connection — the socket address is the truth and cannot be forged.
            return peer;
        }

        List<String> chain = new ArrayList<>();
        String forwarded = req.getHeader("X-Forwarded-For");
        if (forwarded != null && !forwarded.isBlank()) {
            for (String hop : forwarded.split(",")) {
                String value = normalize(hop);
                if (value != null) {
                    chain.add(value);
                }
            }
        } else {
            String real = normalize(req.getHeader("X-Real-IP"));
            if (real != null) {
                chain.add(real);
            }
        }

        for (int i = chain.size() - 1; i >= 0; i--) {
            if (!isTrustedProxy(chain.get(i))) {
                return chain.get(i);
            }
        }
        // Every hop was a proxy we trust, or there was no chain at all: the peer is
        // the closest thing to a client we have.
        return chain.isEmpty() ? peer : chain.get(0);
    }

    /** Resolve the context of the request currently being served, if any. */
    public static RequestContext current() {
        if (RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attrs) {
            return from(attrs.getRequest());
        }
        return EMPTY;
    }

    private static boolean isTrustedProxy(String ip) {
        InetAddress addr = parse(ip);
        if (addr == null) {
            return false;
        }
        for (IpRange range : trustedProxies) {
            if (range.matches(addr)) {
                return true;
            }
        }
        return false;
    }

    /**
     * Tidy one address for storage: strip any port, and collapse the long forms so the
     * console does not show {@code 0:0:0:0:0:0:0:1} where {@code ::1} is meant.
     */
    private static String normalize(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String s = raw.trim();

        // "[::1]:54321" — bracketed IPv6 with a port.
        if (s.startsWith("[")) {
            int close = s.indexOf(']');
            if (close > 0) {
                s = s.substring(1, close);
            }
        } else if (s.indexOf(':') == s.lastIndexOf(':') && s.contains(".") && s.contains(":")) {
            // "1.2.3.4:5678" — a single colon alongside dots means IPv4 plus a port.
            s = s.substring(0, s.indexOf(':'));
        }

        InetAddress addr = parse(s);
        // getHostAddress() on an IPv4-mapped address returns the plain IPv4 form, and
        // on ::1 returns the expanded 0:0:0:0:0:0:0:1 — so shorten that one by hand.
        if (addr == null) {
            return s;
        }
        if (addr.isLoopbackAddress() && addr.getAddress().length == 16) {
            return "::1";
        }
        return addr.getHostAddress();
    }

    private static InetAddress parse(String ip) {
        if (ip == null || ip.isBlank()) {
            return null;
        }
        try {
            // Literal only — never a DNS lookup on attacker-supplied text.
            return InetAddress.getByName(ip.trim());
        } catch (UnknownHostException | SecurityException e) {
            return null;
        }
    }

    private static BigDecimal decimal(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return new BigDecimal(raw.trim());
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /** One trusted-proxy entry: a literal address, or CIDR notation. */
    private record IpRange(byte[] prefix, int bits) {

        static List<IpRange> parseAll(List<String> cidrs) {
            List<IpRange> out = new ArrayList<>();
            for (String cidr : cidrs) {
                IpRange range = parse(cidr);
                if (range != null) {
                    out.add(range);
                }
            }
            return List.copyOf(out);
        }

        static IpRange parse(String cidr) {
            if (cidr == null || cidr.isBlank()) {
                return null;
            }
            String text = cidr.trim();
            int slash = text.lastIndexOf('/');
            String host = slash < 0 ? text : text.substring(0, slash);

            InetAddress addr = RequestContext.parse(host);
            if (addr == null) {
                return null;
            }
            byte[] bytes = addr.getAddress();
            int bits = bytes.length * 8;
            if (slash >= 0) {
                try {
                    bits = Integer.parseInt(text.substring(slash + 1).trim());
                } catch (NumberFormatException e) {
                    return null;
                }
                if (bits < 0 || bits > bytes.length * 8) {
                    return null;
                }
            }
            return new IpRange(bytes, bits);
        }

        boolean matches(InetAddress candidate) {
            byte[] other = candidate.getAddress();
            // An IPv4 range never matches an IPv6 address, and vice versa.
            if (other.length != prefix.length) {
                return false;
            }
            int fullBytes = bits / 8;
            for (int i = 0; i < fullBytes; i++) {
                if (other[i] != prefix[i]) {
                    return false;
                }
            }
            int remainder = bits % 8;
            if (remainder == 0) {
                return true;
            }
            int mask = 0xFF << (8 - remainder);
            return (other[fullBytes] & mask) == (prefix[fullBytes] & mask);
        }
    }
}
