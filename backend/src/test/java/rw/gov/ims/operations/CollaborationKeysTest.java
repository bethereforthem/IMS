package rw.gov.ims.operations;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class CollaborationKeysTest {

    @Test
    void aKeyMatchesHoweverItIsTypedBackIn() {
        assertThat(CollaborationService.normalizeKey("7f4q-m2kd 9wzp")).isEqualTo("7F4QM2KD9WZP");
        assertThat(CollaborationService.normalizeKey(null)).isEmpty();
    }

    @Test
    void theTokenIsStoredAsAStableDigestNotItself() {
        String token = "abcDEF_123-xyz";
        assertThat(CollaborationService.sha256(token)).hasSize(64).isEqualTo(CollaborationService.sha256(token))
                .doesNotContain(token);
    }
}
