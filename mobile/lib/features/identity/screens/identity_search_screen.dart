/// Name and telephone lookup.
///
/// This is the method most obviously shaped like a search box, and the one that
/// must least behave like one. The backend matches **exactly** — no prefix, no
/// wildcard, no candidate list — because a register that answers partial names
/// is a register that can be enumerated one letter at a time.
///
/// The UI says so plainly. An officer who expects a search box and gets one
/// result for an exact name will otherwise read "no match" as "not in the
/// register" when it actually means "not spelled that way".
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/i18n/strings.dart';
import '../../../core/location/location_service.dart';
import '../../../shared/widgets/failure_view.dart';
import '../../../shared/widgets/ims_scaffold.dart';
import '../data/identity_models.dart';
import '../data/identity_repository.dart';
import '../widgets/verification_result_view.dart';

enum SearchMode { name, phone }

class IdentitySearchScreen extends ConsumerStatefulWidget {
  final SearchMode mode;
  const IdentitySearchScreen({super.key, required this.mode});

  @override
  ConsumerState<IdentitySearchScreen> createState() =>
      _IdentitySearchScreenState();
}

class _IdentitySearchScreenState extends ConsumerState<IdentitySearchScreen> {
  final _controller = TextEditingController();
  bool _busy = false;
  VerificationResult? _result;
  Object? _error;

  // The backend's floors. Enforced here too so a too-short value is a disabled
  // button rather than a 400 the officer has to interpret.
  static const _minName = 3;
  static const _minPhoneDigits = 9;

  @override
  void initState() {
    super.initState();
    ref.read(locationServiceProvider).warm();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  bool get _ready {
    final value = _controller.text.trim();
    return widget.mode == SearchMode.name
        ? value.length >= _minName
        : nationalIdDigits(value).length >= _minPhoneDigits;
  }

  Future<void> _submit() async {
    if (!_ready) return;
    setState(() {
      _busy = true;
      _error = null;
    });

    try {
      final repository = ref.read(identityRepositoryProvider);
      final value = _controller.text.trim();
      final result = widget.mode == SearchMode.name
          ? await repository.byName(value)
          : await repository.byPhone(value);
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
        _controller.clear();
      });

  @override
  Widget build(BuildContext context) {
    final t = ref.watch(stringsProvider);
    final isName = widget.mode == SearchMode.name;
    final title = isName ? t.methodNameSearch : t.methodPhoneSearch;

    if (_result != null) {
      return ImsScaffold(
        title: title,
        body: VerificationResultView(result: _result!, onScanAgain: _reset),
      );
    }

    return ImsScaffold(
      title: title,
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          TextField(
            controller: _controller,
            autofocus: true,
            textCapitalization:
                isName ? TextCapitalization.words : TextCapitalization.none,
            keyboardType: isName ? TextInputType.name : TextInputType.phone,
            decoration: InputDecoration(
              labelText: isName ? t.fullName : t.phoneNumber,
              hintText: isName ? 'Exact full name as registered' : '+250 78…',
              prefixIcon:
                  Icon(isName ? Icons.person_outline : Icons.phone_outlined),
            ),
            onChanged: (_) => setState(() {}),
            onSubmitted: (_) => _ready && !_busy ? _submit() : null,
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
                    isName
                        ? 'Exact match only. A partial or misspelled name returns '
                            'nothing — that is not the same as the person being absent '
                            'from the register.'
                        : 'Exact match only. The number must be registered against '
                            'the record in full.',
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
          const SizedBox(height: 24),
          ElevatedButton(
            onPressed: _ready && !_busy ? _submit : null,
            child: _busy
                ? const SizedBox(
                    width: 20,
                    height: 20,
                    child: CircularProgressIndicator(
                        strokeWidth: 2, color: Colors.white))
                : Text(t.verify),
          ),
        ],
      ),
    );
  }
}
