package rw.gov.ims.storage;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.config.ImsProperties;

import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.HashMap;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class LocalMediaStoreTest {

    @TempDir
    Path dir;
    LocalMediaStore store;

    @BeforeEach
    void setUp() {
        ImsProperties props = new ImsProperties();
        props.getStorage().setRoot(dir.toString());
        props.getJwt().setSecret("test-secret-that-is-long-enough-for-hmac-signing-32+");
        store = new LocalMediaStore(props);
    }

    private static Map<String, String> query(String link) {
        Map<String, String> out = new HashMap<>();
        for (String kv : link.substring(link.indexOf('?') + 1).split("&")) {
            String[] p = kv.split("=", 2);
            out.put(p[0], URLDecoder.decode(p[1], StandardCharsets.UTF_8));
        }
        return out;
    }

    @Test
    void aStoredFileIsOnLocalDiskAndReachableThroughItsReference() throws Exception {
        String ref = store.put("field-media", "u1/a.jpg", new byte[]{1, 2, 3});
        assertThat(ref).isEqualTo("media://field-media/u1/a.jpg");
        Path p = store.file(ref).orElseThrow();
        assertThat(p).startsWith(dir);
        assertThat(Files.readAllBytes(p)).containsExactly(1, 2, 3);
    }

    @Test
    void evidenceIsNeverOverwritten() {
        store.put("field-media", "u1/a.jpg", new byte[]{1});
        assertThatThrownBy(() -> store.put("field-media", "u1/a.jpg", new byte[]{2}))
                .isInstanceOf(ApiException.class);
    }

    @Test
    void aSignedLinkVerifiesAndATamperedOneDoesNot() {
        String ref = store.put("person-media", "s1/face.jpg", new byte[]{9});
        Map<String, String> q = query(store.signedLink(ref));
        long exp = Long.parseLong(q.get("exp"));
        assertThat(store.verify(q.get("r"), exp, q.get("sig"))).isTrue();
        assertThat(store.verify("media://person-media/s2/face.jpg", exp, q.get("sig"))).isFalse();
        assertThat(store.verify(q.get("r"), exp + 3600, q.get("sig"))).isFalse();
    }

    @Test
    void anExpiredLinkIsRefused() {
        String ref = "media://person-media/s1/face.jpg";
        long past = Instant.now().getEpochSecond() - 10;
        Map<String, String> q = query(store.signedLink(ref));
        assertThat(store.verify(ref, past, q.get("sig"))).isFalse();
    }

    @Test
    void pathsCannotEscapeTheStore() {
        assertThatThrownBy(() -> store.put("field-media", "../../etc/passwd", new byte[]{1}))
                .isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> store.put("other-bucket", "a.jpg", new byte[]{1}))
                .isInstanceOf(ApiException.class);
        assertThat(store.file("media://field-media/../secret")).isEmpty();
    }

    @Test
    void legacyExternalUrlsPassThroughUnsigned() {
        assertThat(store.signedLink("https://example.org/x.jpg")).isEqualTo("https://example.org/x.jpg");
        assertThat(store.signedLink(null)).isNull();
    }
}
