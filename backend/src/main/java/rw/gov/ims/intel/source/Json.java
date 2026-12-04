package rw.gov.ims.intel.source;

import com.fasterxml.jackson.databind.JsonNode;

import java.util.ArrayList;
import java.util.List;

/**
 * Null-safe reads over the report and event JSON blobs.
 *
 * <p>Everything the intelligence layer mines lives in JSONB with no schema enforcement
 * behind it, so every access has to survive a missing key, a null, a string where an
 * array was expected, and a number where a string was expected. Centralising that here
 * keeps the mining code readable and stops one malformed report from throwing an
 * investigation off.
 */
public final class Json {

    private Json() {
    }

    /** Field value as trimmed text; empty string when absent, null or a container. */
    public static String text(JsonNode node, String field) {
        if (node == null || !node.hasNonNull(field)) {
            return "";
        }
        JsonNode v = node.get(field);
        if (v.isContainerNode()) {
            return "";
        }
        return v.asText("").trim();
    }

    /** First non-empty value among several spellings of the same field. */
    public static String firstText(JsonNode node, String... fields) {
        for (String f : fields) {
            String v = text(node, f);
            if (!v.isEmpty()) {
                return v;
            }
        }
        return "";
    }

    /** Field value as text, or null when it is absent or blank. */
    public static String textOrNull(JsonNode node, String field) {
        String v = text(node, field);
        return v.isEmpty() ? null : v;
    }

    /** Array field as a list; empty when the field is absent or not an array. */
    public static List<JsonNode> array(JsonNode node, String field) {
        if (node == null || !node.hasNonNull(field)) {
            return List.of();
        }
        JsonNode v = node.get(field);
        if (!v.isArray()) {
            return List.of();
        }
        List<JsonNode> out = new ArrayList<>(v.size());
        v.forEach(out::add);
        return out;
    }

    /** Object field, or null when absent or not an object. */
    public static JsonNode object(JsonNode node, String field) {
        if (node == null || !node.hasNonNull(field)) {
            return null;
        }
        JsonNode v = node.get(field);
        return v.isObject() ? v : null;
    }

    public static Double number(JsonNode node, String field) {
        String v = text(node, field);
        if (v.isEmpty()) {
            return null;
        }
        try {
            return Double.parseDouble(v);
        } catch (NumberFormatException e) {
            return null;
        }
    }
}
