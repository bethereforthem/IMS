/// Who is signed in, and what they may see.
///
/// Replaces the earlier version, which decoded the JWT by hand and stored eight
/// separate secure-storage keys. Two things changed: the identity now comes from
/// the login response's `user` object (the backend stating who this is, rather
/// than us reading its token format), and it is stored as one record — eight keys
/// written non-atomically can half-succeed and leave a session with a role but no
/// clearance.
library;

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../config/app_config.dart';
import '../location/location_service.dart';
import '../network/api_client.dart';
import '../network/api_failure.dart';
import '../rbac/rbac.dart';
import 'token_store.dart';

final tokenStoreProvider = Provider<TokenStore>((ref) => TokenStore());

final imsApiProvider = Provider<ImsApi>((ref) {
  final api = ImsApi(
    baseUrl: ref.watch(apiBaseUrlProvider),
    store: ref.watch(tokenStoreProvider),
    location: ref.watch(locationServiceProvider),
  );
  // A refresh that rotated the session, or one that failed and ended it, must
  // reach the router. Without this the app keeps rendering a signed-in shell
  // against a session the API client has already discarded.
  api.onSessionChanged = (session) {
    ref.read(authControllerProvider.notifier)._adoptExternal(session);
  };
  return api;
});

/// What the app knows about the current user.
class AuthState {
  final Session? session;

  /// True only while a stored session is being read at startup. The router must
  /// not decide anything during this window or it will bounce a signed-in
  /// officer to the login screen on every cold start.
  final bool restoring;

  const AuthState({this.session, this.restoring = false});

  bool get isSignedIn => session != null;

  String get role => session?.role ?? '';

  String get clearance => session?.clearanceLevel ?? 'UNCLASSIFIED';

  Institution get institution => institutionForRole(session?.role);

  Set<String> get permissions => permissionsForRole(session?.role);

  /// Whether the app should offer a feature. Gates navigation only — the server
  /// enforces the real thing on every endpoint.
  bool can(String permission) => permissions.contains(permission);

  bool canAny(Iterable<String> perms) => perms.any(permissions.contains);

  /// Whether a record classified [level] is readable at this clearance.
  bool canRead(String? level) => canReadClassification(clearance, level);

  /// Policies must be accepted before the app is usable, mirroring the web gate.
  bool get mustAcceptPolicies =>
      session != null && !session!.hasAcceptedPolicies;
}

/// Sign-in outcomes that the UI must tell apart.
sealed class LoginOutcome {
  const LoginOutcome();
}

class LoginSucceeded extends LoginOutcome {
  final Session session;
  const LoginSucceeded(this.session);
}

/// The badge or password was wrong — the backend said so.
class LoginRejected extends LoginOutcome {
  final String message;
  const LoginRejected(this.message);
}

/// The backend was never reached, so nothing was checked. Distinct from
/// [LoginRejected] on purpose: conflating the two is the bug that made a correct
/// badge look wrong for 90 seconds after every restart.
class LoginUnreachable extends LoginOutcome {
  final FailureKind kind;
  const LoginUnreachable(this.kind);
}

/// The credentials were right but this role has no mobile surface.
class LoginNoMobileSurface extends LoginOutcome {
  final String role;
  const LoginNoMobileSurface(this.role);
}

class AuthController extends Notifier<AuthState> {
  @override
  AuthState build() {
    return const AuthState(restoring: true);
  }

  /// Read any stored session. Called once at startup.
  Future<void> restore() async {
    final api = ref.read(imsApiProvider);
    final session = await api.restore();
    state = AuthState(session: session, restoring: false);
  }

  /// Give up on restoring and present as signed out.
  ///
  /// The router refuses to decide anything while `restoring` is true, so a
  /// restore that threw would otherwise leave the app frozen on whatever the
  /// first frame was — which is how a keystore failure became a blank screen.
  void abandonRestore() {
    state = const AuthState(restoring: false);
  }

  Future<LoginOutcome> login({
    required String badgeNumber,
    required String password,
  }) async {
    final api = ref.read(imsApiProvider);
    try {
      final session = await api.login(
        badgeNumber: badgeNumber.trim(),
        password: password,
      );

      if (!roleHasMobileSurface(session.role)) {
        // Do not leave them holding a session for an app that has nothing to
        // show them; end it server-side too.
        await api.logout();
        state = const AuthState();
        return LoginNoMobileSurface(session.role);
      }

      state = AuthState(session: session);
      return LoginSucceeded(session);
    } on ApiFailure catch (f) {
      if (f.isUnreachable) return LoginUnreachable(f.kind);
      return LoginRejected(
        f.message ?? 'Sign-in was refused. Check the badge number and password.',
      );
    }
  }

  Future<void> logout() async {
    await ref.read(imsApiProvider).logout();
    state = const AuthState();
  }

  /// The API client rotated or dropped the session without the UI asking.
  void _adoptExternal(Session? session) {
    if (session == null) {
      state = const AuthState();
    } else {
      state = AuthState(session: session);
    }
  }

  /// Record that the policy gate has been satisfied for this session.
  void markPoliciesAccepted() {
    final s = state.session;
    if (s == null) return;
    state = AuthState(session: s.copyWith(hasAcceptedPolicies: true));
  }
}

final authControllerProvider =
    NotifierProvider<AuthController, AuthState>(AuthController.new);

/// Convenience for widgets that only need a permission answer.
final canProvider = Provider.family<bool, String>((ref, permission) {
  return ref.watch(authControllerProvider).can(permission);
});
