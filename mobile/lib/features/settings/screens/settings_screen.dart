/// Settings, sign-out, and what this handset is actually connected to.
///
/// The diagnostics block is deliberate. When something does not work in the
/// field the first question is always "which server, and is it up" — and an
/// officer with no answer to that reports it as "the app is broken", which sends
/// everyone looking in the wrong place.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/config/app_config.dart';
import '../../../core/config/settings_store.dart';
import '../../../core/i18n/strings.dart';
import '../../../core/location/location_service.dart';
import '../../../core/network/backend_health.dart';
import '../../../shared/widgets/ims_scaffold.dart';

class SettingsScreen extends ConsumerWidget {
  const SettingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);
    final health = ref.watch(backendHealthProvider).valueOrNull;
    final location = ref.watch(locationServiceProvider);

    return ImsScaffold(
      title: t.settings,
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          SectionCard(
            title: t.theme,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SegmentedButton<ThemeMode>(
                  segments: [
                    ButtonSegment(
                      value: ThemeMode.light,
                      icon: const Icon(Icons.light_mode_outlined),
                      label: Text(t.themeLight),
                    ),
                    ButtonSegment(
                      value: ThemeMode.dark,
                      icon: const Icon(Icons.dark_mode_outlined),
                      label: Text(t.themeDark),
                    ),
                    ButtonSegment(
                      value: ThemeMode.system,
                      icon: const Icon(Icons.phone_android),
                      label: Text(t.themeSystem),
                    ),
                  ],
                  selected: {ref.watch(themeModeProvider)},
                  showSelectedIcon: false,
                  onSelectionChanged: (s) async {
                    final mode = s.first;
                    // Applied immediately — the officer sees the change while
                    // the picker is still under their thumb — then persisted.
                    ref.read(themeModeProvider.notifier).state = mode;
                    await ref.read(settingsStoreProvider).setThemeMode(mode);
                  },
                ),
                if (ref.watch(themeModeProvider) == ThemeMode.system) ...[
                  const SizedBox(height: 10),
                  Text(
                    t.themeSystemHint,
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 12),

          SectionCard(
            title: t.language,
            // RadioGroup rather than per-tile groupValue/onChanged, both
            // deprecated after 3.32.
            child: RadioGroup<String>(
              groupValue: ref.watch(localeCodeProvider),
              onChanged: (v) async {
                if (v == null) return;
                ref.read(localeCodeProvider.notifier).state = v;
                await ref.read(settingsStoreProvider).setLocaleCode(v);
              },
              child: Column(
                children: [
                  for (final code in const ['en', 'rw', 'fr'])
                    RadioListTile<String>(
                      contentPadding: EdgeInsets.zero,
                      value: code,
                      title: Text(ImsStrings.of(code).localeName),
                    ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),

          // Who is signed in lives on the Profile screen (top right), not here.
          // Settings is about the device; Profile is about the officer.
          SectionCard(
            title: 'Connection',
            trailing: AppConfig.lockApiUrl
                ? null
                : TextButton(
                    onPressed: () => context.push('/server'),
                    child: const Text('Change'),
                  ),
            child: Column(
              children: [
                FactRow(
                    label: t.serverAddress,
                    value: ref.watch(apiBaseUrlProvider)),
                FactRow(
                  label: 'Status',
                  value: switch (health?.status) {
                    BackendStatus.up => 'Reachable and ready',
                    BackendStatus.starting => t.backendStarting,
                    BackendStatus.unreachable => t.backendUnreachable,
                    _ => t.loading,
                  },
                ),
                FactRow(
                  label: 'Location',
                  value: switch (location.availability) {
                    LocationAvailability.available => 'Available',
                    LocationAvailability.denied => 'Permission refused',
                    LocationAvailability.deniedForever =>
                      'Refused — enable it in system settings',
                    LocationAvailability.serviceDisabled =>
                      'Location services are switched off',
                    LocationAvailability.unknown => 'Not yet requested',
                  },
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
