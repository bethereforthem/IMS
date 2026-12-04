/// Community screening — "is this newcomer known?"
///
/// `POST /patrol/screen` needs only `nid:scan:result_only`, and what it returns
/// is deliberately *not* an identity: `{found, matches: [{status, threat_level,
/// owning_institution}]}`. No name, no reference, no reasons.
///
/// That restraint is the point. A village leader's reach over the national
/// register stays exactly result-only; anything more would turn this screen into
/// a registry oracle. Name matching is exact for the same reason — a partial
/// match would let the register be enumerated one letter at a time.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/auth/auth_provider.dart';
import '../../../core/i18n/strings.dart';
import '../../../core/location/location_service.dart';
import '../../../core/network/api_client.dart';
import '../../../core/theme/ims_theme.dart';
import '../../../shared/widgets/failure_view.dart';
import '../../../shared/widgets/ims_scaffold.dart';

class CommunityScreeningScreen extends ConsumerStatefulWidget {
  const CommunityScreeningScreen({super.key});

  @override
  ConsumerState<CommunityScreeningScreen> createState() =>
      _CommunityScreeningScreenState();
}

class _CommunityScreeningScreenState
    extends ConsumerState<CommunityScreeningScreen> {
  final _query = TextEditingController();
  bool _busy = false;
  Map<String, dynamic>? _result;
  Object? _error;

  @override
  void initState() {
    super.initState();
    ref.read(locationServiceProvider).warm();
  }

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final value = _query.text.trim();
    if (value.isEmpty) return;

    setState(() {
      _busy = true;
      _error = null;
      _result = null;
    });

    try {
      final body = await ref
          .read(imsApiProvider)
          .postMap('/patrol/screen', body: {'query': value});
      if (!mounted) return;
      setState(() {
        _busy = false;
        _result = body;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = e;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = ref.watch(stringsProvider);
    final auth = ref.watch(authControllerProvider);

    // Body only — AppShell supplies the frame.
    return ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (auth.can('intel:report'))
            Padding(
              padding: const EdgeInsets.only(bottom: 16),
              child: Row(
                children: [
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: () => context.push('/community/report'),
                      icon: const Icon(Icons.edit_note_outlined),
                      label: Text(t.communityReport),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: () => context.push('/community/my-reports'),
                      icon: const Icon(Icons.history),
                      label: Text(t.myReports),
                    ),
                  ),
                ],
              ),
            ),

          TextField(
            controller: _query,
            textInputAction: TextInputAction.search,
            decoration: InputDecoration(
              labelText: 'Full name or ID number',
              hintText: 'Exact full name, or the ID/passport number',
              prefixIcon: const Icon(Icons.person_search_outlined),
            ),
            onChanged: (_) => setState(() {}),
            onSubmitted: (_) => _busy ? null : _submit(),
          ),
          const SizedBox(height: 10),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: Theme.of(context).colorScheme.surfaceContainerHighest,
              borderRadius: BorderRadius.circular(10),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Icon(Icons.info_outline, size: 18),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    'This tells you whether a person is known and at what level '
                    'of concern. It never returns a name or a reason — those are '
                    'not disclosed to the community channel.\n\n'
                    'Names must be exact. Nothing found is not proof of nothing '
                    'recorded.',
                    style: const TextStyle(fontSize: 13, height: 1.4),
                  ),
                ),
              ],
            ),
          ),

          if (_error != null) ...[
            const SizedBox(height: 16),
            InlineFailure(error: _error!),
          ],

          const SizedBox(height: 20),
          ElevatedButton(
            onPressed: _query.text.trim().isEmpty || _busy ? null : _submit,
            child: _busy
                ? const SizedBox(
                    width: 20,
                    height: 20,
                    child: CircularProgressIndicator(
                        strokeWidth: 2, color: Colors.white))
                : Text(t.communityScreening),
          ),

          if (_result != null) ...[
            const SizedBox(height: 24),
            _ScreeningResult(result: _result!),
          ],
        ],
      );
  }
}

class _ScreeningResult extends ConsumerWidget {
  final Map<String, dynamic> result;
  const _ScreeningResult({required this.result});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final found = result['found'] == true;
    final matches = ImsApi.rowsFrom(result['matches'], key: 'matches');

    if (!found || matches.isEmpty) {
      return Container(
        padding: const EdgeInsets.all(20),
        decoration: BoxDecoration(
          color: ImsColors.clear.withValues(alpha: 0.10),
          border: Border.all(color: ImsColors.clear.withValues(alpha: 0.4)),
          borderRadius: BorderRadius.circular(12),
        ),
        child: Row(
          children: [
            const Icon(Icons.check_circle_outline,
                color: ImsColors.clear, size: 28),
            const SizedBox(width: 12),
            const Expanded(
              child: Text(
                'Nobody matching is recorded in the register.',
                style: TextStyle(fontWeight: FontWeight.w600),
              ),
            ),
          ],
        ),
      );
    }

    // Guidance is driven by the WORST status among the matches. Showing an
    // average or the first result would understate a wanted person sitting
    // behind a cleared one.
    final worst = _worstStatus(matches);
    final colour = _colourFor(worst);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          padding: const EdgeInsets.all(20),
          decoration: BoxDecoration(
            color: colour.withValues(alpha: 0.12),
            border: Border.all(color: colour.withValues(alpha: 0.45)),
            borderRadius: BorderRadius.circular(12),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(Icons.warning_amber_rounded, color: colour, size: 28),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Text(
                      'Known to the register',
                      style: TextStyle(
                          fontSize: 17,
                          fontWeight: FontWeight.w700,
                          color: colour),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              Text(_guidanceFor(worst), style: const TextStyle(height: 1.4)),
            ],
          ),
        ),
        const SizedBox(height: 12),
        SectionCard(
          title: 'What is disclosed (${matches.length})',
          child: Column(
            children: [
              for (final m in matches)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          (m['status'] ?? '—').toString().replaceAll('_', ' '),
                          style: const TextStyle(fontWeight: FontWeight.w600),
                        ),
                      ),
                      Text(
                        [
                          if (m['threat_level'] != null)
                            'threat ${m['threat_level']}',
                          if (m['owning_institution'] != null)
                            m['owning_institution'].toString(),
                        ].join(' · '),
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                    ],
                  ),
                ),
            ],
          ),
        ),
      ],
    );
  }

  static String _worstStatus(List<Map<String, dynamic>> matches) {
    const order = [
      'WANTED',
      'INTERPOL_FLAGGED',
      'UNDER_INVESTIGATION',
      'IN_CUSTODY',
      'CLEARED',
    ];
    for (final status in order) {
      if (matches.any((m) => m['status'] == status)) return status;
    }
    return matches.first['status']?.toString() ?? 'UNKNOWN';
  }

  static Color _colourFor(String status) => switch (status) {
        'WANTED' || 'INTERPOL_FLAGGED' => ImsColors.critical,
        'UNDER_INVESTIGATION' => ImsColors.high,
        'IN_CUSTODY' => ImsColors.medium,
        _ => ImsColors.low,
      };

  static String _guidanceFor(String status) => switch (status) {
        'WANTED' || 'INTERPOL_FLAGGED' =>
          'This person is wanted. Do not confront them. Contact the police '
              'immediately — an alert has already been raised.',
        'UNDER_INVESTIGATION' =>
          'This person is under investigation. Record what you observe and '
              'report it; take no action yourself.',
        'IN_CUSTODY' =>
          'The register shows this person in custody. If they are in front of '
              'you, report it to the police immediately.',
        'CLEARED' =>
          'This person is recorded but currently cleared. No action is needed.',
        _ => 'This person is recorded. Report anything you observe through the '
            'community report.',
      };
}
