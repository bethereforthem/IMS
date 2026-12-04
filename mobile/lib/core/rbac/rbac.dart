/// Role-based access helpers.
///
/// The matrix itself is generated from the backend — see [permissions.g.dart]
/// and `tool/gen_rbac.js`. This file holds only the logic around it, which is
/// small enough to keep in step by hand.
///
/// **These helpers gate navigation, not access.** Everything here answers "should
/// the app offer this screen", so an officer is never shown a control that 403s.
/// The server enforces the real thing. Where the two disagree the server wins.
library;

import 'permissions.g.dart';

/// The institutions that own records. Mirrors the `institution_type` Postgres enum.
enum Institution { niss, rnp, rib, rdf, rcs, villageLeader, international, system }

extension InstitutionCode on Institution {
  String get code => switch (this) {
        Institution.niss => 'NISS',
        Institution.rnp => 'RNP',
        Institution.rib => 'RIB',
        Institution.rdf => 'RDF',
        Institution.rcs => 'RCS',
        Institution.villageLeader => 'VILLAGE_LEADER',
        Institution.international => 'INTERNATIONAL',
        Institution.system => 'SYSTEM',
      };
}

/// Resolve an institution from its enum code, defaulting to [Institution.system].
Institution institutionFromCode(String? code) => switch (code) {
      'NISS' => Institution.niss,
      'RNP' => Institution.rnp,
      'RIB' => Institution.rib,
      'RDF' => Institution.rdf,
      'RCS' => Institution.rcs,
      'VILLAGE_LEADER' => Institution.villageLeader,
      'INTERNATIONAL' => Institution.international,
      _ => Institution.system,
    };

/// Every permission a role holds. Unknown roles hold none — a token that does
/// not say what it is gets the least access, never the most.
Set<String> permissionsForRole(String? role) =>
    kPermissions[role] ?? const <String>{};

bool roleHasPermission(String? role, String permission) =>
    permissionsForRole(role).contains(permission);

/// Numeric rank of a clearance; unknown or absent falls back to UNCLASSIFIED.
int clearanceRank(String? clearance) => kClearanceRank[clearance] ?? 0;

/// The classifications a holder of [clearance] may read.
List<String> allowedClearances(String? clearance) {
  final rank = clearanceRank(clearance);
  return kClearanceOrder.where((l) => kClearanceRank[l]! <= rank).toList();
}

/// Whether a record classified [recordLevel] is readable at [clearance].
bool canReadClassification(String? clearance, String? recordLevel) =>
    clearanceRank(recordLevel) <= clearanceRank(clearance);

/// Which institution a role belongs to. Mirrors `Rbac.institutionForRole`.
Institution institutionForRole(String? role) {
  if (role == null) return Institution.system;
  if (role.startsWith('NISS') || role == 'SIEM_ANALYST' || role == 'SYSTEM_ADMIN') {
    return Institution.niss;
  }
  if (role.startsWith('RNP')) return Institution.rnp;
  if (role.startsWith('RIB')) return Institution.rib;
  if (role.startsWith('RDF')) return Institution.rdf;
  if (role.startsWith('RCS')) return Institution.rcs;
  if (role == 'VILLAGE_LEADER') return Institution.villageLeader;
  // The institution_type enum already carried INTERNATIONAL — foreign-origin
  // records are owned by it rather than by any Rwandan service.
  if (role == 'INTERPOL_OFFICER') return Institution.international;
  return Institution.system;
}

/// The home route for a role.
///
/// Deliberately NOT a copy of the web's `dashboardRouteForRole`. The web sends
/// SYSTEM_ADMIN to `/admin` and everyone else to a per-institution path; the app
/// has one shell whose contents are permission-gated, so every role lands on
/// `/home` and sees a different set of tiles. Encoding the institution in the URL
/// would mean 8 near-identical route trees to keep in step.
const String kHomeRoute = '/home';

/// Whether a role may sign in to the mobile app at all.
///
/// The bar is deliberately low: does this role hold a permission that unlocks at
/// least one screen. Anything more would be the app inventing access rules the
/// server's matrix does not have.
///
/// SYSTEM_ADMIN passes, which is worth stating because it is easy to assume
/// otherwise. Its admin:* permissions have no mobile screen, but it also holds
/// `alerts:read` — so it lands on a real, if thin, home screen with the Alerts
/// tile on it. Turning it away would be an arbitrary restriction; the only roles
/// refused here are ones that genuinely have nothing to open.
bool roleHasMobileSurface(String? role) {
  final perms = permissionsForRole(role);
  if (perms.isEmpty) return false;
  return perms.any(kMobileCapablePermissions.contains);
}

/// Permissions that unlock at least one mobile screen. Keep in step with
/// the tiles in `features/home`.
const Set<String> kMobileCapablePermissions = <String>{
  'nid:scan',
  'nid:scan:result_only',
  'suspects:read',
  'alerts:read',
  'cases:read',
  'corrections:read',
  'border:verify',
  'field_reports:write',
  'intel:report',
  'village_register:read',
  'desertion:read',
  'transit:read',
  'convocation:read',
  'community_threat:read',
};
