/// Face scan.
///
/// Advisory, always. The response is hardcoded `identified: false` and
/// `requires_human_confirmation: true` server-side whatever the score, and the
/// outcome recorded is CANDIDATES, never RESOLVED. Nothing here raises an alert
/// or writes a sighting, even against a candidate whose status is WANTED — an
/// alert naming a person is an operational act taken against them, and a
/// similarity score is not grounds for one.
///
/// Confirmation is a separate call (`POST /identity/confirm`) made by a named
/// officer. That is what the system may act on.
///
/// **With no model installed this screen says so and offers the alternatives.**
/// It does not fabricate a vector. A fabricated embedding would not fail
/// visibly — it would propose candidates, and an officer would be shown another
/// citizen's record.
library;

import 'dart:async';

import 'package:camera/camera.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/i18n/strings.dart';
import '../../../core/location/location_service.dart';
import '../../../shared/widgets/failure_view.dart';
import '../../../shared/widgets/ims_scaffold.dart';
import '../data/face_embedder.dart';
import '../data/identity_models.dart';
import '../data/identity_repository.dart';
import '../widgets/verification_result_view.dart';

class FaceScanScreen extends ConsumerStatefulWidget {
  const FaceScanScreen({super.key});

  @override
  ConsumerState<FaceScanScreen> createState() => _FaceScanScreenState();
}

class _FaceScanScreenState extends ConsumerState<FaceScanScreen> {
  CameraController? _camera;
  final _embedder = FaceEmbedder();

  bool _initialising = true;
  bool _busy = false;
  String? _cameraError;
  FaceEmbedderState? _embedderState;

  VerificationResult? _result;
  Object? _error;
  String? _notice;

  @override
  void initState() {
    super.initState();
    _setUp();
    ref.read(locationServiceProvider).warm();
  }

  Future<void> _setUp() async {
    // Load the model against the dimension the SERVER says it scores. A client
    // that assumed 512 would silently disagree the day the deployment retunes.
    final caps = await ref.read(identityCapabilitiesProvider.future);
    final embedderState =
        await _embedder.load(expectedDimension: caps.faceEmbeddingDimension);

    if (!mounted) return;
    if (!embedderState.isReady) {
      setState(() {
        _embedderState = embedderState;
        _initialising = false;
      });
      return;
    }

    try {
      final cameras = await availableCameras();
      final front = cameras.firstWhere(
        (c) => c.lensDirection == CameraLensDirection.front,
        orElse: () => cameras.first,
      );
      final controller = CameraController(
        front,
        ResolutionPreset.high,
        enableAudio: false,
      );
      await controller.initialize();
      if (!mounted) return;
      setState(() {
        _camera = controller;
        _embedderState = embedderState;
        _initialising = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _cameraError = '$e';
        _initialising = false;
      });
    }
  }

  @override
  void dispose() {
    _camera?.dispose();
    unawaited(_embedder.dispose());
    super.dispose();
  }

  Future<void> _capture() async {
    final camera = _camera;
    if (camera == null || _busy) return;

    setState(() {
      _busy = true;
      _error = null;
      _notice = null;
    });

    try {
      final shot = await camera.takePicture();
      final faces = await _embedder.detect(shot.path);

      if (!mounted) return;

      if (faces.isEmpty) {
        setState(() {
          _busy = false;
          _notice = 'No face found in the frame.';
        });
        return;
      }
      if (faces.length > 1) {
        // Picking the largest would silently choose who is being checked.
        setState(() {
          _busy = false;
          _notice = 'More than one face in the frame. '
              'Frame one person at a time.';
        });
        return;
      }
      if (!faces.first.isWellPosed) {
        // A bad pose returns "no match", which reads as "not in the register"
        // when it means "hold the camera straight".
        setState(() {
          _busy = false;
          _notice = 'Face is turned too far. Ask the person to look straight '
              'at the camera.';
        });
        return;
      }

      final embedding = await _embedder.embed(shot.path, faces.first);
      if (!mounted) return;

      if (embedding == null) {
        setState(() {
          _busy = false;
          _notice = ref.read(stringsProvider).faceModelMissing;
        });
        return;
      }

      final result =
          await ref.read(identityRepositoryProvider).byFace(embedding);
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
        _notice = null;
      });

  @override
  Widget build(BuildContext context) {
    final t = ref.watch(stringsProvider);

    return ImsScaffold(
      title: t.methodFaceScan,
      body: _body(t),
    );
  }

  Widget _body(ImsStrings t) {
    if (_result != null) {
      return VerificationResultView(result: _result!, onScanAgain: _reset);
    }
    if (_error != null) {
      return FailureView(error: _error!, onRetry: _reset);
    }
    if (_initialising) {
      return const Center(child: CircularProgressIndicator());
    }

    final state = _embedderState;
    if (state != null && !state.isReady) {
      return _FaceUnavailable(state: state);
    }
    if (_cameraError != null || _camera == null) {
      return _FaceUnavailable(
        state: const FaceEmbedderState(FaceEmbedderStatus.modelMissing),
        cameraDetail: _cameraError,
      );
    }

    return Stack(
      fit: StackFit.expand,
      children: [
        CameraPreview(_camera!),
        Center(
          child: Container(
            width: 240,
            height: 300,
            decoration: BoxDecoration(
              border: Border.all(color: Colors.white, width: 3),
              borderRadius: BorderRadius.circular(140),
            ),
          ),
        ),
        Positioned(
          left: 0,
          right: 0,
          bottom: 0,
          child: Container(
            padding: const EdgeInsets.fromLTRB(24, 16, 24, 32),
            color: Colors.black.withValues(alpha: 0.65),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                // The advisory framing appears BEFORE the capture, not only on
                // the result. An officer should know what this can and cannot
                // settle before they point a camera at somebody.
                Text(
                  t.faceAdvisoryNotice,
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                      color: Colors.white70, fontSize: 12, height: 1.4),
                ),
                if (_notice != null) ...[
                  const SizedBox(height: 12),
                  Text(
                    _notice!,
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                        color: Colors.amber,
                        fontSize: 13,
                        fontWeight: FontWeight.w600),
                  ),
                ],
                const SizedBox(height: 16),
                ElevatedButton.icon(
                  onPressed: _busy ? null : _capture,
                  icon: _busy
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(
                              strokeWidth: 2, color: Colors.white))
                      : const Icon(Icons.face),
                  label: Text(_busy ? t.scanning : t.methodFaceScan),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

/// The honest unavailable state. Always names what to do instead.
class _FaceUnavailable extends ConsumerWidget {
  final FaceEmbedderState state;
  final String? cameraDetail;

  const _FaceUnavailable({required this.state, this.cameraDetail});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);

    final detail = cameraDetail != null
        ? t.cameraUnavailable
        : switch (state.status) {
            FaceEmbedderStatus.modelMissing => t.faceModelMissing,
            FaceEmbedderStatus.modelMismatch => state.detail ??
                'The installed face model does not match what the server scores.',
            FaceEmbedderStatus.modelInvalid =>
              state.detail ?? 'The face model could not be loaded.',
            FaceEmbedderStatus.ready => '',
          };

    return ListView(
      padding: const EdgeInsets.all(24),
      children: [
        const SizedBox(height: 24),
        const Icon(Icons.face_retouching_off_outlined, size: 48),
        const SizedBox(height: 16),
        Text(
          t.faceMatchUnavailable,
          textAlign: TextAlign.center,
          style: Theme.of(context).textTheme.titleMedium,
        ),
        const SizedBox(height: 10),
        Text(
          detail,
          textAlign: TextAlign.center,
          style: Theme.of(context).textTheme.bodyMedium,
        ),
        const SizedBox(height: 32),

        // Every unavailable method names its alternatives. "Unavailable" alone
        // strands an officer who still has a person in front of them.
        ElevatedButton.icon(
          onPressed: () => context.pushReplacement('/identity/scan-id'),
          icon: const Icon(Icons.credit_card),
          label: Text(t.methodIdScan),
        ),
        const SizedBox(height: 12),
        OutlinedButton.icon(
          onPressed: () => context.pushReplacement('/identity/manual'),
          icon: const Icon(Icons.keyboard_outlined),
          label: Text(t.methodManualId),
        ),
      ],
    );
  }
}
