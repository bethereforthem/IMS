package rw.gov.ims.intel.source;

import java.util.Map;

/**
 * One village-leader civil profile, as recorded in {@code intelligence_events.notes}.
 *
 * <p>The stored National ID is masked (••••1234) by design, so it cannot be hashed —
 * the indexer simply finds nothing for it, which is the correct outcome.
 *
 * @param profile the {@code person_profile} block, flattened to string values
 */
public record IndexedProfile(
        String eventId,
        String suspectId,
        String officerId,
        String institution,
        String classification,
        String personName,
        String insecurityType,
        String description,
        Map<String, String> profile,
        Double lat,
        Double lng,
        String locationDescription,
        String recordedAt,
        String sourceTag) {

    public String field(String key) {
        return profile.get(key);
    }
}
