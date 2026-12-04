/// Choosing how to establish who somebody is.
///
/// Six methods behind one endpoint. Which are offered depends on two things that
/// are asked separately and must not be confused:
///
/// * **Can the server serve it?** `GET /identity/capabilities` — face matching
///   reports unavailable when the corpus is absent or empty, so a button that
///   would always answer "no match" is not shown.
/// * **Can this device do it?** Feature detection — is there a camera. Never a
///   user-agent or platform check.
///
/// Every unavailable method names its alternative. "Camera unavailable" on its
/// own strands an officer; manual entry is the universal fallback and every
/// other method degrades to it.
library;

import 'package:camera/camera.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/i18n/strings.dart';
import '../../../shared/widgets/failure_view.dart';
import '../../../shared/widgets/ims_scaffold.dart';
import '../data/identity_repository.dart';

/// Whether this device has a usable camera. The ONLY place cameras are
/// enumerated — a second call site is a second answer that can disagree.
final cameraAvailableProvider = FutureProvider<bool>((ref) async {
  try {
    final cameras = await availableCameras();
    return cameras.isNotEmpty;
  } catch (_) {
    return false;
  }
});

class IdentityHubScreen extends ConsumerWidget {
  const IdentityHubScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);
    final capabilities = ref.watch(identityCapabilitiesProvider);
    final hasCamera = ref.watch(cameraAvailableProvider).valueOrNull ?? false;

    // Body only — AppShell supplies the frame.
    return capabilities.when(
      loading: () => const Center(child: CircularProgressIndicator()),
      error: (e, _) => FailureView(
        error: e,
        onRetry: () => ref.invalidate(identityCapabilitiesProvider),
      ),
      data: (caps) => ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Text(
              t.identityVerificationSubtitle,
              style: Theme.of(context).textTheme.bodyMedium,
            ),
            const SizedBox(height: 4),
            Text(
              'This answers who a person is. It does not report what is held '
              'against them — run a clearance check for that.',
              style: Theme.of(context).textTheme.bodySmall,
            ),
            const SizedBox(height: 20),

            _MethodTile(
              icon: Icons.credit_card,
              label: t.methodIdScan,
              route: '/identity/scan-id',
              enabled: hasCamera,
              disabledReason: t.cameraUnavailable,
              alternative: t.useManualEntryInstead,
            ),
            _MethodTile(
              icon: Icons.book_outlined,
              label: t.methodPassportScan,
              route: '/identity/scan-passport',
              enabled: hasCamera,
              disabledReason: t.cameraUnavailable,
              alternative: t.useManualEntryInstead,
            ),
            // Always available: no camera, no peripheral, every platform.
            _MethodTile(
              icon: Icons.keyboard_outlined,
              label: t.methodManualId,
              route: '/identity/manual',
              enabled: true,
            ),
            _MethodTile(
              icon: Icons.face_outlined,
              label: t.methodFaceScan,
              route: '/identity/face',
              enabled: hasCamera && caps.faceMatchAvailable,
              disabledReason: !hasCamera
                  ? t.cameraUnavailable
                  : t.faceMatchUnavailable,
              alternative: t.useManualEntryInstead,
            ),
            _MethodTile(
              icon: Icons.person_search_outlined,
              label: t.methodNameSearch,
              route: '/identity/name',
              enabled: true,
            ),
            _MethodTile(
              icon: Icons.phone_outlined,
              label: t.methodPhoneSearch,
              route: '/identity/phone',
              enabled: true,
            ),

            const SizedBox(height: 20),
            SectionCard(
              title: 'This deployment',
              child: Column(
                children: [
                  FactRow(
                    label: 'NIDA directory',
                    value: caps.nidaLive
                        ? 'Live'
                        : 'Not integrated — numbers are not checked against NIDA',
                  ),
                  FactRow(label: 'Face model', value: caps.faceModel),
                  FactRow(
                    label: 'Match threshold',
                    value: '${(caps.faceMatchThreshold * 100).toStringAsFixed(0)}%',
                  ),
                  FactRow(
                    label: 'Verification log',
                    value: caps.verificationLogGeneralised
                        ? 'Recording'
                        : 'NOT recording — identity_p11_migration.sql is not applied',
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class _MethodTile extends StatelessWidget {
  final IconData icon;
  final String label;
  final String route;
  final bool enabled;
  final String? disabledReason;
  final String? alternative;

  const _MethodTile({
    required this.icon,
    required this.label,
    required this.route,
    required this.enabled,
    this.disabledReason,
    this.alternative,
  });

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Card(
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: enabled ? () => context.push(route) : null,
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Row(
              children: [
                Icon(icon,
                    size: 26,
                    color: enabled ? scheme.primary : scheme.outline),
                const SizedBox(width: 16),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        label,
                        style: TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w600,
                          color: enabled ? scheme.onSurface : scheme.outline,
                        ),
                      ),
                      if (!enabled && disabledReason != null) ...[
                        const SizedBox(height: 3),
                        Text(
                          alternative == null
                              ? disabledReason!
                              : '$disabledReason — $alternative',
                          style: Theme.of(context).textTheme.bodySmall,
                        ),
                      ],
                    ],
                  ),
                ),
                if (enabled)
                  Icon(Icons.chevron_right, color: scheme.outline),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
