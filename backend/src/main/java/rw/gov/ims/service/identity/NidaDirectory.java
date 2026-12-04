package rw.gov.ims.service.identity;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import rw.gov.ims.config.ImsProperties;

import java.util.Optional;

/**
 * The boundary where the national identity registry would be.
 *
 * <p>P11 explicitly does not integrate NIDA. What it does require is that the seam
 * exists and that nothing upstream is written as though the registry were the IMS
 * database — otherwise adding the real client later means rewriting every caller.
 * The prior stub is {@code backend-legacy-python/app/services/nida.py}.
 *
 * <h2>What NIDA is for, and what it is not</h2>
 * <p>A hit here means "this National ID is a real, issued number". It says nothing
 * about whether the person has a record — that is the IMS registry's question, and
 * the two must never be conflated. A criminal-record check that silently became a
 * NIDA existence check would report every citizen in Rwanda as "found".
 *
 * <h2>The privacy rule that survives the integration</h2>
 * <p>{@code check} takes the <b>hash</b>, not the digits. That is not a convenience:
 * PROJECT_GUIDE §3.2 says the system "does not store or process the full contents of
 * the national identity registry" and retains data only when a criminal record is
 * found, and a method signature taking plaintext is an invitation to log it. A real
 * client will need the digits at the moment of the call and must obtain them from
 * the caller's own transient value, never from a stored one — which is why the
 * signature is shaped to make the lazy implementation impossible rather than merely
 * discouraged.
 */
public interface NidaDirectory {

    /**
     * @param nationalIdHash SHA-256 of the digits-only National ID
     * @return empty when the directory was not consulted at all — distinct from a
     *         present-but-false answer, which means it was asked and said no
     */
    Optional<Boolean> exists(String nationalIdHash);

    /** Whether a real directory is behind this. Reported in responses so nothing infers it. */
    boolean live();

    /**
     * The implementation P11 ships.
     *
     * <p>It answers {@link Optional#empty()} for everything, which reads downstream as
     * "not checked" and lands as {@code nida_match = NULL} in the verification log —
     * the column already has that meaning. It deliberately does <b>not</b> return
     * {@code true} for well-formed input: a mock that says yes would make every screen
     * show a green "NIDA verified" tick that no one had earned, and someone would
     * eventually ship it.
     */
    @Service
    class Unavailable implements NidaDirectory {

        private static final Logger log = LoggerFactory.getLogger(Unavailable.class);

        public Unavailable(ImsProperties properties) {
            // The flag is read once, at startup, purely to say so out loud. It is not
            // retained: nothing about this implementation changes when it is set, and a
            // stored field would suggest otherwise to the next reader.
            if (properties.getIdentity().isNidaEnabled()) {
                log.warn("[nida] ims.identity.nida-enabled is true but no live client is "
                        + "wired — verification will continue to report 'not checked'");
            }
        }

        @Override
        public Optional<Boolean> exists(String nationalIdHash) {
            return Optional.empty();
        }

        @Override
        public boolean live() {
            return false;
        }
    }
}
