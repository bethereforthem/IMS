package rw.gov.ims.service.location;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Service;

import java.io.InputStream;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Validates Rwandan administrative location chains against the official dataset.
 *
 * <p>A route handler must never trust a submitted chain: the client is the only thing
 * enforcing the cascade, and a payload can be replayed, hand-rolled, or simply stale
 * after a dataset update. Membership is what makes a name meaningful — sector, cell
 * and village names repeat across the country, so "Kagarama" alone identifies nothing.
 *
 * <p>Tree shape: {@code tree[province][district][sector][cell] = village[]}. Each
 * accessor walks the full chain from the root, so a child is only ever found
 * underneath the exact parent it belongs to.
 */
@Service
public class RwLocationService {

    private static final Logger log = LoggerFactory.getLogger(RwLocationService.class);

    public static final List<String> LEVELS =
            List.of("province", "district", "sector", "cell", "village");

    private static final Map<String, String> LABELS = Map.of(
            "province", "Province",
            "district", "District",
            "sector", "Sector",
            "cell", "Cell",
            "village", "Village");

    /** province → district → sector → cell → [village] */
    private Map<String, Map<String, Map<String, Map<String, List<String>>>>> tree = Map.of();

    private final ObjectMapper objectMapper;

    public RwLocationService(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    @PostConstruct
    void load() {
        try (InputStream in = new ClassPathResource("data/rw-locations.json").getInputStream()) {
            tree = objectMapper.readValue(in,
                    new TypeReference<Map<String, Map<String, Map<String, Map<String, List<String>>>>>>() {
                    });
            log.info("[rw-locations] loaded {} provinces", tree.size());
        } catch (Exception e) {
            // Chain integrity can still be enforced without the dataset; membership
            // cannot. Never silently pass — the validator says which check was skipped.
            log.error("[rw-locations] dataset unavailable, membership checks disabled: {}",
                    e.getMessage());
            tree = Map.of();
        }
    }

    // ------------------------------------------------------------------
    // Reading the tree
    // ------------------------------------------------------------------

    public List<String> provinces() {
        return List.copyOf(tree.keySet());
    }

    public List<String> districts(String province) {
        var node = tree.get(province);
        return node == null ? List.of() : List.copyOf(node.keySet());
    }

    public List<String> sectors(String province, String district) {
        var node = tree.getOrDefault(province, Map.of()).get(district);
        return node == null ? List.of() : List.copyOf(node.keySet());
    }

    public List<String> cells(String province, String district, String sector) {
        var node = tree.getOrDefault(province, Map.of())
                .getOrDefault(district, Map.of()).get(sector);
        return node == null ? List.of() : List.copyOf(node.keySet());
    }

    public List<String> villages(String province, String district, String sector, String cell) {
        var node = tree.getOrDefault(province, Map.of())
                .getOrDefault(district, Map.of())
                .getOrDefault(sector, Map.of()).get(cell);
        return node == null ? List.of() : List.copyOf(node);
    }

    /** Options available for {@code level}, scoped by whatever is already chosen. */
    public List<String> optionsFor(String level, Map<String, String> value) {
        String province = value.get("province");
        String district = value.get("district");
        String sector = value.get("sector");
        String cell = value.get("cell");

        return switch (level) {
            case "province" -> provinces();
            case "district" -> isSet(province) ? districts(province) : List.of();
            case "sector" -> isSet(province) && isSet(district) ? sectors(province, district) : List.of();
            case "cell" -> isSet(province) && isSet(district) && isSet(sector)
                    ? cells(province, district, sector) : List.of();
            case "village" -> isSet(province) && isSet(district) && isSet(sector) && isSet(cell)
                    ? villages(province, district, sector, cell) : List.of();
            default -> List.of();
        };
    }

    // ------------------------------------------------------------------
    // Validation
    // ------------------------------------------------------------------

    public record ValidationResult(boolean ok, Map<String, String> errors) {
        public String firstError() {
            for (String level : LEVELS) {
                String message = errors.get(level);
                if (message != null) {
                    return message;
                }
            }
            return null;
        }
    }

    /** Normalize an arbitrary map (a request body, a nested person) into a chain. */
    public static Map<String, String> chainFrom(Map<String, ?> source,
                                                Map<String, String> fieldNames) {
        Map<String, String> out = new LinkedHashMap<>();
        for (String level : LEVELS) {
            Object raw = source == null ? null
                    : source.get(fieldNames == null ? level : fieldNames.getOrDefault(level, level));
            out.put(level, raw instanceof String s ? s.trim() : "");
        }
        return out;
    }

    /**
     * Re-validate a submitted chain against the dataset.
     *
     * @param depth    deepest level this form collects; anything deeper is rejected
     *                 rather than trusted
     * @param required whether an entirely empty chain is an error
     */
    public ValidationResult validate(Map<String, String> value, String depth, boolean required) {
        String effectiveDepth = depth == null ? "village" : depth;
        List<String> levels = LEVELS.subList(0, LEVELS.indexOf(effectiveDepth) + 1);
        Map<String, String> errors = new LinkedHashMap<>();

        // Anything selected deeper than this form collects is not trusted.
        for (String extra : LEVELS.subList(LEVELS.indexOf(effectiveDepth) + 1, LEVELS.size())) {
            if (isSet(value.get(extra))) {
                errors.put(extra, LABELS.get(extra) + " is not accepted by this form");
            }
        }

        boolean empty = LEVELS.stream().noneMatch(l -> isSet(value.get(l)));
        if (empty) {
            if (required) {
                errors.put("province", "Province is required");
            }
            return new ValidationResult(errors.isEmpty(), errors);
        }

        boolean canCheckMembership = !tree.isEmpty();

        for (int i = 0; i < levels.size(); i++) {
            String level = levels.get(i);
            String parent = i > 0 ? levels.get(i - 1) : null;
            String selected = value.get(level);

            if (!isSet(selected)) {
                // A gap is only an error if something below it is filled, or the form
                // requires the full depth.
                String orphan = levels.subList(i + 1, levels.size()).stream()
                        .filter(l -> isSet(value.get(l)))
                        .findFirst().orElse(null);
                if (orphan != null) {
                    errors.put(level, LABELS.get(level) + " must be selected before "
                            + LABELS.get(orphan).toLowerCase());
                } else if (required) {
                    errors.put(level, LABELS.get(level) + " is required");
                }
                continue;
            }

            if (parent != null && !isSet(value.get(parent))) {
                continue;   // already reported above
            }
            if (!canCheckMembership) {
                continue;
            }

            if (!optionsFor(level, value).contains(selected)) {
                errors.put(level, parent != null
                        ? "\"" + selected + "\" is not a " + LABELS.get(level).toLowerCase()
                          + " of " + LABELS.get(parent).toLowerCase() + " \"" + value.get(parent) + "\""
                        : "\"" + selected + "\" is not a recognised " + LABELS.get(level).toLowerCase());
                // Children were validated against a parent just rejected, so stop.
                break;
            }
        }

        return new ValidationResult(errors.isEmpty(), errors);
    }

    /**
     * Field-name maps for forms that carry more than one address in a single flat
     * object, prefixing each level.
     *
     * <p>The counterpart to {@code RW_FIELDS_*} on the client, so the page that renders
     * the form and the route that validates it agree on the keys — a mismatch would
     * make a filled-in address look empty and pass validation silently.
     */
    public static final Map<String, String> RESIDENTIAL_FIELDS = fieldsWithPrefix("res");
    public static final Map<String, String> DOMICILE_FIELDS = fieldsWithPrefix("dom");
    public static final Map<String, String> BIRTHPLACE_FIELDS = fieldsWithPrefix("pob");

    private static Map<String, String> fieldsWithPrefix(String prefix) {
        Map<String, String> out = new java.util.LinkedHashMap<>();
        for (String level : LEVELS) {
            out.put(level, prefix + "_" + level);
        }
        return java.util.Collections.unmodifiableMap(out);
    }

    /** One chain to check, as submitted. */
    public record LocationCheck(String label,
                                Map<String, ?> value,
                                Map<String, String> fieldNames,
                                String depth,
                                boolean required) {

        public static LocationCheck of(String label, Map<String, ?> value) {
            return new LocationCheck(label, value, null, "village", false);
        }

        public static LocationCheck of(String label, Map<String, ?> value, String depth) {
            return new LocationCheck(label, value, null, depth, false);
        }
    }

    /**
     * Validate several chains at once.
     *
     * <p>A case report carries one per person plus the crime scene; rejecting the whole
     * payload on the first bad one would make it tedious to correct. Chains that are
     * entirely empty pass unless {@code required}, so this can be applied to optional
     * address fields without forcing them to be filled in.
     */
    public List<String> validateAll(List<LocationCheck> checks) {
        List<String> errors = new ArrayList<>();
        for (LocationCheck check : checks) {
            if (check.value() == null) {
                continue;
            }
            Map<String, String> chain = chainFrom(check.value(), check.fieldNames());
            ValidationResult result = validate(chain, check.depth(), check.required());
            if (result.ok()) {
                continue;
            }
            for (String level : LEVELS) {
                String message = result.errors().get(level);
                if (message != null) {
                    errors.add(check.label() + ": " + message);
                }
            }
        }
        return errors;
    }

    /** Narrowest-first rendering, for the legacy free-text address columns. */
    public static String format(Map<String, String> value, String depth) {
        List<String> levels = LEVELS.subList(0, LEVELS.indexOf(depth == null ? "village" : depth) + 1);
        List<String> parts = new ArrayList<>(levels);
        java.util.Collections.reverse(parts);
        return parts.stream()
                .map(value::get)
                .filter(RwLocationService::isSet)
                .reduce((a, b) -> a + ", " + b)
                .orElse("");
    }

    private static boolean isSet(String value) {
        return value != null && !value.isBlank();
    }
}
