/// The client half of `POST /api/v1/clearance-check`.
library;

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/auth/auth_provider.dart';
import '../../../core/location/location_service.dart';
import '../../../core/network/api_client.dart';
import 'clearance_models.dart';

class ClearanceRepository {
  final ImsApi _api;
  final LocationService _location;

  ClearanceRepository(this._api, this._location);

  /// Run a check with exactly one identifier.
  ///
  /// Position is sent in the body as well as in the audit headers, because a
  /// checkpoint check is *placed*: a hit on a wanted subject records a
  /// GPS-tagged sighting, and a sighting with no coordinates is a sighting
  /// nobody can act on. Unlike the header path this one waits briefly for a fix,
  /// since the location is part of the record rather than metadata about it.
  Future<ClearanceResult> check({
    required ClearanceIdentifier identifier,
    required String value,
    String? locationDescription,
  }) async {
    final fix = await _location.current(timeout: const Duration(seconds: 4));

    final body = await _api.postMap('/clearance-check', body: {
      identifier.wire: value.trim(),
      if (fix != null) 'location_lat': fix.latitude,
      if (fix != null) 'location_lng': fix.longitude,
      if (locationDescription != null && locationDescription.trim().isNotEmpty)
        'location_description': locationDescription.trim(),
    });

    return ClearanceResult.fromJson(body);
  }
}

final clearanceRepositoryProvider = Provider<ClearanceRepository>((ref) {
  return ClearanceRepository(
    ref.watch(imsApiProvider),
    ref.watch(locationServiceProvider),
  );
});
