/// Alerts.
///
/// Acknowledging is `PATCH /alerts/{id}/read` and needs `alerts:acknowledge`,
/// which several roles that hold `alerts:read` do not have — an RCS officer and
/// an RNP patrol officer can see alerts but not acknowledge them. The button is
/// therefore permission-gated rather than shown and then refused.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/auth/auth_provider.dart';
import '../../../core/i18n/strings.dart';
import '../../../core/theme/ims_theme.dart';
import '../../../shared/widgets/failure_view.dart';

final alertsProvider =
    FutureProvider.family<List<Map<String, dynamic>>, bool>((ref, unreadOnly) {
  return ref.watch(imsApiProvider).getList('/alerts', key: 'alerts', query: {
    'limit': 50,
    if (unreadOnly) 'is_read': false,
  });
});

class AlertsScreen extends ConsumerStatefulWidget {
  const AlertsScreen({super.key});

  @override
  ConsumerState<AlertsScreen> createState() => _AlertsScreenState();
}

class _AlertsScreenState extends ConsumerState<AlertsScreen> {
  bool _unreadOnly = true;

  @override
  Widget build(BuildContext context) {
    final t = ref.watch(stringsProvider);
    final alerts = ref.watch(alertsProvider(_unreadOnly));

    // Body only — AppShell supplies the frame. The unread filter moved into the
    // body because the shell's top bar is reserved for settings and profile.
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
          child: Row(
            children: [
              SegmentedButton<bool>(
                segments: [
                  ButtonSegment(value: true, label: Text('Unread')),
                  ButtonSegment(value: false, label: Text('All')),
                ],
                selected: {_unreadOnly},
                onSelectionChanged: (s) =>
                    setState(() => _unreadOnly = s.first),
              ),
            ],
          ),
        ),
        Expanded(
          child: alerts.when(
            loading: () => const Center(child: CircularProgressIndicator()),
            error: (e, _) => FailureView(
              error: e,
              onRetry: () => ref.invalidate(alertsProvider(_unreadOnly)),
            ),
            data: (rows) => rows.isEmpty
                ? Center(child: Text(t.noAlerts))
                : RefreshIndicator(
                    onRefresh: () async =>
                        ref.invalidate(alertsProvider(_unreadOnly)),
                    child: ListView.separated(
                      padding: const EdgeInsets.all(16),
                      itemCount: rows.length,
                      separatorBuilder: (_, __) => const SizedBox(height: 10),
                      itemBuilder: (context, i) => _AlertCard(
                        alert: rows[i],
                        onAcknowledged: () =>
                            ref.invalidate(alertsProvider(_unreadOnly)),
                      ),
                    ),
                  ),
          ),
        ),
      ],
    );
  }
}

class _AlertCard extends ConsumerStatefulWidget {
  final Map<String, dynamic> alert;
  final VoidCallback onAcknowledged;

  const _AlertCard({required this.alert, required this.onAcknowledged});

  @override
  ConsumerState<_AlertCard> createState() => _AlertCardState();
}

class _AlertCardState extends ConsumerState<_AlertCard> {
  bool _busy = false;

  Future<void> _acknowledge() async {
    setState(() => _busy = true);
    try {
      // Pulled out rather than interpolated inline: a nested quote inside a
      // string literal hides the endpoint from static analysis, and this app's
      // last mobile client shipped three endpoints that did not exist.
      final id = widget.alert['id'];
      await ref.read(imsApiProvider).patch('/alerts/$id/read');
      widget.onAcknowledged();
    } catch (e) {
      if (!mounted) return;
      setState(() => _busy = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: InlineFailure(error: e)),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = ref.watch(stringsProvider);
    final auth = ref.watch(authControllerProvider);
    final alert = widget.alert;

    final severity = alert['severity']?.toString();
    final colour = severityColour(severity);
    final read = alert['is_read'] == true || alert['read_at'] != null;

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                  decoration: BoxDecoration(
                    color: colour,
                    borderRadius: BorderRadius.circular(4),
                  ),
                  child: Text(
                    (severity ?? 'INFO').toUpperCase(),
                    style: const TextStyle(
                        color: Colors.white,
                        fontSize: 10,
                        fontWeight: FontWeight.w800,
                        letterSpacing: 0.6),
                  ),
                ),
                const Spacer(),
                if (read)
                  Text(t.acknowledged,
                      style: Theme.of(context).textTheme.bodySmall),
              ],
            ),
            const SizedBox(height: 10),
            Text(
              (alert['title'] ?? alert['source_tag'] ?? '—').toString(),
              style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
            ),
            if (alert['message'] != null) ...[
              const SizedBox(height: 6),
              Text(alert['message'].toString(),
                  style: Theme.of(context).textTheme.bodyMedium),
            ],
            if (alert['created_at'] != null) ...[
              const SizedBox(height: 8),
              Text(alert['created_at'].toString(),
                  style: Theme.of(context).textTheme.bodySmall),
            ],
            // Gated: alerts:read without alerts:acknowledge is a real
            // combination (RCS_OFFICER, RNP_PATROL, RDF_BORDER_OFFICER).
            if (!read && auth.can('alerts:acknowledge')) ...[
              const SizedBox(height: 12),
              OutlinedButton(
                onPressed: _busy ? null : _acknowledge,
                child: _busy
                    ? const SizedBox(
                        width: 16,
                        height: 16,
                        child: CircularProgressIndicator(strokeWidth: 2))
                    : Text(t.acknowledge),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
