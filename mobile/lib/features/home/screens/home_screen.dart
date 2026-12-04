/// What this officer can do, and nothing they cannot.
///
/// One screen for all fifteen roles, with every tile gated on the permission
/// behind it. This replaces the six institution dashboards the earlier app had:
/// those dispatched on a role prefix (`role.startsWith('RNP')`), which is a
/// different question from "may this person do this". An RNP patrol officer and
/// an RNP commander share a prefix and share almost none of their permissions.
///
/// A tile is offered only when its permission is held, so an officer never taps
/// something that can only 403. The server still enforces every call.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/auth/auth_provider.dart';
import '../../../core/i18n/strings.dart';
import '../../../core/theme/ims_theme.dart';

class _Tile {
  final IconData icon;
  final String label;
  final String? subtitle;
  final String route;

  /// The tile appears when the officer holds ANY of these. Empty means always.
  final List<String> anyOf;

  const _Tile({
    required this.icon,
    required this.label,
    required this.route,
    required this.anyOf,
    this.subtitle,
  });
}

class HomeScreen extends ConsumerWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authControllerProvider);
    final t = ref.watch(stringsProvider);

    final tiles = <_Tile>[
      // Identity needs nid:scan, not result_only — it returns a name, which is
      // exactly what result_only exists to withhold.
      _Tile(
        icon: Icons.badge_outlined,
        label: t.identityVerification,
        subtitle: t.identityVerificationSubtitle,
        route: '/identity',
        anyOf: const ['nid:scan'],
      ),
      // Clearance answers a different question and village leaders DO reach it,
      // at result-only level.
      _Tile(
        icon: Icons.verified_user_outlined,
        label: t.clearanceCheck,
        subtitle: t.clearanceCheckSubtitle,
        route: '/clearance',
        anyOf: const ['nid:scan', 'nid:scan:result_only'],
      ),
      _Tile(
        icon: Icons.folder_shared_outlined,
        label: t.suspects,
        route: '/suspects',
        anyOf: const ['suspects:read'],
      ),
      _Tile(
        icon: Icons.notifications_active_outlined,
        label: t.alerts,
        route: '/alerts',
        anyOf: const ['alerts:read'],
      ),
      _Tile(
        icon: Icons.groups_outlined,
        label: t.communityScreening,
        route: '/community',
        anyOf: const [
          'intel:report',
          'nid:scan:result_only',
          'village_register:read',
          'community_threat:read',
        ],
      ),
      _Tile(
        icon: Icons.edit_note_outlined,
        label: t.communityReport,
        route: '/community/report',
        anyOf: const ['intel:report'],
      ),
    ];

    final available =
        tiles.where((tile) => auth.canAny(tile.anyOf)).toList(growable: false);

    // Body only: AppShell supplies the Scaffold, the top bar (settings left,
    // profile right) and the bottom navigation.
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
          const _OfficerCard(),
          const SizedBox(height: 20),
          Text(
            t.quickActions.toUpperCase(),
            style: TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w700,
              letterSpacing: 0.8,
              color: Theme.of(context).colorScheme.onSurfaceVariant,
            ),
          ),
          const SizedBox(height: 12),
          if (available.isEmpty)
            Card(
              child: Padding(
                padding: const EdgeInsets.all(20),
                child: Row(
                  children: [
                    const Icon(Icons.info_outline),
                    const SizedBox(width: 12),
                    Expanded(child: Text(t.noActionsAvailable)),
                  ],
                ),
              ),
            )
          else
            GridView.count(
              crossAxisCount: 2,
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              crossAxisSpacing: 12,
              mainAxisSpacing: 12,
              childAspectRatio: 1.05,
              children: [
                for (final tile in available)
                  _ActionTile(tile: tile),
              ],
            ),
      ],
    );
  }
}

class _OfficerCard extends ConsumerWidget {
  const _OfficerCard();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authControllerProvider);
    final session = auth.session;
    if (session == null) return const SizedBox.shrink();

    final accent = ImsColors.accentFor(auth.institution);

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Row(
          children: [
            CircleAvatar(
              radius: 24,
              backgroundColor: accent,
              child: Text(
                _initials(session.fullName, session.badgeNumber),
                style: const TextStyle(
                    color: Colors.white, fontWeight: FontWeight.w700),
              ),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    session.fullName.isEmpty
                        ? session.badgeNumber
                        : session.fullName,
                    style: const TextStyle(
                        fontSize: 16, fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    '${session.badgeNumber} · ${_humanRole(session.role)}',
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                  const SizedBox(height: 6),
                  // Clearance is shown because it silently determines what the
                  // register will and will not return. An officer who does not
                  // know their own level reads a withheld record as an absent one.
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                    decoration: BoxDecoration(
                      color: accent.withValues(alpha: 0.12),
                      borderRadius: BorderRadius.circular(4),
                    ),
                    child: Text(
                      session.clearanceLevel.replaceAll('_', ' '),
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        letterSpacing: 0.5,
                        color: accent,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  static String _initials(String fullName, String badge) {
    final parts =
        fullName.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
    if (parts.isEmpty) return badge.isEmpty ? '?' : badge[0];
    if (parts.length == 1) return parts[0][0].toUpperCase();
    return (parts[0][0] + parts.last[0]).toUpperCase();
  }

  static String _humanRole(String role) => role
      .split('_')
      .map((w) => w.isEmpty ? w : w[0] + w.substring(1).toLowerCase())
      .join(' ');
}

class _ActionTile extends StatelessWidget {
  final _Tile tile;
  const _ActionTile({required this.tile});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        // `go`, not `push`: for a tile whose route is a shell branch this
        // switches tab (and lights up the bottom bar) instead of stacking a
        // second copy of the section on top of Home.
        onTap: () => context.go(tile.route),
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Icon(tile.icon, size: 30, color: scheme.primary),
              const SizedBox(height: 12),
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    tile.label,
                    style: const TextStyle(
                        fontSize: 15, fontWeight: FontWeight.w600),
                  ),
                  if (tile.subtitle != null) ...[
                    const SizedBox(height: 3),
                    Text(
                      tile.subtitle!,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ],
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
