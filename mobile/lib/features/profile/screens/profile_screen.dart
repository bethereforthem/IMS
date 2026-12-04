/// Who the app currently believes you are, and how to stop being them.
///
/// Split out of Settings deliberately. Settings is about the device — language,
/// which server it points at. This is about the officer, and on a handset that
/// may be shared or handed over mid-shift, "who am I signed in as" is a question
/// that deserves its own screen rather than a heading buried in preferences.
///
/// Clearance is shown prominently because it silently determines what the
/// register returns. An officer who does not know their own level reads a
/// withheld record as an absent one.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/auth/auth_provider.dart';
import '../../../core/i18n/strings.dart';
import '../../../core/theme/ims_theme.dart';
import '../../../shared/widgets/app_shell.dart';
import '../../../shared/widgets/ims_scaffold.dart';

class ProfileScreen extends ConsumerWidget {
  const ProfileScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);
    final auth = ref.watch(authControllerProvider);
    final session = auth.session;
    final accent = ImsColors.accentFor(auth.institution);

    if (session == null) {
      return Scaffold(
        appBar: AppBar(title: Text(t.settings)),
        body: Center(child: Text(t.signInTitle)),
      );
    }

    return Scaffold(
      appBar: AppBar(title: Text(session.fullName.isEmpty
          ? session.badgeNumber
          : session.fullName)),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Center(
            child: Column(
              children: [
                CircleAvatar(
                  radius: 40,
                  backgroundColor: accent,
                  child: Text(
                    initialsFor(session.fullName, session.badgeNumber),
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 28,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
                const SizedBox(height: 14),
                Text(
                  session.fullName.isEmpty ? session.badgeNumber : session.fullName,
                  style: const TextStyle(
                      fontSize: 20, fontWeight: FontWeight.w700),
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 4),
                Text(
                  institutionLabel(auth.institution),
                  style: Theme.of(context).textTheme.bodySmall,
                  textAlign: TextAlign.center,
                ),
              ],
            ),
          ),
          const SizedBox(height: 24),

          SectionCard(
            title: 'Identity',
            child: Column(
              children: [
                FactRow(label: t.badgeNumber, value: session.badgeNumber),
                FactRow(
                    label: 'Role',
                    value: session.role.replaceAll('_', ' ')),
                FactRow(label: t.institution, value: session.institution),
              ],
            ),
          ),
          const SizedBox(height: 12),

          SectionCard(
            title: 'Access',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Text('Clearance',
                        style: TextStyle(
                          fontSize: 13,
                          color: Theme.of(context).colorScheme.onSurfaceVariant,
                        )),
                    const Spacer(),
                    Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 10, vertical: 4),
                      decoration: BoxDecoration(
                        color: accent.withValues(alpha: 0.12),
                        borderRadius: BorderRadius.circular(5),
                      ),
                      child: Text(
                        session.clearanceLevel.replaceAll('_', ' '),
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          letterSpacing: 0.5,
                          color: accent,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Text(
                  'Records classified above this level are withheld from you. '
                  'A withheld record is not the same as no record.',
                  style: Theme.of(context).textTheme.bodySmall,
                ),
                const Divider(height: 24),
                FactRow(
                  label: 'Permissions',
                  value: '${auth.permissions.length} granted',
                ),
              ],
            ),
          ),
          const SizedBox(height: 24),

          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(
              foregroundColor: Theme.of(context).colorScheme.error,
            ),
            onPressed: () async {
              final confirmed = await showDialog<bool>(
                context: context,
                builder: (context) => AlertDialog(
                  title: Text(t.signOut),
                  content: const Text(
                      'You will need your badge number and password to sign in again.'),
                  actions: [
                    TextButton(
                      onPressed: () => Navigator.pop(context, false),
                      child: Text(t.cancel),
                    ),
                    TextButton(
                      onPressed: () => Navigator.pop(context, true),
                      child: Text(t.signOut),
                    ),
                  ],
                ),
              );
              if (confirmed == true) {
                await ref.read(authControllerProvider.notifier).logout();
              }
            },
            icon: const Icon(Icons.logout),
            label: Text(t.signOut),
          ),
        ],
      ),
    );
  }
}
