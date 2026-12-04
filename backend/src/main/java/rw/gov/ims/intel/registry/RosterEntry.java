package rw.gov.ims.intel.registry;

import lombok.Getter;
import lombok.Setter;
import rw.gov.ims.domain.PersonProfile;

import java.util.ArrayList;
import java.util.List;

/**
 * One registry person, reduced to the fields entity resolution needs.
 *
 * <p>Only identity columns are cached — never notes, never classified content — so the
 * roster itself carries nothing that needs clearance to hold in memory. Content still
 * goes through the per-record access checks in {@code IntelAccess}.
 */
@Getter
@Setter
public class RosterEntry {

    private String id;
    private String fullName;
    private String nameKey;
    private String nationalIdHash;
    private String passportNumber;
    private String imsReference;
    private String owningInstitution;
    private String clearanceLevel;
    private String status;
    private List<String> aliases = new ArrayList<>();

    /**
     * Vehicle plates and telephone numbers mentioned in {@code suspects.notes}.
     *
     * <p>There is no vehicle or telephone column on {@code suspects}, so registry-held
     * vehicles exist only as prose. Extracting them at roster-build time means a plate
     * search hits the registry without a table scan per query. Only the extracted
     * identifiers are kept — the note text itself is never cached, and any node built
     * from them still passes the suspect's own access check.
     */
    private List<String> plates = new ArrayList<>();
    private List<String> phones = new ArrayList<>();

    /**
     * The extended civil profile, when one exists.
     *
     * <p>Cached with the roster because it is what makes a registry person searchable by
     * telephone, email or address. Before it existed those identifiers were only ever
     * reachable through report JSON, so a person the registry knew by name could not be
     * found by their own phone number.
     */
    private PersonProfile profile;

    /** True when the enrichment marked this field as generated rather than sourced. */
    public boolean isGenerated(String field) {
        if (profile == null || profile.getFieldSources() == null) {
            return false;
        }
        var node = profile.getFieldSources().get(field);
        return node != null && "TEST_DATA".equals(node.asText());
    }
}
