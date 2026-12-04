/// The officer's position, for the audit trail and for field records.
///
/// Two rules govern everything here:
///
/// 1. **A request is never blocked on a GPS fix.** A checkpoint is exactly where
///    a fix takes 30 seconds or never arrives, and an identity check that waits
///    for one is an identity check that does not happen. Every audited call sends
///    the last known position if there is one and nothing if there is not — the
///    backend treats GPS as advisory and audits the action either way.
///
/// 2. **Refusal is a supported answer.** Permission denied is a state the app
///    works in, not an error it reports. What it must not do is silently continue
///    while a screen implies a position was recorded.
library;

import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';

class GeoFix {
  final double latitude;
  final double longitude;
  final double accuracyMetres;
  final DateTime takenAt;

  const GeoFix({
    required this.latitude,
    required this.longitude,
    required this.accuracyMetres,
    required this.takenAt,
  });

  Duration get age => DateTime.now().difference(takenAt);
}

enum LocationAvailability {
  /// Position available and recent.
  available,

  /// The officer declined, or the OS refused.
  denied,

  /// Denied permanently — only the system settings screen can undo it.
  deniedForever,

  /// Location services are switched off device-wide.
  serviceDisabled,

  /// Not asked yet.
  unknown,
}

class LocationService {
  GeoFix? _last;
  LocationAvailability _availability = LocationAvailability.unknown;
  Future<GeoFix?>? _inFlight;

  /// How stale a fix may be before it is worth asking for a new one. A patrol on
  /// foot does not move far in half a minute, and re-fixing on every request
  /// would flatten the battery over a shift.
  static const _staleAfter = Duration(seconds: 30);

  LocationAvailability get availability => _availability;

  /// The last known position, without waiting for anything. This is what the
  /// request interceptor uses.
  GeoFix? get lastKnown => _last;

  /// Ask for a fix, refreshing if the cached one is stale.
  ///
  /// Returns null rather than throwing when position is unavailable for any
  /// reason — callers decide what to say about it, and every caller must work
  /// without it.
  Future<GeoFix?> current({Duration? timeout}) async {
    if (_last != null && _last!.age < _staleAfter) return _last;
    // Coalesce concurrent callers onto one fix. Several screens asking at once
    // otherwise starts several GPS sessions.
    return _inFlight ??= _fix(timeout ?? const Duration(seconds: 10))
        .whenComplete(() => _inFlight = null);
  }

  Future<GeoFix?> _fix(Duration timeout) async {
    try {
      if (!await Geolocator.isLocationServiceEnabled()) {
        _availability = LocationAvailability.serviceDisabled;
        return _last;
      }

      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied) {
        permission = await Geolocator.requestPermission();
      }
      if (permission == LocationPermission.deniedForever) {
        _availability = LocationAvailability.deniedForever;
        return _last;
      }
      if (permission == LocationPermission.denied) {
        _availability = LocationAvailability.denied;
        return _last;
      }

      final position = await Geolocator.getCurrentPosition(
        locationSettings: LocationSettings(
          accuracy: LocationAccuracy.high,
          timeLimit: timeout,
        ),
      );

      _availability = LocationAvailability.available;
      _last = GeoFix(
        latitude: position.latitude,
        longitude: position.longitude,
        accuracyMetres: position.accuracy,
        takenAt: DateTime.now(),
      );
      return _last;
    } on TimeoutException {
      // A timed-out fix is not a failure state: keep whatever we had.
      return _last;
    } catch (_) {
      return _last;
    }
  }

  /// Start warming a fix without waiting for it. Called when a capture screen
  /// opens, so that by the time the officer has framed a document the position
  /// is already known.
  void warm() {
    unawaited(current());
  }
}

final locationServiceProvider = Provider<LocationService>((ref) => LocationService());
