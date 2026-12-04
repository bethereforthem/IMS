package rw.gov.ims.service.auth;

import com.fasterxml.jackson.databind.JsonNode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import rw.gov.ims.config.ImsProperties;

import java.math.BigDecimal;
import java.time.Duration;
import java.util.regex.Pattern;

/**
 * Resolves a client IP to a country, city and anonymiser verdict for the sign-in
 * intrusion checks.
 *
 * <p>Best-effort by construction: a slow or unavailable lookup service must never
 * delay or fail a sign-in, so every failure path returns {@link GeoInfo#EMPTY} and the
 * login proceeds without geographic enrichment.
 */
@Service
public class GeoIpService {

    private static final Logger log = LoggerFactory.getLogger(GeoIpService.class);

    /** Loopback and RFC1918 space — never worth a lookup and never externally routable. */
    private static final Pattern PRIVATE_IP = Pattern.compile(
            "^(127\\.|10\\.|192\\.168\\.|172\\.(1[6-9]|2\\d|3[01])\\.|::1$|fc|fd|0:0:0:0)");

    private final RestClient restClient;
    private final ImsProperties properties;

    public GeoIpService(RestClient.Builder builder, ImsProperties properties) {
        this.properties = properties;
        this.restClient = builder
                .requestFactory(timeoutFactory())
                .build();
    }

    private static org.springframework.http.client.ClientHttpRequestFactory timeoutFactory() {
        var factory = new org.springframework.http.client.SimpleClientHttpRequestFactory();
        factory.setConnectTimeout((int) Duration.ofSeconds(3).toMillis());
        factory.setReadTimeout((int) Duration.ofSeconds(3).toMillis());
        return factory;
    }

    public record GeoInfo(String countryCode,
                          String countryName,
                          String city,
                          BigDecimal latitude,
                          BigDecimal longitude,
                          boolean vpn,
                          boolean proxy,
                          String isp) {

        public static final GeoInfo EMPTY =
                new GeoInfo(null, null, null, null, null, false, false, null);
    }

    public GeoInfo lookup(String ip) {
        if (!properties.getSecurity().isGeoLookupEnabled()) {
            return GeoInfo.EMPTY;
        }
        if (ip == null || ip.isBlank() || PRIVATE_IP.matcher(ip).find()) {
            return GeoInfo.EMPTY;
        }
        try {
            JsonNode d = restClient.get()
                    .uri("http://ip-api.com/json/{ip}?fields=status,country,countryCode,city,lat,lon,isp,proxy,hosting",
                            ip)
                    .retrieve()
                    .body(JsonNode.class);

            if (d == null || !"success".equals(text(d, "status"))) {
                return GeoInfo.EMPTY;
            }
            return new GeoInfo(
                    text(d, "countryCode"),
                    text(d, "country"),
                    text(d, "city"),
                    decimal(d, "lat"),
                    decimal(d, "lon"),
                    d.path("hosting").asBoolean(false),
                    d.path("proxy").asBoolean(false),
                    text(d, "isp"));
        } catch (Exception e) {
            log.debug("[geoip] lookup failed for {}: {}", ip, e.getMessage());
            return GeoInfo.EMPTY;
        }
    }

    private static String text(JsonNode node, String field) {
        JsonNode v = node.get(field);
        return (v == null || v.isNull()) ? null : v.asText();
    }

    private static BigDecimal decimal(JsonNode node, String field) {
        JsonNode v = node.get(field);
        return (v == null || !v.isNumber()) ? null : v.decimalValue();
    }
}
