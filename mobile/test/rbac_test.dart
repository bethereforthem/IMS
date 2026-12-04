/// The permission matrix.
///
/// The matrix itself is generated from `Rbac.java`, so these tests do not
/// re-assert its contents line by line — that would just be the generator's
/// output typed twice. They assert the *properties* the matrix exists to
/// guarantee, which is what a regeneration could silently break.
library;

import 'package:flutter_test/flutter_test.dart';
import 'package:ims_mobile/core/rbac/permissions.g.dart';
import 'package:ims_mobile/core/rbac/rbac.dart';

void main() {
  group('matrix integrity', () {
    test('every role in the backend matrix is present', () {
      // 15 roles as of the Rbac.java this was generated from. A drop is far more
      // likely to be a parser regression than a deliberate deletion.
      expect(kPermissions.length, greaterThanOrEqualTo(15));
      for (final role in const [
        'NISS_DIRECTOR', 'NISS_OFFICER',
        'RNP_COMMANDER', 'RNP_DETECTIVE', 'RNP_PATROL',
        'RIB_INVESTIGATOR', 'RIB_ANALYST',
        'RDF_COMMANDER', 'RDF_BORDER_OFFICER',
        'RCS_SUPERINTENDENT', 'RCS_OFFICER',
        'VILLAGE_LEADER', 'INTERPOL_OFFICER',
        'SIEM_ANALYST', 'SYSTEM_ADMIN',
      ]) {
        expect(kPermissions.containsKey(role), isTrue, reason: '$role missing');
      }
    });

    test('no role has an empty permission set', () {
      // An empty set means the generator stripped a comment badly and ate the
      // strings with it.
      for (final entry in kPermissions.entries) {
        expect(entry.value, isNotEmpty, reason: '${entry.key} has none');
      }
    });

    test('no permission string carries comment or whitespace debris', () {
      for (final entry in kPermissions.entries) {
        for (final permission in entry.value) {
          expect(permission.trim(), permission);
          expect(permission, isNot(contains('//')));
          expect(permission, isNot(contains('\n')));
          expect(permission, matches(RegExp(r'^[a-z_]+(:[a-z_]+)*$')),
              reason: '${entry.key} → "$permission"');
        }
      }
    });
  });

  group('an unknown role gets nothing', () {
    test('permissions default to empty, never to a default set', () {
      expect(permissionsForRole('NOT_A_ROLE'), isEmpty);
      expect(permissionsForRole(null), isEmpty);
      expect(roleHasPermission(null, 'suspects:read'), isFalse);
    });

    test('unknown clearance falls back to UNCLASSIFIED, never to the most', () {
      expect(clearanceRank(null), 0);
      expect(clearanceRank('MADE_UP'), 0);
      expect(allowedClearances(null), ['UNCLASSIFIED']);
    });
  });

  group('clearance', () {
    test('ranks ascending and permits everything at or below', () {
      expect(allowedClearances('TOP_SECRET').length, 4);
      expect(allowedClearances('SECRET'),
          ['UNCLASSIFIED', 'CONFIDENTIAL', 'SECRET']);
      expect(allowedClearances('UNCLASSIFIED'), ['UNCLASSIFIED']);
    });

    test('a record above the holder is unreadable', () {
      expect(canReadClassification('CONFIDENTIAL', 'TOP_SECRET'), isFalse);
      expect(canReadClassification('TOP_SECRET', 'CONFIDENTIAL'), isTrue);
      // A record with no stated classification is treated as UNCLASSIFIED.
      expect(canReadClassification('UNCLASSIFIED', null), isTrue);
    });
  });

  group('VILLAGE_LEADER restraint', () {
    // These are not style preferences. Each one, if granted, turns the community
    // screening endpoint into a registry oracle or leaks other institutions' data.
    final village = permissionsForRole('VILLAGE_LEADER');

    test('holds result-only, never the identity-returning scan', () {
      expect(village, contains('nid:scan:result_only'));
      expect(village, isNot(contains('nid:scan')));
    });

    test('does NOT hold source_attribution:read', () {
      // The global intel feed has no institution scoping, so this would leak
      // every institution's events to every village leader.
      expect(village, isNot(contains('source_attribution:read')));
    });

    test('holds none of the national register read permissions', () {
      for (final permission in const [
        'suspects:read',
        'cases:read',
        'desertion:read',
        'transit:read',
        'convocation:read',
        'community_threat:read',
        'corrections:read',
      ]) {
        expect(village, isNot(contains(permission)),
            reason: '$permission would make the register enumerable');
      }
    });

    test('village_register:read is the one addition', () {
      expect(village, contains('village_register:read'));
      expect(village, contains('intel:report'));
    });
  });

  group('roles that read alerts but cannot acknowledge them', () {
    // A real combination. The UI must gate the acknowledge button on
    // alerts:acknowledge, not on alerts:read.
    test('RCS_OFFICER, RNP_PATROL and RDF_BORDER_OFFICER are read-only', () {
      for (final role in const [
        'RCS_OFFICER',
        'RNP_PATROL',
        'RDF_BORDER_OFFICER',
      ]) {
        final perms = permissionsForRole(role);
        expect(perms, contains('alerts:read'), reason: role);
        expect(perms, isNot(contains('alerts:acknowledge')), reason: role);
      }
    });
  });

  group('institution resolution', () {
    test('maps by role prefix, with the documented exceptions', () {
      expect(institutionForRole('NISS_DIRECTOR'), Institution.niss);
      expect(institutionForRole('RNP_PATROL'), Institution.rnp);
      expect(institutionForRole('RIB_ANALYST'), Institution.rib);
      expect(institutionForRole('RDF_COMMANDER'), Institution.rdf);
      expect(institutionForRole('RCS_OFFICER'), Institution.rcs);
      expect(institutionForRole('VILLAGE_LEADER'), Institution.villageLeader);
      // SIEM_ANALYST and SYSTEM_ADMIN sit under NISS; INTERPOL under
      // INTERNATIONAL, which the institution_type enum already carried.
      expect(institutionForRole('SIEM_ANALYST'), Institution.niss);
      expect(institutionForRole('SYSTEM_ADMIN'), Institution.niss);
      expect(institutionForRole('INTERPOL_OFFICER'), Institution.international);
      expect(institutionForRole(null), Institution.system);
    });
  });

  group('mobile surface gate', () {
    test('SYSTEM_ADMIN gets in on alerts:read alone', () {
      // Easy to assume otherwise: its admin:* permissions have no mobile screen.
      // But it holds alerts:read, so it lands on a real home screen with one
      // tile. Refusing it would be a restriction the server's matrix does not
      // make. Asserted explicitly so a future tightening is a deliberate choice.
      expect(permissionsForRole('SYSTEM_ADMIN'), contains('alerts:read'));
      expect(roleHasMobileSurface('SYSTEM_ADMIN'), isTrue);
    });

    test('every operational role has something to do', () {
      for (final role in const [
        'NISS_DIRECTOR', 'NISS_OFFICER',
        'RNP_COMMANDER', 'RNP_DETECTIVE', 'RNP_PATROL',
        'RIB_INVESTIGATOR', 'RIB_ANALYST',
        'RDF_COMMANDER', 'RDF_BORDER_OFFICER',
        'RCS_SUPERINTENDENT', 'RCS_OFFICER',
        'VILLAGE_LEADER', 'INTERPOL_OFFICER',
      ]) {
        expect(roleHasMobileSurface(role), isTrue, reason: role);
      }
    });

    test('an unknown role has no surface', () {
      expect(roleHasMobileSurface('NOT_A_ROLE'), isFalse);
    });
  });
}
