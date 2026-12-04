package rw.gov.ims.config;

import jakarta.annotation.PostConstruct;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Configuration;
import rw.gov.ims.common.RequestContext;

/**
 * Hands the configured trusted-proxy list to {@link RequestContext} at startup.
 *
 * <p>{@code RequestContext} resolves the client IP from static methods — it is called
 * from controllers and services that hold no reference to a bean — so the configuration
 * has to be pushed to it once rather than injected.
 */
@Configuration
public class TrustedProxyConfig {

    private static final Logger log = LoggerFactory.getLogger(TrustedProxyConfig.class);

    private final ImsProperties properties;

    public TrustedProxyConfig(ImsProperties properties) {
        this.properties = properties;
    }

    @PostConstruct
    void apply() {
        var trusted = properties.getSecurity().getTrustedProxies();
        RequestContext.configureTrustedProxies(trusted);
        // Worth a line in the log: if this list is wrong, every audit entry records the
        // proxy instead of the officer, and nothing else reports that.
        log.info("Audit client-IP resolution trusts forwarded headers from: {}", trusted);
    }
}
