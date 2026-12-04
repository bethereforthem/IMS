/// The persistent frame: a bottom navigation bar, settings on the left of the
/// top bar and the officer's profile on the right.
///
/// **Every destination is permission-gated.** The router declares all branches
/// unconditionally — `StatefulShellRoute` needs a fixed branch list, and
/// rebuilding the router when the signed-in role changes would throw away the
/// navigation stack. So the bar filters at render time and maps the visible
/// index onto the real branch index. A role that cannot use a section never sees
/// its tab, and the route guard still bounces a deep link.
///
/// The bar is capped at five destinations because that is where Material's
/// navigation bar stops being readable one-handed. Nothing becomes unreachable:
/// the Home screen lists **every** service the officer holds a permission for,
/// so the bar is a shortcut to the most-used ones, not the only way in.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/auth/auth_provider.dart';
import '../../core/i18n/strings.dart';
import '../../core/theme/ims_theme.dart';
import 'ims_scaffold.dart';

/// A bottom-bar destination, and the branch it selects.
class ShellDestination {
  final int branchIndex;
  final IconData icon;
  final IconData selectedIcon;
  final String Function(ImsStrings) label;

  /// Shown when the officer holds ANY of these. Empty means always.
  final List<String> anyOf;

  const ShellDestination({
    required this.branchIndex,
    required this.icon,
    required this.selectedIcon,
    required this.label,
    required this.anyOf,
  });
}

/// Branch order here MUST match the order of branches in the router.
///
/// Listed in priority order: when a role holds more than the bar can show, the
/// later ones drop off the bar and stay reachable from Home.
const List<ShellDestination> kShellDestinations = [
  ShellDestination(
    branchIndex: 0,
    icon: Icons.home_outlined,
    selectedIcon: Icons.home,
    label: _homeLabel,
    anyOf: [],
  ),
  ShellDestination(
    branchIndex: 1,
    icon: Icons.badge_outlined,
    selectedIcon: Icons.badge,
    label: _verifyLabel,
    anyOf: ['nid:scan'],
  ),
  ShellDestination(
    branchIndex: 2,
    icon: Icons.verified_user_outlined,
    selectedIcon: Icons.verified_user,
    label: _checkLabel,
    anyOf: ['nid:scan', 'nid:scan:result_only'],
  ),
  ShellDestination(
    branchIndex: 3,
    icon: Icons.notifications_outlined,
    selectedIcon: Icons.notifications,
    label: _alertsLabel,
    anyOf: ['alerts:read'],
  ),
  ShellDestination(
    branchIndex: 4,
    icon: Icons.folder_shared_outlined,
    selectedIcon: Icons.folder_shared,
    label: _registerLabel,
    anyOf: ['suspects:read'],
  ),
  ShellDestination(
    branchIndex: 5,
    icon: Icons.groups_outlined,
    selectedIcon: Icons.groups,
    label: _communityLabel,
    anyOf: [
      'intel:report',
      'nid:scan:result_only',
      'village_register:read',
      'community_threat:read',
    ],
  ),
];

// Top-level functions because a const list cannot hold closures.
String _homeLabel(ImsStrings t) => t.home;
String _verifyLabel(ImsStrings t) => t.verify;
String _checkLabel(ImsStrings t) => t.clearanceCheck;
String _alertsLabel(ImsStrings t) => t.alerts;
String _registerLabel(ImsStrings t) => t.suspects;
String _communityLabel(ImsStrings t) => t.communityReport;

/// How many destinations fit before the bar stops being usable one-handed.
const int kMaxShellDestinations = 5;

class AppShell extends ConsumerWidget {
  final StatefulNavigationShell navigationShell;

  const AppShell({super.key, required this.navigationShell});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authControllerProvider);
    final t = ref.watch(stringsProvider);

    final visible = kShellDestinations
        .where((d) => d.anyOf.isEmpty || auth.canAny(d.anyOf))
        .take(kMaxShellDestinations)
        .toList(growable: false);

    // The shell's current branch may not be on the bar (reached from a Home
    // tile). Selecting nothing is wrong — NavigationBar requires a valid index —
    // so fall back to Home, which is always present and always branch 0.
    final selected = visible.indexWhere(
      (d) => d.branchIndex == navigationShell.currentIndex,
    );

    final title = _titleFor(navigationShell.currentIndex, t);

    return Scaffold(
      appBar: AppBar(
        // Settings on the LEFT. automaticallyImplyLeading is off so the shell's
        // own leading is never replaced by a back arrow — tab roots have nothing
        // to go back to.
        automaticallyImplyLeading: false,
        leading: IconButton(
          tooltip: t.settings,
          icon: const Icon(Icons.settings_outlined),
          onPressed: () => context.push('/settings'),
        ),
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(title),
            if (auth.isSignedIn)
              Text(
                institutionLabel(auth.institution),
                style: const TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w400,
                  color: Colors.white70,
                ),
                overflow: TextOverflow.ellipsis,
              ),
          ],
        ),
        // Profile on the RIGHT.
        actions: const [_ProfileButton()],
      ),
      body: navigationShell,
      bottomNavigationBar: visible.length < 2
          // One destination is not a navigation bar, it is a decoration.
          ? null
          : NavigationBar(
              selectedIndex: selected < 0 ? 0 : selected,
              onDestinationSelected: (i) => navigationShell.goBranch(
                visible[i].branchIndex,
                // Tapping the tab you are already on returns to its root, which
                // is what every platform's tab bar does.
                initialLocation:
                    visible[i].branchIndex == navigationShell.currentIndex,
              ),
              destinations: [
                for (final d in visible)
                  NavigationDestination(
                    icon: Icon(d.icon),
                    selectedIcon: Icon(d.selectedIcon),
                    label: d.label(t),
                  ),
              ],
            ),
    );
  }

  String _titleFor(int branch, ImsStrings t) => switch (branch) {
        0 => t.appName,
        1 => t.identityVerification,
        2 => t.clearanceCheck,
        3 => t.alerts,
        4 => t.suspects,
        5 => t.communityScreening,
        _ => t.appName,
      };
}

/// The officer, top right. Their initials rather than a generic person glyph —
/// on a shared handset it is the fastest way to see who the app currently
/// believes you are, which matters when every action is audited to that badge.
class _ProfileButton extends ConsumerWidget {
  const _ProfileButton();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authControllerProvider);
    final session = auth.session;
    final t = ref.watch(stringsProvider);

    return Padding(
      padding: const EdgeInsets.only(right: 8),
      child: IconButton(
        tooltip: session?.fullName.isNotEmpty == true
            ? session!.fullName
            : t.settings,
        onPressed: () => context.push('/profile'),
        icon: CircleAvatar(
          radius: 15,
          backgroundColor: Colors.white24,
          child: Text(
            initialsFor(session?.fullName ?? '', session?.badgeNumber ?? ''),
            style: const TextStyle(
              color: Colors.white,
              fontSize: 12,
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
      ),
    );
  }
}

/// Initials from a full name, falling back to the badge.
String initialsFor(String fullName, String badge) {
  final parts =
      fullName.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
  if (parts.isEmpty) return badge.isEmpty ? '?' : badge[0].toUpperCase();
  if (parts.length == 1) return parts[0][0].toUpperCase();
  return (parts[0][0] + parts.last[0]).toUpperCase();
}

/// Institution accent, for screens that want to tint against it.
Color accentOf(WidgetRef ref) =>
    ImsColors.accentFor(ref.watch(authControllerProvider).institution);
