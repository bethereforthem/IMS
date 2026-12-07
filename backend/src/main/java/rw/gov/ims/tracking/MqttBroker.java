package rw.gov.ims.tracking;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.moquette.broker.Server;
import io.moquette.broker.config.MemoryConfig;
import io.moquette.broker.security.IAuthenticator;
import io.moquette.broker.security.IAuthorizatorPolicy;
import io.moquette.broker.subscriptions.Topic;
import io.moquette.interception.AbstractInterceptHandler;
import io.moquette.interception.messages.InterceptPublishMessage;
import io.netty.buffer.ByteBuf;
import io.netty.buffer.Unpooled;
import io.netty.handler.codec.mqtt.MqttMessageBuilders;
import io.netty.handler.codec.mqtt.MqttQoS;
import io.netty.handler.ssl.SslContext;
import io.netty.handler.ssl.SslContextBuilder;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.SmartLifecycle;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import rw.gov.ims.service.SiemSignal;
import rw.gov.ims.tracking.TrackerIngestService.Outbound;
import rw.gov.ims.tracking.TrackingModels.Broker;

import javax.net.ssl.KeyManagerFactory;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.cert.Certificate;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.concurrent.ConcurrentHashMap;

/**
 * The MQTT broker the field trackers connect to, embedded in the backend so the
 * pilot needs nothing else installed.
 *
 * <h2>Security</h2>
 * <ul>
 *   <li>TLS only: the plain-text port is disabled unless a local test port is
 *       configured explicitly, and then it is bound to the loopback address.</li>
 *   <li>Every device authenticates with its code as both username and client id,
 *       and its secret as the password (checked against a BCrypt hash). No
 *       anonymous clients.</li>
 *   <li>A device may publish only to its own uplink topics and subscribe only to
 *       its own downlink topics, so one compromised tracker cannot read or spoof
 *       another (see {@link TrackerPacket#canPublish}).</li>
 *   <li>Repeated failed logins for one device code are reported to the SIEM.</li>
 *   <li>The broker's telemetry and error reporting to third parties are off.</li>
 * </ul>
 */
@Component
public class MqttBroker implements SmartLifecycle {

    private static final Logger log = LoggerFactory.getLogger(MqttBroker.class);
    private static final String PLATFORM_CLIENT = "sentinel-platform";
    private static final int AUTH_FAILURE_THRESHOLD = 10;
    private static final Duration AUTH_FAILURE_WINDOW = Duration.ofMinutes(10);

    private final TrackerIngestService ingest;
    private final PasswordEncoder encoder;
    private final TrackingRepository repo;
    private final SiemSignal siem;
    private final ObjectMapper json;

    private final boolean enabled;
    private final String host;
    private final int tlsPort;
    private final String plainPort;
    private final String keystorePath;
    private final String keystorePassword;
    private final String publicHost;

    private volatile Server server;
    private volatile boolean running;
    private volatile String certificateSha256;

    private record Failures(int count, Instant since, boolean reported) {
    }

    private final Map<String, Failures> authFailures = new ConcurrentHashMap<>();

    public MqttBroker(TrackerIngestService ingest, PasswordEncoder encoder, TrackingRepository repo, SiemSignal siem,
                      ObjectMapper json,
                      @Value("${ims.tracking.mqtt.enabled:true}") boolean enabled,
                      @Value("${ims.tracking.mqtt.host:0.0.0.0}") String host,
                      @Value("${ims.tracking.mqtt.tls-port:8883}") int tlsPort,
                      @Value("${ims.tracking.mqtt.plain-port:disabled}") String plainPort,
                      @Value("${ims.tracking.mqtt.keystore:config/mqtt-broker.p12}") String keystorePath,
                      @Value("${ims.tracking.mqtt.keystore-password:}") String keystorePassword,
                      @Value("${ims.tracking.mqtt.public-host:}") String publicHost) {
        this.ingest = ingest;
        this.encoder = encoder;
        this.repo = repo;
        this.siem = siem;
        this.json = json;
        this.enabled = enabled;
        this.host = host;
        this.tlsPort = tlsPort;
        this.plainPort = plainPort;
        this.keystorePath = keystorePath;
        this.keystorePassword = keystorePassword;
        this.publicHost = publicHost;
    }

    // ------------------------------------------------------------------
    // Lifecycle
    // ------------------------------------------------------------------

    @Override
    public void start() {
        if (!enabled) {
            log.info("[tracking] MQTT broker disabled (ims.tracking.mqtt.enabled=false)");
            return;
        }
        Path ks = Path.of(keystorePath);
        if (!Files.isReadable(ks) || keystorePassword.isBlank()) {
            // Trackers cannot connect, but nothing else in the platform depends on the
            // broker, so this is a warning rather than a failed start.
            log.warn("[tracking] MQTT broker NOT started: keystore {} is missing or IMS_MQTT_KEYSTORE_PASSWORD is not set. "
                    + "See firmware/README.md, 'Broker certificate'.", ks.toAbsolutePath());
            return;
        }
        try {
            SslContext ssl = sslContext(ks);
            Properties p = new Properties();
            p.setProperty("host", host);
            p.setProperty("ssl_port", String.valueOf(tlsPort));
            p.setProperty("port", "disabled");
            p.setProperty("websocket_port", "disabled");
            p.setProperty("allow_anonymous", "false");
            p.setProperty("persistence_enabled", "false");
            p.setProperty("telemetry_enabled", "false");
            p.setProperty("use_bugsnag", "false");
            p.setProperty("netty.mqtt.message_size", "16384");
            if (!"disabled".equalsIgnoreCase(plainPort)) {
                // Local simulator testing only. Moquette binds every port to one host,
                // so enabling plain text pins the whole broker to loopback.
                p.setProperty("port", plainPort);
                p.setProperty("host", "127.0.0.1");
                log.warn("[tracking] MQTT plain-text port {} is ENABLED on 127.0.0.1 for local testing. "
                        + "Never set ims.tracking.mqtt.plain-port in production.", plainPort);
            }
            Server s = new Server();
            s.startServer(new MemoryConfig(p), List.of(new Interceptor()), () -> ssl, new Authenticator(),
                    new Authorizer());
            server = s;
            running = true;
            log.info("[tracking] MQTT broker listening: TLS {}:{}", p.getProperty("host"), tlsPort);
        } catch (Exception e) {
            log.error("[tracking] MQTT broker failed to start", e);
        }
    }

    @Override
    public void stop() {
        Server s = server;
        if (s != null) {
            s.stopServer();
        }
        server = null;
        running = false;
    }

    @Override
    public boolean isRunning() {
        return running;
    }

    private SslContext sslContext(Path ks) throws Exception {
        KeyStore store = KeyStore.getInstance("PKCS12");
        try (InputStream in = Files.newInputStream(ks)) {
            store.load(in, keystorePassword.toCharArray());
        }
        String alias = store.aliases().nextElement();
        Certificate cert = store.getCertificate(alias);
        certificateSha256 = HexFormat.ofDelimiter(":").withUpperCase()
                .formatHex(MessageDigest.getInstance("SHA-256").digest(cert.getEncoded()));
        KeyManagerFactory kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
        kmf.init(store, keystorePassword.toCharArray());
        return SslContextBuilder.forServer(kmf).protocols("TLSv1.3", "TLSv1.2").build();
    }

    // ------------------------------------------------------------------
    // Sending to devices
    // ------------------------------------------------------------------

    public void send(List<Outbound> messages) {
        Server s = server;
        if (s == null) {
            return;
        }
        for (Outbound m : messages) {
            try {
                s.internalPublish(MqttMessageBuilders.publish()
                        .topicName(m.topic())
                        .retained(false)
                        .qos(MqttQoS.AT_LEAST_ONCE)
                        .messageId(1)
                        .payload(Unpooled.copiedBuffer(m.payload(), StandardCharsets.UTF_8))
                        .build(), PLATFORM_CLIENT);
            } catch (RuntimeException e) {
                log.warn("[tracking] could not send to {}: {}", m.topic(), e.toString());
            }
        }
    }

    public Broker info() {
        Server s = server;
        int connected = 0;
        if (s != null) {
            try {
                connected = s.listConnectedClients().size();
            } catch (RuntimeException e) {
                connected = 0;
            }
        }
        return new Broker(running, publicHost.isBlank() ? null : publicHost, running ? tlsPort : null, connected,
                certificateSha256);
    }

    // ------------------------------------------------------------------
    // Broker callbacks
    // ------------------------------------------------------------------

    private final class Authenticator implements IAuthenticator {
        @Override
        public boolean checkValid(String clientId, String username, byte[] password) {
            if (username == null || password == null || !TrackerPacket.DEVICE_CODE.matcher(username).matches()
                    || !username.equals(clientId)) {
                return false;
            }
            boolean ok;
            try {
                ok = repo.activeSecretHash(username)
                        .map(h -> encoder.matches(new String(password, StandardCharsets.UTF_8), h))
                        .orElse(false);
            } catch (RuntimeException e) {
                log.warn("[tracking] authentication lookup failed for {}: {}", username, e.toString());
                return false;
            }
            if (ok) {
                authFailures.remove(username);
            } else {
                recordFailure(username);
            }
            return ok;
        }
    }

    /** Ten failures in ten minutes for one device code is someone guessing a secret. */
    private void recordFailure(String code) {
        Instant now = Instant.now();
        Failures f = authFailures.compute(code, (k, old) -> old == null || old.since().isBefore(now.minus(AUTH_FAILURE_WINDOW))
                ? new Failures(1, now, false) : new Failures(old.count() + 1, old.since(), old.reported()));
        if (f.count() >= AUTH_FAILURE_THRESHOLD && !f.reported()) {
            authFailures.put(code, new Failures(f.count(), f.since(), true));
            siem.raise("TRACKER_AUTH_FAILURE", "HIGH", null, null,
                    f.count() + " failed tracker logins for " + code + " in " + AUTH_FAILURE_WINDOW.toMinutes()
                            + " minutes: a device secret may be being guessed.",
                    Map.of("device_code", code, "failures", f.count()));
        }
    }

    private static final class Authorizer implements IAuthorizatorPolicy {
        @Override
        public boolean canWrite(Topic topic, String user, String client) {
            return user != null && user.equals(client) && TrackerPacket.canPublish(topic.toString(), user);
        }

        @Override
        public boolean canRead(Topic topic, String user, String client) {
            return user != null && user.equals(client) && TrackerPacket.canSubscribe(topic.toString(), user);
        }
    }

    private final class Interceptor extends AbstractInterceptHandler {
        @Override
        public String getID() {
            return "sentinel-tracker-ingest";
        }

        @Override
        public void onPublish(InterceptPublishMessage msg) {
            ByteBuf payload = msg.getPayload();
            try {
                if (PLATFORM_CLIENT.equals(msg.getClientID())) {
                    return;
                }
                var address = TrackerPacket.parseTopic(msg.getTopicName()).orElse(null);
                // The authorizer already restricts topics; check again so a policy slip
                // can never let one device write another's records.
                if (address == null || !address.deviceCode().equals(msg.getUsername())) {
                    return;
                }
                JsonNode body = json.readTree(payload.toString(StandardCharsets.UTF_8));
                List<Outbound> replies = switch (address.kind()) {
                    case POS -> ingest.onPosition(address.deviceCode(), body);
                    case SOS -> ingest.onSos(address.deviceCode(), body);
                    case STATUS -> ingest.onStatus(address.deviceCode(), body);
                    default -> List.of();
                };
                send(replies);
            } catch (Exception e) {
                log.warn("[tracking] dropped message on {} from {}: {}", msg.getTopicName(), msg.getUsername(),
                        e.toString());
            } finally {
                payload.release();
            }
        }

        @Override
        public void onSessionLoopError(Throwable error) {
            log.warn("[tracking] broker session error: {}", error.toString());
        }
    }
}
