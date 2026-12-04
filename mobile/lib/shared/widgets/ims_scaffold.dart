/// The frame every signed-in screen sits in.
///
/// Carries the two things an officer needs to see without asking: which
/// institution they are acting for, and whether the device is currently able to
/// reach the register. The second one matters because a queued capture and a
/// submitted one look identical otherwise.
library;

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/auth/auth_provider.dart';
import '../../core/i18n/strings.dart';
import '../../core/rbac/rbac.dart';

/// Whether the device has any network at all.
///
/// Note what this does NOT tell you: that the backend is reachable. A handset on
/// a Wi-Fi network with no route to the server reports connected. It is used only
/// to explain a failure after the fact, never to decide whether to try.
final connectivityProvider = StreamProvider<bool>((ref) async* {
  final connectivity = Connectivity();
  yield (await connectivity.checkConnectivity())
      .any((r) => r != ConnectivityResult.none);
  yield* connectivity.onConnectivityChanged
      .map((results) => results.any((r) => r != ConnectivityResult.none));
});

class ImsScaffold extends ConsumerWidget {
  final String title;
  final Widget body;
  final List<Widget>? actions;
  final Widget? floatingActionButton;
  final bool showInstitution;

  const ImsScaffold({
    super.key,
    required this.title,
    required this.body,
    this.actions,
    this.floatingActionButton,
    this.showInstitution = true,
  });

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authControllerProvider);
    final t = ref.watch(stringsProvider);
    final online = ref.watch(connectivityProvider).valueOrNull ?? true;

    return Scaffold(
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(title),
            if (showInstitution && auth.isSignedIn)
              Text(
                institutionLabel(auth.institution),
                style: const TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w400,
                  color: Colors.white70,
                ),
              ),
          ],
        ),
        actions: actions,
      ),
      body: Column(
        children: [
          if (!online)
            Material(
              color: Theme.of(context).colorScheme.tertiaryContainer,
              child: SafeArea(
                bottom: false,
                child: Padding(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                  child: Row(
                    children: [
                      const Icon(Icons.wifi_off, size: 18),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(t.offlineBanner,
                            style: const TextStyle(fontSize: 13)),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          Expanded(child: body),
        ],
      ),
      floatingActionButton: floatingActionButton,
    );
  }
}

/// Full institution name, for the header.
String institutionLabel(Institution institution) => switch (institution) {
      Institution.niss => 'National Intelligence and Security Service',
      Institution.rnp => 'Rwanda National Police',
      Institution.rib => 'Rwanda Investigation Bureau',
      Institution.rdf => 'Rwanda Defence Force',
      Institution.rcs => 'Rwanda Correctional Service',
      Institution.villageLeader => 'Village Leadership',
      Institution.international => 'INTERPOL — International Liaison',
      Institution.system => 'System Administration',
    };

/// A card with a heading, used across the register and result screens.
class SectionCard extends StatelessWidget {
  final String title;
  final Widget child;
  final Widget? trailing;

  const SectionCard({
    super.key,
    required this.title,
    required this.child,
    this.trailing,
  });

  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    title.toUpperCase(),
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w700,
                      letterSpacing: 0.8,
                      color: Theme.of(context).colorScheme.onSurfaceVariant,
                    ),
                  ),
                ),
                if (trailing != null) trailing!,
              ],
            ),
            const SizedBox(height: 12),
            child,
          ],
        ),
      ),
    );
  }
}

/// A label/value row. Renders a placeholder rather than an empty gap when the
/// value is absent — "not recorded" is information; a blank line is not.
class FactRow extends ConsumerWidget {
  final String label;
  final String? value;

  const FactRow({super.key, required this.label, this.value});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);
    final missing = value == null || value!.trim().isEmpty;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 130,
            child: Text(
              label,
              style: TextStyle(
                fontSize: 13,
                color: Theme.of(context).colorScheme.onSurfaceVariant,
              ),
            ),
          ),
          Expanded(
            child: Text(
              missing ? t.notRecorded : value!,
              style: TextStyle(
                fontSize: 14,
                fontWeight: missing ? FontWeight.w400 : FontWeight.w500,
                fontStyle: missing ? FontStyle.italic : FontStyle.normal,
                color: missing
                    ? Theme.of(context).colorScheme.outline
                    : Theme.of(context).colorScheme.onSurface,
              ),
            ),
          ),
        ],
      ),
    );
  }
}
