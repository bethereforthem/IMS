/// How a failure is shown to an officer.
///
/// The rule this enforces: **say what actually happened**. An unreachable server
/// and a refused request are different facts and get different words. Collapsing
/// them into one "something went wrong" is how a correct badge came to be
/// reported as invalid for ninety seconds after every restart.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/i18n/strings.dart';
import '../../core/network/api_failure.dart';

class FailureView extends ConsumerWidget {
  final Object error;
  final VoidCallback? onRetry;

  const FailureView({super.key, required this.error, this.onRetry});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);
    final failure = error is ApiFailure ? error as ApiFailure : ApiFailure.from(error);

    final (icon, title, detail) = _describe(failure, t);

    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 44, color: Theme.of(context).colorScheme.outline),
            const SizedBox(height: 16),
            Text(title,
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.titleMedium),
            if (detail != null) ...[
              const SizedBox(height: 8),
              Text(detail,
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                        color: Theme.of(context).colorScheme.onSurfaceVariant,
                      )),
            ],
            if (onRetry != null) ...[
              const SizedBox(height: 24),
              OutlinedButton.icon(
                onPressed: onRetry,
                icon: const Icon(Icons.refresh),
                label: Text(t.retry),
              ),
            ],
          ],
        ),
      ),
    );
  }

  (IconData, String, String?) _describe(ApiFailure f, ImsStrings t) {
    if (f.isForbidden) {
      return (Icons.lock_outline, t.accessDenied, f.message ?? t.accessDeniedDetail);
    }
    if (f.isMigrationMissing) {
      return (Icons.build_outlined, t.featureUnavailable, t.migrationNotApplied);
    }
    return switch (f.kind) {
      FailureKind.offline => (Icons.wifi_off, t.offlineBanner, null),
      FailureKind.timeout ||
      FailureKind.unreachable =>
        (Icons.cloud_off, t.backendUnreachable, t.signInUnreachable),
      // A rejection came from the server, so the server's own words are the most
      // accurate thing available.
      FailureKind.rejected => (
          Icons.error_outline,
          f.message ?? t.featureUnavailable,
          null,
        ),
    };
  }
}

/// A compact inline variant for embedding under a form field.
class InlineFailure extends ConsumerWidget {
  final Object error;
  const InlineFailure({super.key, required this.error});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);
    final f = error is ApiFailure ? error as ApiFailure : ApiFailure.from(error);
    final scheme = Theme.of(context).colorScheme;

    final message = switch (f.kind) {
      FailureKind.rejected => f.message ?? t.featureUnavailable,
      FailureKind.offline => t.offlineBanner,
      _ => t.signInUnreachable,
    };

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: scheme.errorContainer,
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.info_outline, size: 20, color: scheme.onErrorContainer),
          const SizedBox(width: 10),
          Expanded(
            child: Text(message,
                style: TextStyle(color: scheme.onErrorContainer, fontSize: 14)),
          ),
        ],
      ),
    );
  }
}
