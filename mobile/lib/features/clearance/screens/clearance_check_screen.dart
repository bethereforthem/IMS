/// "Is this person clear?" — the universal checkpoint check.
///
/// The verdict is shown as one of three states, never as a boolean. PARTIAL and
/// "inconclusive" both mean *do not read this as clear*, and an officer deciding
/// whether to let somebody through needs that distinction more than any other
/// thing on this screen.
///
/// What comes back depends on the caller's tier, chosen server-side. A village
/// leader on RESULT_ONLY sees a verdict, a threat level and an owning
/// institution — never a name and never a reason. The screen renders whatever
/// tier it was given rather than asking for one.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/i18n/strings.dart';
import '../../../core/location/location_service.dart';
import '../../../core/theme/ims_theme.dart';
import '../../../shared/widgets/failure_view.dart';
import '../../../shared/widgets/ims_scaffold.dart';
import '../data/clearance_models.dart';
import '../data/clearance_repository.dart';

class ClearanceCheckScreen extends ConsumerStatefulWidget {
  const ClearanceCheckScreen({super.key});

  @override
  ConsumerState<ClearanceCheckScreen> createState() =>
      _ClearanceCheckScreenState();
}

class _ClearanceCheckScreenState extends ConsumerState<ClearanceCheckScreen> {
  final _value = TextEditingController();
  final _place = TextEditingController();

  ClearanceIdentifier _identifier = ClearanceIdentifier.nationalId;
  bool _busy = false;
  ClearanceResult? _result;
  Object? _error;

  @override
  void initState() {
    super.initState();
    ref.read(locationServiceProvider).warm();
  }

  @override
  void dispose() {
    _value.dispose();
    _place.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_value.text.trim().isEmpty) return;
    setState(() {
      _busy = true;
      _error = null;
    });

    try {
      final result = await ref.read(clearanceRepositoryProvider).check(
            identifier: _identifier,
            value: _value.text,
            locationDescription: _place.text,
          );
      if (!mounted) return;
      setState(() {
        _busy = false;
        _result = result;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = e;
      });
    }
  }

  void _reset() => setState(() {
        _result = null;
        _error = null;
        _value.clear();
      });

  @override
  Widget build(BuildContext context) {
    final t = ref.watch(stringsProvider);

    // Body only — AppShell supplies the frame.
    if (_result != null) {
      return _ClearanceResultView(result: _result!, onAgain: _reset);
    }

    return ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text(t.clearanceCheckSubtitle,
              style: Theme.of(context).textTheme.bodyMedium),
          const SizedBox(height: 16),

          // Exactly one identifier per call — the backend rejects zero or more
          // than one, and the anti-enumeration rules depend on it.
          SegmentedButton<ClearanceIdentifier>(
            segments: const [
              ButtonSegment(
                  value: ClearanceIdentifier.nationalId,
                  label: Text('ID'),
                  icon: Icon(Icons.badge_outlined)),
              ButtonSegment(
                  value: ClearanceIdentifier.passport,
                  label: Text('Passport'),
                  icon: Icon(Icons.book_outlined)),
              ButtonSegment(
                  value: ClearanceIdentifier.phone,
                  label: Text('Phone'),
                  icon: Icon(Icons.phone_outlined)),
            ],
            selected: {_identifier},
            onSelectionChanged: (s) => setState(() {
              _identifier = s.first;
              _value.clear();
            }),
          ),
          const SizedBox(height: 16),

          TextField(
            controller: _value,
            keyboardType: _identifier == ClearanceIdentifier.passport
                ? TextInputType.text
                : TextInputType.number,
            inputFormatters: _identifier == ClearanceIdentifier.passport
                ? null
                : [FilteringTextInputFormatter.allow(RegExp(r'[\d\s+-]'))],
            decoration: InputDecoration(
              labelText: switch (_identifier) {
                ClearanceIdentifier.nationalId => t.nationalId,
                ClearanceIdentifier.passport => t.passportNumber,
                ClearanceIdentifier.phone => t.phoneNumber,
                _ => t.search,
              },
              prefixIcon: const Icon(Icons.search),
            ),
            onChanged: (_) => setState(() {}),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _place,
            decoration: const InputDecoration(
              labelText: 'Where (optional)',
              hintText: 'Checkpoint or place name',
              prefixIcon: Icon(Icons.place_outlined),
            ),
          ),
          const SizedBox(height: 8),
          Text(
            'The check is placed by GPS. A hit on a wanted subject records a '
            'sighting and raises a critical alert.',
            style: Theme.of(context).textTheme.bodySmall,
          ),

          if (_error != null) ...[
            const SizedBox(height: 16),
            InlineFailure(error: _error!),
          ],

          const SizedBox(height: 24),
          ElevatedButton(
            onPressed: _value.text.trim().isEmpty || _busy ? null : _submit,
            child: _busy
                ? const SizedBox(
                    width: 20,
                    height: 20,
                    child: CircularProgressIndicator(
                        strokeWidth: 2, color: Colors.white))
                : Text(t.clearanceCheck),
          ),
        ],
      );
  }
}

class _ClearanceResultView extends ConsumerWidget {
  final ClearanceResult result;
  final VoidCallback onAgain;

  const _ClearanceResultView({required this.result, required this.onAgain});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        _VerdictBanner(result: result),
        const SizedBox(height: 16),

        // Existence disclosure. This is the one place the system deliberately
        // says "there is something here you may not see", and it must never be
        // rendered like an empty result.
        if (result.withheld)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: _Notice(
              icon: Icons.lock_outline,
              colour: ImsColors.high,
              text: 'A record exists that you are not cleared to read. It is '
                  'counted in this verdict but cannot be shown.',
            ),
          ),

        if (result.ambiguous)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: _Notice(
              icon: Icons.copy_all_outlined,
              colour: ImsColors.medium,
              text: 'More than one person matches this identifier. Confirm '
                  'identity by another method before acting.',
            ),
          ),

        if (result.inconclusive)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: _Notice(
              icon: Icons.help_outline,
              colour: ImsColors.medium,
              text: 'One or more sources could not answer. This verdict is '
                  'based on incomplete information — do not read it as clear.',
            ),
          ),

        SectionCard(
          title: 'Subject',
          child: Column(
            children: [
              FactRow(label: t.status, value: result.subjectStatus),
              FactRow(
                  label: t.threatLevel,
                  value: result.threatLevel?.toString()),
              FactRow(label: t.institution, value: result.owningInstitution),
              // The tier is shown because it explains the absences. An officer
              // seeing no reasons should know whether that means "none exist" or
              // "you are not told".
              FactRow(
                  label: 'Disclosure',
                  value: switch (result.tier) {
                    DisclosureTier.resultOnly =>
                      'Result only — identity and reasons are withheld from your role',
                    DisclosureTier.standard =>
                      'Standard — record kinds and dates, no case content',
                    DisclosureTier.full => 'Full',
                  }),
            ],
          ),
        ),

        if (result.subject != null && result.tier == DisclosureTier.full) ...[
          const SizedBox(height: 12),
          SectionCard(
            title: 'Identity',
            child: Column(
              children: [
                FactRow(
                    label: t.fullName,
                    value: result.subject!['full_name']?.toString()),
                FactRow(
                    label: 'IMS reference',
                    value: result.subject!['ims_reference']?.toString()),
                FactRow(
                    label: 'Nationality',
                    value: result.subject!['nationality']?.toString()),
              ],
            ),
          ),
        ],

        if (result.reasons.isNotEmpty) ...[
          const SizedBox(height: 12),
          SectionCard(
            title: 'Why',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final reason in result.reasons)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text('•  '),
                        Expanded(child: Text(reason)),
                      ],
                    ),
                  ),
              ],
            ),
          ),
        ],

        if (result.records.isNotEmpty) ...[
          const SizedBox(height: 12),
          SectionCard(
            title: 'Records (${result.recordCount})',
            child: Column(
              children: [
                for (final record in result.records)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 6),
                    child: Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(record.label,
                                  style: const TextStyle(
                                      fontWeight: FontWeight.w600)),
                              if (record.detail != null)
                                Text(record.detail!,
                                    style:
                                        Theme.of(context).textTheme.bodySmall),
                            ],
                          ),
                        ),
                        if (record.date != null)
                          Text(record.date!,
                              style: Theme.of(context).textTheme.bodySmall),
                      ],
                    ),
                  ),
              ],
            ),
          ),
        ],

        const SizedBox(height: 20),
        OutlinedButton.icon(
          onPressed: onAgain,
          icon: const Icon(Icons.refresh),
          label: Text('Check another person'),
        ),
      ],
    );
  }
}

class _VerdictBanner extends ConsumerWidget {
  final ClearanceResult result;
  const _VerdictBanner({required this.result});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);

    final (icon, label, colour) = switch (result.verdict) {
      ClearanceVerdict.clear => (
          Icons.check_circle,
          t.verdictClear,
          ImsColors.clear,
        ),
      ClearanceVerdict.notClear => (
          Icons.dangerous,
          t.verdictNotClear,
          ImsColors.critical,
        ),
      ClearanceVerdict.partial => (
          Icons.info,
          t.verdictInconclusive,
          ImsColors.medium,
        ),
    };

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(vertical: 28, horizontal: 20),
      decoration: BoxDecoration(
        color: colour,
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(
        children: [
          Icon(icon, size: 52, color: Colors.white),
          const SizedBox(height: 12),
          Text(
            label.toUpperCase(),
            style: const TextStyle(
              color: Colors.white,
              fontSize: 26,
              fontWeight: FontWeight.w800,
              letterSpacing: 1.5,
            ),
          ),
          if (result.verdict == ClearanceVerdict.partial) ...[
            const SizedBox(height: 8),
            const Text(
              'Something to note — not a reason to stop',
              textAlign: TextAlign.center,
              style: TextStyle(color: Colors.white, fontSize: 13),
            ),
          ],
        ],
      ),
    );
  }
}

class _Notice extends StatelessWidget {
  final IconData icon;
  final Color colour;
  final String text;

  const _Notice({
    required this.icon,
    required this.colour,
    required this.text,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: colour.withValues(alpha: 0.10),
        border: Border.all(color: colour.withValues(alpha: 0.4)),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: 20, color: colour),
          const SizedBox(width: 10),
          Expanded(
            child: Text(text, style: const TextStyle(fontSize: 13, height: 1.4)),
          ),
        ],
      ),
    );
  }
}
