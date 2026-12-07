package rw.gov.ims.security;

import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Role/permission matrix and clearance ranking.
 *
 * <p>Ported verbatim from {@code web/src/lib/rbac.ts}. Any divergence between
 * this table and the frontend's navigation gating shows up as a menu item that
 * 403s, so the two must be changed together.
 */
public final class Rbac {

    private Rbac() {
    }

    private static Set<String> perms(String... values) {
        return Set.of(values);
    }

    /** Permission sets per role. */
    public static final Map<String, Set<String>> PERMISSIONS;

    static {
        Map<String, Set<String>> m = new LinkedHashMap<>();

        m.put("NISS_DIRECTOR", perms(
                // GPS trackers (20261208_gps_trackers.sql). Keep in step with rbac.ts.
                "tracking:read", "tracking:read:all", "tracking:manage", "tracking:sos",
                // Operations map (20261204_operations_map.sql). Keep in step with rbac.ts.
                "ops:read", "ops:plan", "ops:approve",
                "intelligence:search", "intelligence:report",
                "suspects:read", "suspects:write", "suspects:classify",
                "suspects:amend:approve",
                "cases:read", "cases:write",
                "location:read:all", "location:read:top_secret",
                "nid:scan", "interpol:query", "interpol:manage",
                "corrections:read", "corrections:write",
                "watchlist:read", "watchlist:write",
                "siem:read", "siem:manage",
                "revocation:any",
                "audit:read",
                "alerts:read", "alerts:acknowledge",
                "source_attribution:read",
                "intel:events:write",
                "field_reports:read", "field_reports:write", "field_reports:assign",
                // National register (national_register_migration.sql). NISS records its own
                // desertions (mandate 2e) and reads every institution's, matching the
                // cross-institution visibility it already has on cases.
                "desertion:read", "desertion:write",
                "transit:read",
                "convocation:read",
                "community_threat:read",
                "person_media:read", "person_media:write",
                // Delegated account administration (institution_delegation_migration.sql).
                // Inert on its own: every endpoint behind it also requires the system
                // administrator to have switched delegation ON for this institution.
                "admin:users:own_institution"));

        m.put("NISS_OFFICER", perms(
                // GPS trackers (20261208_gps_trackers.sql). Keep in step with rbac.ts.
                "tracking:read", "tracking:read:all", "tracking:sos",
                // Operations map (20261204_operations_map.sql). Keep in step with rbac.ts.
                "ops:read", "ops:plan",
                "intelligence:search", "intelligence:report",
                "suspects:read", "suspects:write",
                "cases:read", "cases:write",
                "location:read:all", "location:read:top_secret",
                "nid:scan", "interpol:query",
                "corrections:read",
                "watchlist:read",
                "siem:read",
                "revocation:any",
                "audit:read",
                "alerts:read", "alerts:acknowledge",
                "source_attribution:read",
                "intel:events:write",
                "field_reports:read", "field_reports:write", "field_reports:assign",
                "desertion:read", "desertion:write",
                "transit:read",
                "convocation:read",
                "community_threat:read",
                "person_media:read", "person_media:write"));

        m.put("RNP_COMMANDER", perms(
                // GPS trackers (20261208_gps_trackers.sql). Keep in step with rbac.ts.
                "tracking:read", "tracking:manage", "tracking:sos",
                // Operations map (20261204_operations_map.sql). Keep in step with rbac.ts.
                "ops:read", "ops:plan", "ops:approve",
                "intelligence:search", "intelligence:report",
                "suspects:read", "suspects:write",
                "suspects:amend:approve",
                "cases:read", "cases:write",
                "location:read:limited",
                "nid:scan", "interpol:query",
                "corrections:read",
                "watchlist:read", "watchlist:write",
                "revocation:own",
                "alerts:read", "alerts:acknowledge",
                "audit:read:own_institution",
                "source_attribution:read",
                "intel:events:write",
                "field_reports:read", "field_reports:write",
                // RNP records its own deserters (2a) and is the transit authority (2a).
                "desertion:read", "desertion:write",
                "transit:read", "transit:write",
                "convocation:read",
                // Community reports are a policing input (mandate 2f): RNP and RIB read
                // them and triage them. Filing one stays with the village leader.
                "community_threat:read", "community_threat:write",
                "person_media:read", "person_media:write",
                // Delegated account administration (institution_delegation_migration.sql).
                // Inert on its own: every endpoint behind it also requires the system
                // administrator to have switched delegation ON for this institution.
                "admin:users:own_institution"));

        m.put("RNP_DETECTIVE", perms(
                // GPS trackers (20261208_gps_trackers.sql). Keep in step with rbac.ts.
                "tracking:read",
                // Operations map (20261204_operations_map.sql). Keep in step with rbac.ts.
                "ops:read", "ops:plan",
                "intelligence:search", "intelligence:report",
                "suspects:read", "suspects:write",
                "cases:read", "cases:write",
                "location:read:limited",
                "nid:scan", "interpol:query",
                "corrections:read",
                "watchlist:read", "watchlist:write",
                "alerts:read", "alerts:acknowledge",
                "source_attribution:read",
                "intel:events:write",
                "field_reports:read", "field_reports:write",
                // Detectives record movements but not desertions — declaring an officer
                // deserted is a command act, so desertion:write stays with the commander.
                "desertion:read",
                "transit:read", "transit:write",
                "convocation:read",
                "community_threat:read", "community_threat:write",
                "person_media:read", "person_media:write"));

        // Read-only on the register. A patrol officer needs to see who is moving through
        // their post and to see a face, but recording a transit resolves-or-creates a
        // registry person, which needs suspects:write — a write permission here without
        // it would half-work. Whether patrol should record transits is a P04 decision.
        m.put("RNP_PATROL", perms(
                // Operations map (20261204_operations_map.sql). Keep in step with rbac.ts.
                "ops:read",
                "suspects:read",
                "nid:scan",
                "watchlist:read",
                "alerts:read",
                "field_reports:write",
                "transit:read",
                // The officer who gets sent to the village reads the report that sent
                // them. Triage is a decision, so community_threat:write is not here.
                "community_threat:read",
                "person_media:read"));

        m.put("RIB_INVESTIGATOR", perms(
                // GPS trackers (20261208_gps_trackers.sql). Keep in step with rbac.ts.
                "tracking:read", "tracking:manage", "tracking:sos",
                // Operations map (20261204_operations_map.sql). Keep in step with rbac.ts.
                "ops:read", "ops:plan",
                "intelligence:search", "intelligence:report",
                "suspects:read", "suspects:write",
                "suspects:amend:approve",
                "cases:read", "cases:write",
                "location:read:limited",
                "nid:scan", "interpol:query",
                "corrections:read",
                "watchlist:read", "watchlist:write",
                "revocation:own",
                "alerts:read", "alerts:acknowledge",
                "source_attribution:read",
                "intel:events:write",
                "field_reports:read",
                // Convocations are RIB's alone (mandate 2c) — issuing a summons, and
                // erasing the record of someone who answered it and was found innocent,
                // both belong to the investigator who owns the matter.
                "desertion:read", "desertion:write",
                "transit:read",
                "convocation:read", "convocation:write",
                "community_threat:read", "community_threat:write",
                "person_media:read", "person_media:write",
                // Delegated account administration (institution_delegation_migration.sql).
                // Inert on its own: every endpoint behind it also requires the system
                // administrator to have switched delegation ON for this institution.
                "admin:users:own_institution"));

        // The RIB Analysis Unit menu offers an AI Intelligence page; this was the only
        // institution role without the permission behind it, so the page 403'd on load.
        m.put("RIB_ANALYST", perms(
                // Operations map (20261204_operations_map.sql). Keep in step with rbac.ts.
                "ops:read",
                "intelligence:search", "intelligence:report",
                "suspects:read",
                "cases:read",
                "nid:scan",
                "watchlist:read",
                "alerts:read", "alerts:acknowledge",
                "source_attribution:read",
                "field_reports:read",
                // Analysis unit: reads the whole register, writes none of it.
                "desertion:read",
                "transit:read",
                "convocation:read",
                "community_threat:read",
                "person_media:read"));

        m.put("RDF_COMMANDER", perms(
                // GPS trackers (20261208_gps_trackers.sql). Keep in step with rbac.ts.
                "tracking:read", "tracking:manage", "tracking:sos",
                // Operations map (20261204_operations_map.sql). Keep in step with rbac.ts.
                "ops:read", "ops:plan", "ops:approve",
                "intelligence:search", "intelligence:report",
                "suspects:read",
                "suspects:amend:approve",
                "cases:read",
                "location:read:border",
                "nid:scan", "interpol:query",
                "watchlist:read",
                "revocation:own",
                "alerts:read", "alerts:acknowledge",
                "source_attribution:read",
                "field_reports:read", "field_reports:write",
                "border:verify", "border:verify:logs",
                // RDF records its own deserters (mandate 2b) — the highest-stakes
                // desertion channel in the system, since a deserting soldier is the
                // likeliest to have taken a weapon.
                "desertion:read", "desertion:write",
                "transit:read",
                "person_media:read", "person_media:write",
                // Delegated account administration (institution_delegation_migration.sql).
                // Inert on its own: every endpoint behind it also requires the system
                // administrator to have switched delegation ON for this institution.
                "admin:users:own_institution"));

        m.put("RDF_BORDER_OFFICER", perms(
                // Operations map (20261204_operations_map.sql). Keep in step with rbac.ts.
                "ops:read",
                "suspects:read",
                "nid:scan",
                "watchlist:read",
                "alerts:read",
                "source_attribution:read",
                "field_reports:write",
                "border:verify", "border:verify:logs",
                "transit:read",
                "person_media:read"));

        m.put("RCS_SUPERINTENDENT", perms(
                // GPS trackers (20261208_gps_trackers.sql). Keep in step with rbac.ts.
                "tracking:read", "tracking:manage", "tracking:sos",
                // Operations map (20261204_operations_map.sql). Keep in step with rbac.ts.
                "ops:read", "ops:plan", "ops:approve",
                "intelligence:search", "intelligence:report",
                "suspects:read",
                "suspects:amend:approve",
                "cases:read",
                "corrections:read", "corrections:write",
                "nid:scan",
                "watchlist:read",
                "revocation:own",
                "alerts:read", "alerts:acknowledge",
                "source_attribution:read",
                // RCS records its own deserters (mandate 2d). No transit or convocation
                // write: custody transfers are corrections_records, not transit_records.
                "desertion:read", "desertion:write",
                "person_media:read", "person_media:write",
                // Delegated account administration (institution_delegation_migration.sql).
                // Inert on its own: every endpoint behind it also requires the system
                // administrator to have switched delegation ON for this institution.
                "admin:users:own_institution"));

        // ── INTERPOL liaison ────────────────────────────────────────────────
        //
        // The channel through which foreign criminal records enter this system.
        // Deliberately shaped as a REGISTRAR, not a commander:
        //
        //  - suspects:read + :write, because filing an international subject is the
        //    whole job. No suspects:classify — an INTERPOL notice is not a Rwandan
        //    national-security classification and this officer must not be able to
        //    seal a record above their own clearance.
        //  - interpol:query + :manage, the notices themselves.
        //  - intelligence:search, so a foreign subject can be traced against domestic
        //    records — a name that means nothing here may already be in a case file.
        //  - NO suspects:amend:approve. Amendments to a record are reviewed by the
        //    institution that owns it; a liaison officer reviews nobody.
        //  - NO corrections, transit, desertion or convocation. Those are domestic
        //    registers operated by the services that run them.
        m.put("INTERPOL_OFFICER", perms(
                "suspects:read", "suspects:write",
                "interpol:query", "interpol:manage",
                "intelligence:search", "intelligence:report",
                "cases:read",
                "watchlist:read", "watchlist:write",
                "alerts:read", "alerts:acknowledge",
                "nid:scan",
                "source_attribution:read",
                "person_media:read", "person_media:write",
                "revocation:own"));

        // Read-only alerts: acknowledging stays with the superintendent. Without
        // alerts:read a corrections officer got a 403 on /alerts and /dashboard/stats.
        m.put("RCS_OFFICER", perms(
                // Operations map (20261204_operations_map.sql). Keep in step with rbac.ts.
                "ops:read",
                "suspects:read",
                "corrections:read", "corrections:write",
                "nid:scan",
                "watchlist:read",
                "alerts:read",
                // Identifying an inmate at intake needs the photograph; declaring a
                // colleague deserted does not belong to an officer on the wing.
                "person_media:read"));

        // VILLAGE_LEADER must NOT get source_attribution:read — the global intel feed
        // has no institution scoping, so it would leak every institution's events.
        //
        // Deliberately gains NOTHING from the national register either. A village
        // leader's reach stays exactly nid:scan:result_only — status, threat level and
        // owning institution, never identity. Any of the new read permissions here
        // would turn the community-screening endpoint into a registry oracle.
        //
        // village_register:read (P07) is the one addition, and it is not a register
        // read permission: it reaches ONLY people the community channel itself
        // recorded in this leader's own village, at the same status-only level the
        // screening endpoint already discloses. Note what is still absent —
        // community_threat:read. The register is national and a village leader is one
        // village; their listing is narrowed in SQL to the reports they filed.
        m.put("VILLAGE_LEADER", perms(
                "watchlist:read",
                "nid:scan:result_only",
                "intel:report",
                "village_register:read"));

        m.put("SIEM_ANALYST", perms(
                "intelligence:search",
                "siem:read", "siem:manage",
                "audit:read",
                "revocation:own",
                "suspects:read",
                "alerts:read",
                "source_attribution:read"));

        m.put("SYSTEM_ADMIN", perms(
                "siem:read",
                "revocation:own",
                "audit:read",
                "alerts:read",
                "admin:read",
                "admin:write",
                "admin:users",
                // Export and restore of the estate's data. Held by SYSTEM_ADMIN and
                // nothing else, and kept as its own permission rather than folded
                // into admin:write: restore is the only operation in the system that
                // can destroy every table at once, and it should not be reachable by
                // widening some other role's write access.
                "admin:backup",
                "admin:controls",
                "admin:security",
                "admin:analytics"));

        PERMISSIONS = Map.copyOf(m);
    }

    // ------------------------------------------------------------------
    // Clearance ranking (higher = more access)
    // ------------------------------------------------------------------

    public static final Map<String, Integer> CLEARANCE_RANK = Map.of(
            "UNCLASSIFIED", 0,
            "CONFIDENTIAL", 1,
            "SECRET", 2,
            "TOP_SECRET", 3);

    /**
     * The levels, weakest first. Public because it is the list an administrator is
     * offered when assigning a clearance, and because {@link #CLEARANCE_RANK} is a
     * {@code Map.of} — its key set has no defined order, so it cannot serve as the
     * one thing a person reads down.
     */
    public static final List<String> CLEARANCE_ORDER =
            List.of("UNCLASSIFIED", "CONFIDENTIAL", "SECRET", "TOP_SECRET");

    /** Numeric rank of a clearance; unknown or absent falls back to UNCLASSIFIED. */
    public static int clearanceRank(String clearance) {
        if (clearance == null) {
            return 0;
        }
        return CLEARANCE_RANK.getOrDefault(clearance, 0);
    }

    /**
     * The classifications a holder of {@code clearance} may read.
     *
     * <p>Unknown or missing clearance falls back to UNCLASSIFIED: a token that does
     * not say what it is cleared for gets the least access, never the most.
     */
    public static List<String> allowedClearances(String clearance) {
        int rank = clearanceRank(clearance);
        return CLEARANCE_ORDER.stream().filter(level -> CLEARANCE_RANK.get(level) <= rank).toList();
    }

    // ------------------------------------------------------------------
    // Delegated account administration
    // ------------------------------------------------------------------

    /**
     * Whether an administrator cleared to {@code actorClearance} may hand out
     * {@code targetClearance}.
     *
     * <p><strong>Nobody grants access above their own level.</strong> This holds for
     * every actor in the system, the system administrator included — an administrator
     * cleared to SECRET cannot mint a TOP_SECRET account, because doing so would let
     * them read TOP_SECRET material through an account they had just created and whose
     * password they had just chosen. The clearance ladder would otherwise be climbable
     * by anyone standing next to it.
     *
     * <p>Equal is allowed. A commander enrolling their own deputy at their own level is
     * the ordinary case, and forbidding it would make the ceiling unusable without
     * making it safer: the actor already holds that access.
     *
     * <p>Unknown clearance on either side ranks as UNCLASSIFIED, so an actor whose token
     * does not say what they are cleared for can grant nothing above UNCLASSIFIED.
     */
    public static boolean canGrantClearance(String actorClearance, String targetClearance) {
        return clearanceRank(targetClearance) <= clearanceRank(actorClearance);
    }

    /**
     * The clearances {@code actorClearance} may hand out — the list an administrator is
     * offered, so the UI cannot present a level the server will refuse.
     */
    public static List<String> grantableClearances(String actorClearance) {
        return allowedClearances(actorClearance);
    }

    /**
     * Roles a delegated institution leader may never create, whatever their clearance.
     *
     * <p>Delegation hands out the ability to enrol members of one service. It must not
     * become a route into the administration console: a leader who could mint a
     * {@code SYSTEM_ADMIN} would hold every administrative permission a moment later,
     * and the institution scoping that defines delegation would be gone. {@code
     * SIEM_ANALYST} is here for the same reason at one remove — it carries estate-wide
     * {@code audit:read} and {@code siem:manage}, which reach beyond the one institution
     * the delegate is trusted with.
     */
    public static final Set<String> DELEGATION_FORBIDDEN_ROLES =
            Set.of("SYSTEM_ADMIN", "SIEM_ANALYST");

    /**
     * Institutions whose leaders can be granted account administration.
     *
     * <p>The five services that command their own personnel. Mirrors the seed in
     * {@code institution_delegation_migration.sql}; a value here with no row there is a
     * delegation that can never be switched on.
     */
    public static final List<String> DELEGATABLE_INSTITUTIONS =
            List.of("NISS", "RNP", "RIB", "RDF", "RCS");

    // ------------------------------------------------------------------
    // Role helpers
    // ------------------------------------------------------------------

    public static boolean hasPermission(String role, String permission) {
        Set<String> granted = PERMISSIONS.get(role);
        return granted != null && granted.contains(permission);
    }

    public static String institutionForRole(String role) {
        if (role == null) {
            return "SYSTEM";
        }
        if (role.startsWith("NISS") || role.equals("SIEM_ANALYST") || role.equals("SYSTEM_ADMIN")) {
            return "NISS";
        }
        if (role.startsWith("RNP")) {
            return "RNP";
        }
        if (role.startsWith("RIB")) {
            return "RIB";
        }
        if (role.startsWith("RDF")) {
            return "RDF";
        }
        if (role.startsWith("RCS")) {
            return "RCS";
        }
        if (role.equals("VILLAGE_LEADER")) {
            return "VILLAGE_LEADER";
        }
        // The institution_type enum already carried INTERNATIONAL — foreign-origin
        // records are owned by it rather than by any Rwandan service.
        if (role.equals("INTERPOL_OFFICER")) {
            return "INTERNATIONAL";
        }
        return "SYSTEM";
    }

    public static String dashboardRouteForRole(String role) {
        if (role == null) {
            return "/login";
        }
        if (role.equals("SYSTEM_ADMIN")) {
            return "/admin";
        }
        if (role.startsWith("NISS") || role.equals("SIEM_ANALYST")) {
            return "/niss";
        }
        if (role.startsWith("RNP")) {
            return "/rnp";
        }
        if (role.startsWith("RIB")) {
            return "/rib";
        }
        if (role.startsWith("RDF")) {
            return "/rdf";
        }
        if (role.startsWith("RCS")) {
            return "/rcs";
        }
        if (role.equals("VILLAGE_LEADER")) {
            return "/patrol";
        }
        if (role.equals("INTERPOL_OFFICER")) {
            return "/interpol";
        }
        return "/login";
    }

    /** Every permission string referenced by the matrix, for documentation and tests. */
    public static Set<String> allPermissions() {
        return PERMISSIONS.values().stream()
                .flatMap(Set::stream)
                .collect(java.util.stream.Collectors.toUnmodifiableSet());
    }

    /** Roles exempt from administrative lockdowns, so a lockdown can always be lifted. */
    public static final List<String> LOCKDOWN_EXEMPT_ROLES =
            Arrays.asList("NISS_DIRECTOR", "NISS_OFFICER", "SIEM_ANALYST", "SYSTEM_ADMIN");
}
