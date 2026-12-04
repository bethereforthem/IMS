/// The register.
///
/// What comes back is already filtered server-side by the caller's clearance —
/// a director sees every record, an RNP patrol officer sees a subset. The client
/// does not filter and must not pretend to: a record absent from this list is
/// absent because the server decided so, not because the app hid it.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/auth/auth_provider.dart';
import '../../../core/i18n/strings.dart';
import '../../../core/theme/ims_theme.dart';
import '../../../shared/widgets/failure_view.dart';

class SuspectQuery {
  final String? name;
  final String? status;
  const SuspectQuery({this.name, this.status});

  @override
  bool operator ==(Object other) =>
      other is SuspectQuery && other.name == name && other.status == status;

  @override
  int get hashCode => Object.hash(name, status);
}

final suspectsProvider = FutureProvider.family<List<Map<String, dynamic>>,
    SuspectQuery>((ref, query) async {
  final api = ref.watch(imsApiProvider);
  return api.getList('/suspects', key: 'suspects', query: {
    'page': 1,
    'page_size': 50,
    if (query.name != null && query.name!.isNotEmpty) 'name': query.name,
    if (query.status != null) 'status': query.status,
  });
});

class SuspectsScreen extends ConsumerStatefulWidget {
  const SuspectsScreen({super.key});

  @override
  ConsumerState<SuspectsScreen> createState() => _SuspectsScreenState();
}

class _SuspectsScreenState extends ConsumerState<SuspectsScreen> {
  final _search = TextEditingController();
  SuspectQuery _query = const SuspectQuery();
  String? _status;

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  void _apply() => setState(() {
        _query = SuspectQuery(
          name: _search.text.trim().isEmpty ? null : _search.text.trim(),
          status: _status,
        );
      });

  @override
  Widget build(BuildContext context) {
    final t = ref.watch(stringsProvider);
    final results = ref.watch(suspectsProvider(_query));

    // Body only — AppShell supplies the frame.
    return Column(
        children: [
          Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              children: [
                TextField(
                  controller: _search,
                  textInputAction: TextInputAction.search,
                  decoration: InputDecoration(
                    hintText: t.search,
                    prefixIcon: const Icon(Icons.search),
                    suffixIcon: _search.text.isEmpty
                        ? null
                        : IconButton(
                            icon: const Icon(Icons.clear),
                            onPressed: () {
                              _search.clear();
                              _apply();
                            },
                          ),
                  ),
                  onChanged: (_) => setState(() {}),
                  onSubmitted: (_) => _apply(),
                ),
                const SizedBox(height: 10),
                SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: Row(
                    children: [
                      for (final status in const [
                        null,
                        'WANTED',
                        'UNDER_INVESTIGATION',
                        'IN_CUSTODY',
                        'CLEARED',
                      ])
                        Padding(
                          padding: const EdgeInsets.only(right: 8),
                          child: FilterChip(
                            label: Text(status == null
                                ? 'All'
                                : status.replaceAll('_', ' ')),
                            selected: _status == status,
                            onSelected: (_) {
                              setState(() => _status = status);
                              _apply();
                            },
                          ),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          Expanded(
            child: results.when(
              loading: () => const Center(child: CircularProgressIndicator()),
              error: (e, _) => FailureView(
                error: e,
                onRetry: () => ref.invalidate(suspectsProvider(_query)),
              ),
              data: (rows) => rows.isEmpty
                  ? Center(child: Text(t.noResults))
                  : RefreshIndicator(
                      onRefresh: () async =>
                          ref.invalidate(suspectsProvider(_query)),
                      child: ListView.separated(
                        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
                        itemCount: rows.length,
                        separatorBuilder: (_, __) => const SizedBox(height: 8),
                        itemBuilder: (context, i) =>
                            _SuspectRow(row: rows[i]),
                      ),
                    ),
            ),
          ),
        ],
      );
  }
}

class _SuspectRow extends StatelessWidget {
  final Map<String, dynamic> row;
  const _SuspectRow({required this.row});

  @override
  Widget build(BuildContext context) {
    final name = (row['full_name'] ?? '—').toString();
    final reference = row['ims_reference']?.toString();
    final status = row['status']?.toString();
    final threat = (row['threat_level'] as num?)?.toInt();
    final classification =
        (row['institution_classification'] ?? row['clearance_level'])?.toString();

    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => context.push('/suspects/${row['id']}'),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(
            children: [
              _ThreatDot(level: threat),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(name,
                        style: const TextStyle(
                            fontSize: 15, fontWeight: FontWeight.w600)),
                    const SizedBox(height: 3),
                    Text(
                      [reference, classification]
                          .where((s) => s != null && s.isNotEmpty)
                          .join(' · '),
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ],
                ),
              ),
              if (status != null) _StatusChip(status: status),
            ],
          ),
        ),
      ),
    );
  }
}

/// Threat level is 1..5 by CHECK constraint. Shown as a filled dot count rather
/// than a colour ramp — five colours would compete with the reserved status
/// colours, and severity is the one thing that must never be misread.
class _ThreatDot extends StatelessWidget {
  final int? level;
  const _ThreatDot({this.level});

  @override
  Widget build(BuildContext context) {
    final value = level ?? 0;
    final colour = switch (value) {
      >= 5 => ImsColors.critical,
      4 => ImsColors.high,
      3 => ImsColors.medium,
      _ => ImsColors.low,
    };
    return Container(
      width: 34,
      height: 34,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: colour.withValues(alpha: 0.15),
        shape: BoxShape.circle,
      ),
      child: Text(
        value == 0 ? '—' : '$value',
        style: TextStyle(
            color: colour, fontWeight: FontWeight.w700, fontSize: 14),
      ),
    );
  }
}

class _StatusChip extends StatelessWidget {
  final String status;
  const _StatusChip({required this.status});

  @override
  Widget build(BuildContext context) {
    final wanted = status == 'WANTED' || status == 'INTERPOL_FLAGGED';
    final colour = wanted ? ImsColors.critical : ImsColors.low;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: colour.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(5),
      ),
      child: Text(
        status.replaceAll('_', ' '),
        style: TextStyle(
            fontSize: 10.5, fontWeight: FontWeight.w700, color: colour),
      ),
    );
  }
}
