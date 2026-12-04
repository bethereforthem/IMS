/// Typing the National ID.
///
/// The universal fallback: no camera, no peripheral, every platform, and where
/// every other method degrades to. It is therefore the one that must never be
/// unavailable, and the one whose validation must be forgiving of how people
/// actually write a Rwandan ID — in spaced groups.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/i18n/strings.dart';
import '../../../core/location/location_service.dart';
import '../../../shared/widgets/failure_view.dart';
import '../../../shared/widgets/ims_scaffold.dart';
import '../data/identity_models.dart';
import '../data/identity_repository.dart';
import '../widgets/verification_result_view.dart';

class IdentityManualScreen extends ConsumerStatefulWidget {
  const IdentityManualScreen({super.key});

  @override
  ConsumerState<IdentityManualScreen> createState() =>
      _IdentityManualScreenState();
}

class _IdentityManualScreenState extends ConsumerState<IdentityManualScreen> {
  final _controller = TextEditingController();
  bool _busy = false;
  VerificationResult? _result;
  Object? _error;

  /// The backend's floor. Below this it rejects with a 400 rather than searching
  /// — a short prefix would be an enumeration probe.
  static const _minDigits = 8;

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

  Future<void> _submit() async {
    final digits = nationalIdDigits(_controller.text);
    if (digits.length < _minDigits) return;

    setState(() {
      _busy = true;
      _error = null;
    });

    try {
      final result =
          await ref.read(identityRepositoryProvider).byManualId(digits);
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

    if (_result != null) {
      return ImsScaffold(
        title: t.methodManualId,
        body: VerificationResultView(result: _result!, onScanAgain: _reset),
      );
    }

    final digits = nationalIdDigits(_controller.text);
    final ready = digits.length >= _minDigits;

    return ImsScaffold(
      title: t.methodManualId,
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          TextField(
            controller: _controller,
            autofocus: true,
            keyboardType: TextInputType.number,
            // Digits only, but the length cap allows for the spaces people type
            // in groups — stripping happens at submit, not as they type, so the
            // cursor does not jump around under them.
            inputFormatters: [
              FilteringTextInputFormatter.allow(RegExp(r'[\d\s-]')),
              LengthLimitingTextInputFormatter(24),
            ],
            style: const TextStyle(fontSize: 22, letterSpacing: 2),
            decoration: InputDecoration(
              labelText: t.nationalId,
              hintText: '1 1990 8 0012345 6 78',
              prefixIcon: const Icon(Icons.badge_outlined),
              counterText: '${digits.length} digits',
            ),
            onChanged: (_) => setState(() {}),
            onSubmitted: (_) => ready && !_busy ? _submit() : null,
          ),
          const SizedBox(height: 8),
          Text(
            'The number is hashed on this device before it is sent. The digits '
            'themselves never leave the handset and are never stored.',
            style: Theme.of(context).textTheme.bodySmall,
          ),
          if (_error != null) ...[
            const SizedBox(height: 16),
            InlineFailure(error: _error!),
          ],
          const SizedBox(height: 24),
          ElevatedButton(
            onPressed: ready && !_busy ? _submit : null,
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
