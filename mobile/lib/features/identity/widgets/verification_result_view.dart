/// Showing what the register answered.
///
/// Three outcomes must be visually distinct at a glance, because an officer reads
/// this with a person standing in front of them:
///
/// * **Identified** — one record, and you may see it.
/// * **Withheld** — a record matched but is classified above your clearance. This
///   is NOT "no match", and rendering them the same way tells an officer nobody
///   exists when somebody does.
/// * **No match** — the register holds nobody by this identifier.
///
/// The answer is identity, never the criminal record. "Who is this" and "is this
/// person clear" are separate questions with separate permissions and separate
/// audit trails; the button at the foot moves to the second one deliberately.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/auth/auth_provider.dart';
import '../../../core/i18n/strings.dart';
import '../../../core/theme/ims_theme.dart';
import '../../../shared/widgets/ims_scaffold.dart';
import '../data/identity_models.dart';

class VerificationResultView extends ConsumerWidget {
  final VerificationResult result;
  final VoidCallback? onScanAgain;

  const VerificationResultView({
    super.key,
    required this.result,
    this.onScanAgain,
  });

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);
    final auth = ref.watch(authControllerProvider);

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        _OutcomeBanner(result: result),
        const SizedBox(height: 16),

        if (result.subject != null) ...[
          SectionCard(
            title: t.identityResolved,
            child: Column(
              children: [
                FactRow(label: t.fullName, value: result.subject!.fullName),
                FactRow(
                    label: 'IMS reference',
                    value: result.subject!.imsReference),
                FactRow(
                    label: 'Date of birth', value: result.subject!.dateOfBirth),
                FactRow(label: 'Gender', value: result.subject!.gender),
                FactRow(
                    label: 'Nationality', value: result.subject!.nationality),
                FactRow(
                    label: t.passportNumber,
                    value: result.subject!.passportNumber),
                // Masked, always. The register holds only a digest and this is
                // the most any surface in the system displays.
                FactRow(
                    label: t.nationalId, value: result.subject!.maskedNationalId),
              ],
            ),
          ),
          const SizedBox(height: 12),
        ],

        if (result.candidates.isNotEmpty) ...[
          const _FaceAdvisoryNotice(),
          const SizedBox(height: 12),
          SectionCard(
            title: t.identityCandidates,
            child: Column(
              children: [
                for (final candidate in result.candidates)
                  _CandidateRow(
                    candidate: candidate,
                    threshold: result.threshold,
                  ),
              ],
            ),
          ),
          const SizedBox(height: 12),
        ],

        _ProvenanceCard(result: result),

        const SizedBox(height: 20),

        // The identity answer does not include the record. Getting that is a
        // separate call with its own permission and its own audit entry.
        if (result.subject != null &&
            auth.canAny(const ['nid:scan', 'nid:scan:result_only']))
          ElevatedButton.icon(
            onPressed: () => context.push('/clearance'),
            icon: const Icon(Icons.verified_user_outlined),
            label: Text(t.clearanceCheck),
          ),

        if (onScanAgain != null) ...[
          const SizedBox(height: 12),
          OutlinedButton.icon(
            onPressed: onScanAgain,
            icon: const Icon(Icons.refresh),
            label: Text(t.retry),
          ),
        ],
      ],
    );
  }
}

class _OutcomeBanner extends ConsumerWidget {
  final VerificationResult result;
  const _OutcomeBanner({required this.result});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);

    // Withheld is checked BEFORE no-match: `found` is true and `subject` is null
    // for a classified record, which looks exactly like a miss if read carelessly.
    final (icon, title, detail, colour) = result.withheld
        ? (
            Icons.lock_outline,
            t.clearanceTooLow,
            'A record matched, but it is classified above your clearance.',
            ImsColors.high,
          )
        : switch (result.outcome) {
            VerificationOutcome.resolved => (
                Icons.check_circle_outline,
                t.identityResolved,
                null,
                ImsColors.clear,
              ),
            VerificationOutcome.candidates => (
                Icons.help_outline,
                t.identityCandidates,
                null,
                ImsColors.medium,
              ),
            VerificationOutcome.ambiguous => (
                Icons.copy_all_outlined,
                'More than one record matched',
                'The register holds ${result.matchCount} records for this identifier. Confirm by another method.',
                ImsColors.medium,
              ),
            VerificationOutcome.refused => (
                Icons.block_outlined,
                t.accessDenied,
                t.accessDeniedDetail,
                ImsColors.critical,
              ),
            VerificationOutcome.noMatch => (
                Icons.search_off,
                t.identityNoMatch,
                null,
                ImsColors.low,
              ),
          };

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: colour.withValues(alpha: 0.10),
        border: Border.all(color: colour.withValues(alpha: 0.4)),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: colour, size: 26),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title,
                    style: TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w700,
                        color: colour)),
                if (detail != null) ...[
                  const SizedBox(height: 4),
                  Text(detail, style: Theme.of(context).textTheme.bodySmall),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _FaceAdvisoryNotice extends ConsumerWidget {
  const _FaceAdvisoryNotice();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Theme.of(context).colorScheme.tertiaryContainer,
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Icon(Icons.warning_amber_outlined, size: 20),
          const SizedBox(width: 10),
          Expanded(
            child: Text(t.faceAdvisoryNotice,
                style: const TextStyle(fontSize: 13, height: 1.4)),
          ),
        ],
      ),
    );
  }
}

class _CandidateRow extends StatelessWidget {
  final FaceCandidate candidate;
  final double? threshold;

  const _CandidateRow({required this.candidate, this.threshold});

  @override
  Widget build(BuildContext context) {
    final percent = (candidate.similarity * 100).toStringAsFixed(1);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(candidate.fullName ?? candidate.imsReference ?? '—',
                    style: const TextStyle(fontWeight: FontWeight.w600)),
                const SizedBox(height: 2),
                Text(
                  [candidate.imsReference, candidate.status]
                      .where((s) => s != null && s.isNotEmpty)
                      .join(' · '),
                  style: Theme.of(context).textTheme.bodySmall,
                ),
              ],
            ),
          ),
          // The score AND the bar it cleared. A similarity with no threshold
          // beside it is a number an officer cannot calibrate.
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text('$percent%',
                  style: const TextStyle(
                      fontWeight: FontWeight.w700, fontSize: 15)),
              if (threshold != null)
                Text('bar ${(threshold! * 100).toStringAsFixed(0)}%',
                    style: Theme.of(context).textTheme.bodySmall),
            ],
          ),
        ],
      ),
    );
  }
}

/// Where the answer came from. Small, but it is what lets an officer weigh it.
class _ProvenanceCard extends ConsumerWidget {
  final VerificationResult result;
  const _ProvenanceCard({required this.result});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);
    return SectionCard(
      title: 'How this was checked',
      child: Column(
        children: [
          FactRow(label: 'Method', value: result.method.wire.replaceAll('_', ' ')),
          // Three states, never two. "Not checked" is an absent integration, not
          // a failed check, and rendering them alike misrepresents one of them.
          FactRow(
            label: 'NIDA directory',
            value: !result.nidaChecked
                ? 'Not checked — not integrated'
                : result.nidaMatch == null
                    ? t.unknown
                    : result.nidaMatch!
                        ? 'Number exists'
                        : 'Number not found',
          ),
          if (result.model != null)
            FactRow(label: 'Face model', value: result.model),
          if (result.corpusSize != null)
            FactRow(
                label: 'Faces on file', value: result.corpusSize.toString()),
        ],
      ),
    );
  }
}
