/// The client half of `POST /api/v1/identity/verify`.
///
/// One method per verification method, rather than one function taking a
/// discriminator, because each one has a different required identifier and
/// getting that wrong is a 400 at a checkpoint. The type system should refuse a
/// face scan with no embedding before the network does.
library;

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/auth/auth_provider.dart';
import '../../../core/location/location_service.dart';
import '../../../core/network/api_client.dart';
import 'identity_models.dart';

class IdentityRepository {
  final ImsApi _api;
  final LocationService _location;

  IdentityRepository(this._api, this._location);

  /// `device_type` tells the verification log what produced the attempt. The
  /// backend records it; it is not a permission.
  static const _deviceType = 'MOBILE';

  Future<VerificationResult> _verify(
    VerificationMethod method,
    Map<String, dynamic> identifier,
  ) async {
    // Warm a fix so the audit trail carries a position, but never wait on it.
    _location.warm();
    final body = await _api.postMap('/identity/verify', body: {
      'method': method.wire,
      'device_type': _deviceType,
      ...identifier,
    });
    return VerificationResult.fromJson(body, method);
  }

  /// A scanned national ID. Takes the **hash**, never the digits — the scanner
  /// hashes on device and [ScannedDocument] has nowhere to put the plaintext.
  Future<VerificationResult> byIdScan(String nationalIdHash) =>
      _verify(VerificationMethod.idScan, {'national_id_hash': nationalIdHash});

  /// Typed digits. The universal fallback, and where every other method degrades
  /// to. Hashed on the device here too: the backend accepts `national_id` and
  /// hashes it as its first act, but there is no reason to put the digits on the
  /// wire when we can avoid it.
  Future<VerificationResult> byManualId(String rawDigits) => _verify(
        VerificationMethod.manualId,
        {'national_id_hash': hashNationalId(rawDigits)},
      );

  Future<VerificationResult> byPassport(String passport) =>
      _verify(VerificationMethod.passportScan, {'passport': passport});

  Future<VerificationResult> byName(String fullName) =>
      _verify(VerificationMethod.nameSearch, {'full_name': fullName});

  Future<VerificationResult> byPhone(String phone) =>
      _verify(VerificationMethod.phoneSearch, {'phone': phone});

  /// A face probe. The vector is extracted on this device; the server runs no
  /// model. Returns candidates for a human to confirm, never an identification.
  Future<VerificationResult> byFace(List<double> embedding) =>
      _verify(VerificationMethod.faceScan, {'embedding': embedding});

  /// The step that turns a proposal into something the system may act on.
  ///
  /// Deliberately a separate call from the match: a confirmation that could ride
  /// along in the same request would be sent by a client that had decided on the
  /// officer's behalf.
  Future<Map<String, dynamic>> confirm({
    required String verificationId,
    required String subjectId,
  }) =>
      _api.postMap('/identity/confirm', body: {
        'verification_id': verificationId,
        'subject_id': subjectId,
      });

  Future<IdentityCapabilities> capabilities() async {
    final body = await _api.getMap('/identity/capabilities');
    return IdentityCapabilities.fromJson(body);
  }
}

final identityRepositoryProvider = Provider<IdentityRepository>((ref) {
  return IdentityRepository(
    ref.watch(imsApiProvider),
    ref.watch(locationServiceProvider),
  );
});

/// Server capabilities, fetched once per sign-in. Cached because every identity
/// screen needs the threshold and the model name, and none of them should each
/// make their own call.
final identityCapabilitiesProvider =
    FutureProvider<IdentityCapabilities>((ref) async {
  return ref.watch(identityRepositoryProvider).capabilities();
});
