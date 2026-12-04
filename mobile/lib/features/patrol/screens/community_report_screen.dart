/// Filing a community report.
///
/// `POST /patrol/report` resolves the person against the register — by National
/// ID hash first, then by exact name — and creates a record if they are unknown.
/// The plaintext ID is never stored: the profile note keeps only a masked form.
///
/// This screen captures the core of the mandated civil profile. The full
/// twenty-field form the web offers is a Package 2 item; what is here is the
/// subset a village leader can realistically complete on a handset, standing
/// outside, and it maps onto the same `person` object the backend already reads.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/auth/auth_provider.dart';
import '../../../core/i18n/strings.dart';
import '../../../core/location/location_service.dart';
import '../../../shared/widgets/failure_view.dart';
import '../../../shared/widgets/ims_scaffold.dart';

/// Matches the insecurity types the community channel records.
const _insecurityTypes = <String>[
  'SUSPICIOUS_PERSON',
  'THEFT',
  'DRUG_ACTIVITY',
  'GENDER_BASED_VIOLENCE',
  'UNREGISTERED_NEWCOMER',
  'PUBLIC_DISORDER',
  'PROPERTY_DISPUTE',
  'OTHER',
];

class CommunityReportScreen extends ConsumerStatefulWidget {
  const CommunityReportScreen({super.key});

  @override
  ConsumerState<CommunityReportScreen> createState() =>
      _CommunityReportScreenState();
}

class _CommunityReportScreenState extends ConsumerState<CommunityReportScreen> {
  final _formKey = GlobalKey<FormState>();

  final _name = TextEditingController();
  final _nid = TextEditingController();
  final _phone = TextEditingController();
  final _address = TextEditingController();
  final _description = TextEditingController();
  final _place = TextEditingController();

  String _type = _insecurityTypes.first;
  bool _busy = false;
  Object? _error;
  Map<String, dynamic>? _submitted;

  @override
  void initState() {
    super.initState();
    ref.read(locationServiceProvider).warm();
  }

  @override
  void dispose() {
    for (final c in [_name, _nid, _phone, _address, _description, _place]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _submit() async {
    if (!(_formKey.currentState?.validate() ?? false)) return;

    setState(() {
      _busy = true;
      _error = null;
    });

    // A report is *placed*. Unlike the audit headers this one waits briefly,
    // because the coordinates are part of the record an officer will be sent to.
    final fix = await ref
        .read(locationServiceProvider)
        .current(timeout: const Duration(seconds: 5));

    try {
      final body = await ref.read(imsApiProvider).postMap(
        '/patrol/report',
        body: {
          'insecurity_type': _type,
          'description': _description.text.trim(),
          'person': {
            'full_name': _name.text.trim(),
            if (_nid.text.trim().isNotEmpty)
              'national_id': _nid.text.replaceAll(RegExp(r'\D'), ''),
            if (_phone.text.trim().isNotEmpty) 'telephone': _phone.text.trim(),
            if (_address.text.trim().isNotEmpty)
              'residential_address': _address.text.trim(),
          },
          if (fix != null) 'location_lat': fix.latitude,
          if (fix != null) 'location_lng': fix.longitude,
          if (_place.text.trim().isNotEmpty)
            'location_description': _place.text.trim(),
        },
      );

      if (!mounted) return;
      setState(() {
        _busy = false;
        _submitted = body;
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

    if (_submitted != null) {
      return ImsScaffold(
        title: t.communityReport,
        body: _Submitted(result: _submitted!),
      );
    }

    final locationAvailable =
        ref.watch(locationServiceProvider).lastKnown != null;

    return ImsScaffold(
      title: t.communityReport,
      body: Form(
        key: _formKey,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            DropdownButtonFormField<String>(
              initialValue: _type,
              decoration: const InputDecoration(labelText: 'What happened'),
              items: [
                for (final type in _insecurityTypes)
                  DropdownMenuItem(
                    value: type,
                    child: Text(type.replaceAll('_', ' ').toLowerCase()),
                  ),
              ],
              onChanged: (v) => setState(() => _type = v ?? _type),
            ),
            const SizedBox(height: 16),
            TextFormField(
              controller: _description,
              maxLines: 4,
              decoration: const InputDecoration(
                labelText: 'Description',
                alignLabelWithHint: true,
              ),
              validator: (v) => (v == null || v.trim().length < 10)
                  ? 'Describe what you observed'
                  : null,
            ),

            const SizedBox(height: 24),
            Text('PERSON',
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 0.8,
                  color: Theme.of(context).colorScheme.onSurfaceVariant,
                )),
            const SizedBox(height: 12),

            TextFormField(
              controller: _name,
              textCapitalization: TextCapitalization.words,
              decoration: InputDecoration(labelText: t.fullName),
              validator: (v) => (v == null || v.trim().length < 3)
                  ? 'A full name is required'
                  : null,
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: _nid,
              keyboardType: TextInputType.number,
              inputFormatters: [
                FilteringTextInputFormatter.allow(RegExp(r'[\d\s-]')),
              ],
              decoration: InputDecoration(
                labelText: '${t.nationalId} (optional)',
                helperText: 'Improves the match against the register',
                helperMaxLines: 2,
              ),
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: _phone,
              keyboardType: TextInputType.phone,
              decoration:
                  InputDecoration(labelText: '${t.phoneNumber} (optional)'),
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: _address,
              decoration: const InputDecoration(
                  labelText: 'Residential address (optional)'),
            ),

            const SizedBox(height: 24),
            TextFormField(
              controller: _place,
              decoration: const InputDecoration(
                labelText: 'Where (optional)',
                prefixIcon: Icon(Icons.place_outlined),
              ),
            ),
            if (!locationAvailable) ...[
              const SizedBox(height: 8),
              Text(t.locationUnavailable,
                  style: Theme.of(context).textTheme.bodySmall),
            ],

            if (_error != null) ...[
              const SizedBox(height: 16),
              InlineFailure(error: _error!),
            ],

            const SizedBox(height: 24),
            ElevatedButton(
              onPressed: _busy ? null : _submit,
              child: _busy
                  ? const SizedBox(
                      width: 20,
                      height: 20,
                      child: CircularProgressIndicator(
                          strokeWidth: 2, color: Colors.white))
                  : Text(t.submitReport),
            ),
          ],
        ),
      ),
    );
  }
}

class _Submitted extends ConsumerWidget {
  final Map<String, dynamic> result;
  const _Submitted({required this.result});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);
    final matched = result['matched_existing_record'] == true;
    final alerted = result['alert_generated'] == true;

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        const SizedBox(height: 16),
        const Icon(Icons.check_circle_outline, size: 56),
        const SizedBox(height: 16),
        Text(t.reportSubmitted,
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.titleLarge),
        const SizedBox(height: 24),
        SectionCard(
          title: 'What happened to it',
          child: Column(
            children: [
              FactRow(
                label: 'Register',
                value: matched
                    ? 'Matched an existing record'
                    : 'A new record was created',
              ),
              FactRow(
                label: 'Alert raised',
                value: alerted
                    ? 'Yes — the police have been notified'
                    : 'No',
              ),
              FactRow(
                  label: 'Reference', value: result['source_tag']?.toString()),
            ],
          ),
        ),
      ],
    );
  }
}
