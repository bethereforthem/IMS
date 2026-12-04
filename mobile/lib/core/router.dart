/// Routes, and the guards on them.
///
/// The signed-in area is a `StatefulShellRoute` — six branches, each keeping its
/// own navigation stack, wrapped by [AppShell] which supplies the bottom bar,
/// settings on the left of the top bar and the profile on the right. Branch
/// order here MUST match `kShellDestinations` in `app_shell.dart`; the bar maps
/// its visible index onto these indices.
///
/// **All six branches are declared unconditionally.** A shell route needs a
/// fixed branch list, and rebuilding the router when the role changes would
/// discard every navigation stack. Permission filtering happens twice instead:
/// the bar only renders destinations the officer holds, and each branch's root
/// carries a redirect so a deep link into a forbidden section bounces home.
///
/// **Guards here prevent dead ends, they do not enforce access.** Every endpoint
/// is enforced server-side by `@PreAuthorize`. What a guard buys is that an
/// officer is never handed a screen that can only 403.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../features/alerts/screens/alerts_screen.dart';
import '../features/auth/screens/login_screen.dart';
import '../features/auth/screens/server_setup_screen.dart';
import '../features/clearance/screens/clearance_check_screen.dart';
import '../features/home/screens/home_screen.dart';
import '../features/identity/data/identity_models.dart' show ScanKind;
import '../features/identity/screens/document_scan_screen.dart';
import '../features/identity/screens/face_scan_screen.dart';
import '../features/identity/screens/identity_hub_screen.dart';
import '../features/identity/screens/identity_manual_screen.dart';
import '../features/identity/screens/identity_search_screen.dart';
import '../features/patrol/screens/community_report_screen.dart';
import '../features/patrol/screens/community_screening_screen.dart';
import '../features/patrol/screens/my_reports_screen.dart';
import '../features/profile/screens/profile_screen.dart';
import '../features/settings/screens/settings_screen.dart';
import '../features/suspects/screens/suspect_detail_screen.dart';
import '../features/suspects/screens/suspects_screen.dart';
import '../shared/widgets/app_shell.dart';
import 'auth/auth_provider.dart';
import 'config/app_config.dart';
import 'i18n/strings.dart';
import 'rbac/rbac.dart';

/// Bridges Riverpod auth state to GoRouter without rebuilding the router — a new
/// GoRouter on every auth change loses the navigation stack.
class _AuthListenable extends ChangeNotifier {
  _AuthListenable(Ref ref) {
    ref.listen<AuthState>(authControllerProvider, (_, __) => notifyListeners());
  }
}

final _rootKey = GlobalKey<NavigatorState>();

final routerProvider = Provider<GoRouter>((ref) {
  final listenable = _AuthListenable(ref);
  ref.onDispose(listenable.dispose);

  /// Bounce a section the role cannot use back to Home.
  String? gate(List<String> anyOf) {
    final auth = ref.read(authControllerProvider);
    return auth.canAny(anyOf) ? null : kHomeRoute;
  }

  return GoRouter(
    navigatorKey: _rootKey,
    initialLocation: kHomeRoute,
    refreshListenable: listenable,
    redirect: (context, state) {
      final auth = ref.read(authControllerProvider);
      final loc = state.matchedLocation;

      // Nothing is decidable until the stored session has been read.
      if (auth.restoring) return null;

      // Without a server address every other screen fails as a timeout. Ask
      // first; the failure otherwise looks identical to an outage.
      final configured = ref.read(apiBaseUrlProvider).isNotEmpty;
      if (!configured) return loc == '/server' ? null : '/server';
      if (loc == '/server') return auth.isSignedIn ? kHomeRoute : '/login';

      final onLogin = loc == '/login';
      if (!auth.isSignedIn) return onLogin ? null : '/login';
      if (onLogin) return kHomeRoute;

      return null;
    },
    routes: [
      GoRoute(path: '/server', builder: (c, s) => const ServerSetupScreen()),
      GoRoute(path: '/login', builder: (c, s) => const LoginScreen()),

      // Pushed over the shell, so the bottom bar is hidden while they are open.
      GoRoute(path: '/settings', builder: (c, s) => const SettingsScreen()),
      GoRoute(path: '/profile', builder: (c, s) => const ProfileScreen()),

      StatefulShellRoute.indexedStack(
        builder: (context, state, navigationShell) =>
            AppShell(navigationShell: navigationShell),
        branches: [
          // 0 — Home. Always available; lists every service the officer holds a
          // permission for, including any that did not fit on the bar.
          StatefulShellBranch(
            routes: [
              GoRoute(path: kHomeRoute, builder: (c, s) => const HomeScreen()),
            ],
          ),

          // 1 — Identity verification. nid:scan, NOT result_only: this returns a
          // name, which is exactly what result_only exists to withhold.
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/identity',
                redirect: (c, s) => gate(const ['nid:scan']),
                builder: (c, s) => const IdentityHubScreen(),
                routes: [
                  GoRoute(
                    parentNavigatorKey: _rootKey,
                    path: 'scan-id',
                    builder: (c, s) =>
                        const DocumentScanScreen(kind: ScanKind.nationalId),
                  ),
                  GoRoute(
                    parentNavigatorKey: _rootKey,
                    path: 'scan-passport',
                    builder: (c, s) =>
                        const DocumentScanScreen(kind: ScanKind.passport),
                  ),
                  GoRoute(
                      parentNavigatorKey: _rootKey,
                      path: 'manual',
                      builder: (c, s) => const IdentityManualScreen()),
                  GoRoute(
                      parentNavigatorKey: _rootKey,
                      path: 'face', builder: (c, s) => const FaceScanScreen()),
                  GoRoute(
                    parentNavigatorKey: _rootKey,
                    path: 'name',
                    builder: (c, s) =>
                        const IdentitySearchScreen(mode: SearchMode.name),
                  ),
                  GoRoute(
                    parentNavigatorKey: _rootKey,
                    path: 'phone',
                    builder: (c, s) =>
                        const IdentitySearchScreen(mode: SearchMode.phone),
                  ),
                ],
              ),
            ],
          ),

          // 2 — Clearance check. A different question from identity, and village
          // leaders DO reach it, at result-only disclosure.
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/clearance',
                redirect: (c, s) =>
                    gate(const ['nid:scan', 'nid:scan:result_only']),
                builder: (c, s) => const ClearanceCheckScreen(),
              ),
            ],
          ),

          // 3 — Alerts.
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/alerts',
                redirect: (c, s) => gate(const ['alerts:read']),
                builder: (c, s) => const AlertsScreen(),
              ),
            ],
          ),

          // 4 — Register.
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/suspects',
                redirect: (c, s) => gate(const ['suspects:read']),
                builder: (c, s) => const SuspectsScreen(),
                routes: [
                  GoRoute(
                    parentNavigatorKey: _rootKey,
                    path: ':id',
                    builder: (c, s) =>
                        SuspectDetailScreen(suspectId: s.pathParameters['id']!),
                  ),
                ],
              ),
            ],
          ),

          // 5 — Community channel.
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/community',
                redirect: (c, s) => gate(const [
                  'intel:report',
                  'nid:scan:result_only',
                  'village_register:read',
                  'community_threat:read',
                ]),
                builder: (c, s) => const CommunityScreeningScreen(),
                routes: [
                  GoRoute(
                    parentNavigatorKey: _rootKey,
                    path: 'report',
                    redirect: (c, s) => gate(const ['intel:report']),
                    builder: (c, s) => const CommunityReportScreen(),
                  ),
                  GoRoute(
                    parentNavigatorKey: _rootKey,
                    path: 'my-reports',
                    redirect: (c, s) => gate(const ['intel:report']),
                    builder: (c, s) => const MyReportsScreen(),
                  ),
                ],
              ),
            ],
          ),
        ],
      ),
    ],
    errorBuilder: (context, state) => const _RouteNotFound(),
  );
});

class _RouteNotFound extends ConsumerWidget {
  const _RouteNotFound();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);
    return Scaffold(
      appBar: AppBar(title: Text(t.appName)),
      body: Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.error_outline, size: 48),
              const SizedBox(height: 16),
              Text(t.featureUnavailable,
                  style: Theme.of(context).textTheme.titleMedium),
              const SizedBox(height: 24),
              FilledButton(
                onPressed: () => context.go(kHomeRoute),
                child: Text(t.home),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
