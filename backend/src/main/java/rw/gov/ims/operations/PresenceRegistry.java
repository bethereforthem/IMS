package rw.gov.ims.operations;

import org.springframework.stereotype.Component;
import rw.gov.ims.operations.CollabModels.Peer;
import rw.gov.ims.security.AuthPayload;

import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Who has a plan open right now, and where their cursor is.
 *
 * <p>Kept in memory: it is seconds-old, worthless after a restart, and not a
 * record of anything (opening a plan is audited separately). The backend runs as
 * one instance; a second instance would need this moved to a shared store.
 */
@Component
public class PresenceRegistry {

    /** A browser beats every few seconds; one missing this long has left. */
    static final Duration TTL = Duration.ofSeconds(20);

    private record Entry(String fullName, String institution, Double lat, Double lng, UUID selectedId, Instant seen) {
    }

    private final Map<UUID, Map<UUID, Entry>> byOperation = new ConcurrentHashMap<>();

    public void beat(UUID operationId, AuthPayload user, Double lat, Double lng, UUID selectedId) {
        byOperation.computeIfAbsent(operationId, k -> new ConcurrentHashMap<>())
                .put(user.userId(), new Entry(user.fullName(), user.institution(), lat, lng, selectedId, Instant.now()));
    }

    /** Everyone in the plan except {@code self}, dropping anyone who has gone quiet. */
    public List<Peer> peers(UUID operationId, UUID self) {
        Map<UUID, Entry> entries = byOperation.get(operationId);
        if (entries == null) {
            return List.of();
        }
        Instant cutoff = Instant.now().minus(TTL);
        entries.entrySet().removeIf(e -> e.getValue().seen().isBefore(cutoff));
        if (entries.isEmpty()) {
            byOperation.remove(operationId, entries);
        }
        return entries.entrySet().stream()
                .filter(e -> !e.getKey().equals(self))
                .map(e -> new Peer(e.getKey(), e.getValue().fullName(), e.getValue().institution(), e.getValue().lat(),
                        e.getValue().lng(), e.getValue().selectedId(),
                        OffsetDateTime.ofInstant(e.getValue().seen(), ZoneOffset.UTC)))
                .sorted(Comparator.comparing(Peer::fullName, Comparator.nullsLast(Comparator.naturalOrder())))
                .toList();
    }

    /** Someone was removed from the plan: stop showing them at once. */
    public void drop(UUID operationId, UUID userId) {
        Map<UUID, Entry> entries = byOperation.get(operationId);
        if (entries != null) {
            entries.remove(userId);
        }
    }
}
