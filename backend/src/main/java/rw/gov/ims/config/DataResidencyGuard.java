package rw.gov.ims.config;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.env.EnvironmentPostProcessor;
import org.springframework.core.Ordered;
import org.springframework.core.env.ConfigurableEnvironment;

import java.net.URI;
import java.util.Arrays;
import java.util.Locale;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Refuses to start the platform against a database outside the approved hosts.
 *
 * <p>Data residency: the platform's data must stay on infrastructure in Rwanda
 * that the institutions manage (Law N° 058/2021). The database address comes from
 * configuration, so this check makes "local only" a property of the code rather
 * than of whoever last edited {@code .env}. Supabase and other hosted database
 * services are refused outright, whatever the allow-list says.
 *
 * <p>It runs as an {@link EnvironmentPostProcessor} — after configuration is read,
 * before any bean exists — so a refused database is never even contacted. (As an
 * ordinary bean it ran after the connection pool had already dialled out.)
 * Registered in {@code META-INF/spring.factories}.
 *
 * <p>{@code IMS_DB_ALLOWED_HOSTS} (comma-separated) names the approved hosts;
 * the default is this machine only. In production set it to the database
 * server in the government data centre.
 */
public class DataResidencyGuard implements EnvironmentPostProcessor, Ordered {

    /** Hosted database providers outside the country. Never allowed. */
    private static final String[] FOREIGN_SUFFIXES = {
            ".supabase.co", ".supabase.com", ".supabase.net", ".neon.tech", ".rds.amazonaws.com",
            ".azure.com", ".cloud.google.com", ".aivencloud.com", ".render.com", ".railway.app"};

    @Override
    public void postProcessEnvironment(ConfigurableEnvironment env, SpringApplication application) {
        String url = env.getProperty("spring.datasource.url", "");
        if (url.isBlank()) {
            return;  // nothing configured yet (e.g. a test slice without a database)
        }
        String allowed = env.getProperty("ims.data-residency.allowed-db-hosts", "localhost,127.0.0.1,::1");
        Set<String> approved = Arrays.stream(allowed.split(","))
                .map(s -> s.trim().toLowerCase(Locale.ROOT)).filter(s -> !s.isEmpty()).collect(Collectors.toSet());
        String problem = check(hostOf(url), approved);
        if (problem != null) {
            throw new IllegalStateException("Data residency: " + problem
                    + " The platform's data must stay on servers in Rwanda. Fix IMS_DB_URL, or add the host to "
                    + "IMS_DB_ALLOWED_HOSTS if it is an approved server in the country.");
        }
    }

    @Override
    public int getOrder() {
        // After the .env import and application.yml are loaded, before anything else.
        return Ordered.LOWEST_PRECEDENCE;
    }

    /** Null when the host is acceptable, else the reason it is not. */
    static String check(String host, Set<String> approved) {
        if (host == null || host.isBlank()) {
            return "the database URL is missing or unreadable.";
        }
        String h = host.toLowerCase(Locale.ROOT);
        for (String suffix : FOREIGN_SUFFIXES) {
            if (h.endsWith(suffix)) {
                return "database host " + host + " is a hosted service outside Rwanda.";
            }
        }
        if (!approved.contains(h)) {
            return "database host " + host + " is not an approved host " + approved + ".";
        }
        return null;
    }

    /** The host of a {@code jdbc:postgresql://host:port/db} URL. */
    static String hostOf(String jdbcUrl) {
        if (jdbcUrl == null || !jdbcUrl.startsWith("jdbc:")) {
            return null;
        }
        try {
            String host = URI.create(jdbcUrl.substring(5)).getHost();
            return host == null ? null : host.replaceAll("^\\[|]$", "");
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}
