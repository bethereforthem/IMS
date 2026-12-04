/// One register record.
///
/// `GET /suspects/{id}` enforces clearance server-side and returns 403 for a
/// record above the caller's level. That 403 is a *distinct outcome* from "no
/// such record", and the screen says which — an officer who reads "not found"
/// when the answer is "not for you" will go looking for a record that exists.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/auth/auth_provider.dart';
import '../../../core/i18n/strings.dart';
import '../../../core/network/api_client.dart';
import '../../../shared/widgets/failure_view.dart';
import '../../../shared/widgets/ims_scaffold.dart';

final suspectDetailProvider =
    FutureProvider.family<Map<String, dynamic>, String>((ref, id) async {
  return ref.watch(imsApiProvider).getMap('/suspects/$id');
});

class SuspectDetailScreen extends ConsumerWidget {
  final String suspectId;
  const SuspectDetailScreen({super.key, required this.suspectId});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);
    final detail = ref.watch(suspectDetailProvider(suspectId));

    return ImsScaffold(
      title: t.suspectDetail,
      body: detail.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => FailureView(
          error: e,
          onRetry: () => ref.invalidate(suspectDetailProvider(suspectId)),
        ),
        data: (record) => _Detail(record: record),
      ),
    );
  }
}

class _Detail extends ConsumerWidget {
  final Map<String, dynamic> record;
  const _Detail({required this.record});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);

    final cases = ImsApi.rowsFrom(record['linked_cases']);
    final warrants = ImsApi.rowsFrom(record['warrants']);
    final custody = ImsApi.rowsFrom(record['corrections_records']);
    final community = ImsApi.rowsFrom(record['community_reports']);

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        SectionCard(
          title: 'Identity',
          child: Column(
            children: [
              FactRow(label: t.fullName, value: record['full_name']?.toString()),
              FactRow(
                  label: 'IMS reference',
                  value: record['ims_reference']?.toString()),
              FactRow(
                  label: 'Date of birth',
                  value: record['date_of_birth']?.toString()),
              FactRow(label: 'Gender', value: record['gender']?.toString()),
              FactRow(
                  label: 'Nationality',
                  value: record['nationality']?.toString()),
              FactRow(
                  label: t.passportNumber,
                  value: record['passport_number']?.toString()),
            ],
          ),
        ),
        const SizedBox(height: 12),
        SectionCard(
          title: 'Register',
          child: Column(
            children: [
              FactRow(label: t.status, value: record['status']?.toString()),
              FactRow(
                  label: t.threatLevel,
                  value: record['threat_level']?.toString()),
              FactRow(
                  label: t.institution,
                  value: (record['institution_classification'] ??
                          record['owning_institution'])
                      ?.toString()),
              FactRow(
                  label: t.classification,
                  value: (record['clearance_level'] ?? record['classification'])
                      ?.toString()),
            ],
          ),
        ),

        if (cases.isNotEmpty) ...[
          const SizedBox(height: 12),
          SectionCard(
            title: '${t.cases} (${cases.length})',
            child: Column(
              children: [
                for (final c in cases)
                  FactRow(
                    label: (c['case_reference'] ?? '—').toString(),
                    value: [c['title'], c['status']]
                        .where((v) => v != null)
                        .join(' · '),
                  ),
              ],
            ),
          ),
        ],

        if (warrants.isNotEmpty) ...[
          const SizedBox(height: 12),
          SectionCard(
            title: 'Warrants (${warrants.length})',
            child: Column(
              children: [
                for (final w in warrants)
                  FactRow(
                    label: (w['warrant_type'] ?? 'Warrant').toString(),
                    value: [w['status'], w['issued_by'], w['expiry_date']]
                        .where((v) => v != null)
                        .join(' · '),
                  ),
              ],
            ),
          ),
        ],

        if (custody.isNotEmpty) ...[
          const SizedBox(height: 12),
          SectionCard(
            title: 'Custody history (${custody.length})',
            child: Column(
              children: [
                for (final c in custody)
                  FactRow(
                    label: (c['facility'] ?? c['facility_name'] ?? '—')
                        .toString(),
                    value: [c['status'], c['offense'], c['sentence']]
                        .where((v) => v != null)
                        .join(' · '),
                  ),
              ],
            ),
          ),
        ],

        if (community.isNotEmpty) ...[
          const SizedBox(height: 12),
          SectionCard(
            title: 'Community reports (${community.length})',
            child: Column(
              children: [
                for (final r in community)
                  FactRow(
                    label: (r['insecurity_type'] ?? 'Report').toString(),
                    value: r['description']?.toString(),
                  ),
              ],
            ),
          ),
        ],
      ],
    );
  }
}
