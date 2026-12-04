package rw.gov.ims.intel.model;

import java.util.List;
import java.util.Set;

/**
 * Entity vocabulary and the deterministic node-id scheme.
 *
 * <p>Node ids are {@code type:naturalKey} and are stable across separate requests —
 * that is what lets the client merge an expansion fragment into a graph it already
 * holds with a plain map union and no reconciliation pass.
 *
 * <p>Types are modelled as strings rather than a Java enum on purpose: the wire format
 * is lower-case (`person`, `case`), the clients compare against those literals, and an
 * enum whose constants must serialise in lower case is a casing trap waiting to be
 * sprung by a future Jackson setting.
 */
public final class NodeIds {

    private NodeIds() {
    }

    public static final String PERSON = "person";
    public static final String CASE = "case";
    public static final String CRIME = "crime";
    public static final String LOCATION = "location";
    public static final String PHONE = "phone";
    public static final String EMAIL = "email";
    public static final String NID = "nid";
    public static final String VEHICLE = "vehicle";
    public static final String ORGANIZATION = "organization";
    public static final String DOCUMENT = "document";
    public static final String OFFICER = "officer";
    public static final String EVENT = "event";

    public static final List<String> ENTITY_TYPES = List.of(
            PERSON, CASE, CRIME, LOCATION, PHONE, EMAIL,
            NID, VEHICLE, ORGANIZATION, DOCUMENT, OFFICER, EVENT);

    private static final Set<String> ENTITY_TYPE_SET = Set.copyOf(ENTITY_TYPES);

    /** How much the system is willing to assert about a link. */
    public static final String DIRECT = "DIRECT";
    public static final String INFERRED = "INFERRED";

    public static boolean isEntityType(String type) {
        return type != null && ENTITY_TYPE_SET.contains(type);
    }

    public static String nodeId(String type, String key) {
        return type + ":" + key;
    }

    public static String edgeId(String source, String target, String type) {
        return source + "|" + type + "|" + target;
    }

    /** Split a node id, or null when it is not one. */
    public static Parsed parse(String id) {
        if (id == null) {
            return null;
        }
        int idx = id.indexOf(':');
        if (idx <= 0) {
            return null;
        }
        String type = id.substring(0, idx);
        if (!isEntityType(type)) {
            return null;
        }
        return new Parsed(type, id.substring(idx + 1));
    }

    public record Parsed(String type, String key) {
    }
}
