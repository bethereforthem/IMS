/// Where the app points.
///
/// Shown when no server address is configured. Without this the first sign-in
/// attempt fails as a timeout against an empty host, which is indistinguishable
/// from an outage and gives the officer nothing to act on.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/config/settings_store.dart';
import '../../../core/i18n/strings.dart';
import '../../../core/network/backend_health.dart';

class ServerSetupScreen extends ConsumerStatefulWidget {
  const ServerSetupScreen({super.key});

  @override
  ConsumerState<ServerSetupScreen> createState() => _ServerSetupScreenState();
}

class _ServerSetupScreenState extends ConsumerState<ServerSetupScreen> {
  final _controller = TextEditingController();
  bool _testing = false;
  BackendHealth? _result;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  /// Probe before saving. An address that is merely well-formed is not an
  /// address that works, and finding that out at the next sign-in — with the
  /// person already standing there — is too late.
  Future<void> _test() async {
    final raw = _controller.text;
    if (!SettingsStore.looksValid(raw)) return;

    setState(() {
      _testing = true;
      _result = null;
    });

    final normalised = SettingsStore.normaliseApiUrl(raw);
    final health = await BackendHealthProbe(normalised).probe();

    if (!mounted) return;
    setState(() {
      _testing = false;
      _result = health;
      _controller.text = normalised;
    });
  }

  Future<void> _save() async {
    await ref
        .read(settingsStoreProvider)
        .setApiUrl(SettingsStore.normaliseApiUrl(_controller.text));
    if (!mounted) return;
    // The base URL is read once at startup and injected into the provider graph,
    // so a change takes effect on restart. Saying so is better than appearing to
    // apply it and then behaving as though it had not.
    showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(ref.read(stringsProvider).serverAddress),
        content: const Text('Saved. Close and reopen the app to apply it.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: Text(ref.read(stringsProvider).close),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = ref.watch(stringsProvider);
    final valid = SettingsStore.looksValid(_controller.text);

    return Scaffold(
      appBar: AppBar(title: Text(t.serverAddress)),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(t.serverAddressMissing,
                  style: Theme.of(context).textTheme.bodyLarge),
              const SizedBox(height: 24),
              TextField(
                controller: _controller,
                autocorrect: false,
                keyboardType: TextInputType.url,
                decoration: InputDecoration(
                  labelText: t.serverAddress,
                  hintText: t.serverAddressHint,
                  prefixIcon: const Icon(Icons.dns_outlined),
                ),
                onChanged: (_) => setState(() => _result = null),
              ),
              const SizedBox(height: 8),
              Text(
                'The app connects directly to the Spring Boot service on port '
                '8080. It does not go through the web server.',
                style: Theme.of(context).textTheme.bodySmall,
              ),
              const SizedBox(height: 20),
              OutlinedButton.icon(
                onPressed: valid && !_testing ? _test : null,
                icon: _testing
                    ? const SizedBox(
                        width: 16,
                        height: 16,
                        child: CircularProgressIndicator(strokeWidth: 2))
                    : const Icon(Icons.network_check),
                label: Text(_testing ? t.loading : 'Test connection'),
              ),
              if (_result != null) ...[
                const SizedBox(height: 16),
                _ProbeResult(health: _result!),
              ],
              const SizedBox(height: 24),
              // Saving is allowed even when the probe fails: a deployment may be
              // configured before the server is up, and refusing to save would
              // strand the officer with no way to record the address.
              ElevatedButton(
                onPressed: valid ? _save : null,
                child: const Text('Save address'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ProbeResult extends ConsumerWidget {
  final BackendHealth health;
  const _ProbeResult({required this.health});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);
    final scheme = Theme.of(context).colorScheme;

    final (icon, text, colour) = switch (health.status) {
      BackendStatus.up => (Icons.check_circle, 'Server reachable and ready', scheme.primary),
      BackendStatus.starting => (Icons.hourglass_top, t.backendStarting, scheme.tertiary),
      BackendStatus.unreachable => (Icons.cloud_off, t.backendUnreachable, scheme.error),
      BackendStatus.unknown => (Icons.help_outline, t.unknown, scheme.outline),
    };

    return Row(
      children: [
        Icon(icon, color: colour, size: 20),
        const SizedBox(width: 10),
        Expanded(child: Text(text, style: TextStyle(color: colour))),
      ],
    );
  }
}
