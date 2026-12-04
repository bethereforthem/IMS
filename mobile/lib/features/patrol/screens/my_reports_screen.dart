/// Reports this leader has filed.
///
/// `GET /patrol/report` returns the caller's OWN events. It exists precisely
/// because the general intelligence feed does not work here: a village leader
/// deliberately lacks `source_attribution:read`, and the web client once pointed
/// this screen at `/intelligence/events`, took a silent 403, and showed every
/// village leader an empty feed. The global feed has no institution scoping, so
/// granting that permission would leak every institution's events.
library;

import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/auth/auth_provider.dart';
import '../../../core/i18n/strings.dart';
import '../../../core/network/api_client.dart';
import '../../../shared/widgets/failure_view.dart';
import '../../../shared/widgets/ims_scaffold.dart';

final myReportsProvider =
    FutureProvider<List<Map<String, dynamic>>>((ref) async {
  final body = await ref.watch(imsApiProvider).getMap('/patrol/report');
  return ImsApi.rowsFrom(body, key: 'events');
});

class MyReportsScreen extends ConsumerWidget {
  const MyReportsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);
    final reports = ref.watch(myReportsProvider);

    return ImsScaffold(
      title: t.myReports,
      body: reports.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => FailureView(
          error: e,
          onRetry: () => ref.invalidate(myReportsProvider),
        ),
        data: (rows) => rows.isEmpty
            ? Center(child: Text(t.noResults))
            : RefreshIndicator(
                onRefresh: () async => ref.invalidate(myReportsProvider),
                child: ListView.separated(
                  padding: const EdgeInsets.all(16),
                  itemCount: rows.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 10),
                  itemBuilder: (context, i) => _ReportCard(event: rows[i]),
                ),
              ),
      ),
    );
  }
}

class _ReportCard extends StatelessWidget {
  final Map<String, dynamic> event;
  const _ReportCard({required this.event});

  /// The civil profile lives inside `notes` as JSON, with top-level
  /// `person_name` / `insecurity_type` / `description` kept alongside it for
  /// compatibility. Parsed defensively: `notes` arrives as a string on some
  /// paths and as an object on others.
  Map<String, dynamic> get _notes {
    final raw = event['notes'];
    if (raw is Map) return raw.cast<String, dynamic>();
    if (raw is String && raw.trim().isNotEmpty) {
      try {
        final decoded = jsonDecode(raw);
        if (decoded is Map) return decoded.cast<String, dynamic>();
      } catch (_) {
        // A note that will not parse is still shown as free text below.
      }
    }
    return const {};
  }

  @override
  Widget build(BuildContext context) {
    final notes = _notes;
    final profile = (notes['person_profile'] as Map?)?.cast<String, dynamic>();

    final name = (profile?['full_name'] ?? notes['person_name'] ?? '—').toString();
    final type = (notes['insecurity_type'] ?? '—').toString();
    final description = notes['description']?.toString();

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(name,
                      style: const TextStyle(
                          fontSize: 15, fontWeight: FontWeight.w600)),
                ),
                if (event['criminal_record_found'] == true)
                  const Icon(Icons.flag, size: 18),
              ],
            ),
            const SizedBox(height: 4),
            Text(type.replaceAll('_', ' ').toLowerCase(),
                style: Theme.of(context).textTheme.bodySmall),
            if (description != null && description.isNotEmpty) ...[
              const SizedBox(height: 8),
              Text(description,
                  maxLines: 3,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.bodyMedium),
            ],
            const SizedBox(height: 10),
            Row(
              children: [
                if (event['location_description'] != null) ...[
                  const Icon(Icons.place_outlined, size: 14),
                  const SizedBox(width: 4),
                  Text(event['location_description'].toString(),
                      style: Theme.of(context).textTheme.bodySmall),
                  const SizedBox(width: 12),
                ],
                const Spacer(),
                Text(
                  (event['event_timestamp'] ?? event['created_at'] ?? '')
                      .toString()
                      .split('T')
                      .first,
                  style: Theme.of(context).textTheme.bodySmall,
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
