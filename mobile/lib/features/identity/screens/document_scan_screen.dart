/// Camera capture for a national ID or a passport.
///
/// The scan produces a [ScannedDocument], which by construction cannot carry a
/// plaintext National ID — the digits are hashed inside the scanner. What the
/// officer is shown for confirmation is the masked form and, for a passport, the
/// MRZ-derived name and dates so a misread is visible before it is submitted.
library;

import 'dart:async';

import 'package:camera/camera.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/i18n/strings.dart';
import '../../../core/location/location_service.dart';
import '../../../core/network/api_failure.dart';
import '../../../shared/widgets/failure_view.dart';
import '../../../shared/widgets/ims_scaffold.dart';
import '../data/document_scanner.dart';
import '../data/identity_models.dart';
import '../data/identity_repository.dart';
import '../widgets/verification_result_view.dart';

class DocumentScanScreen extends ConsumerStatefulWidget {
  final ScanKind kind;
  const DocumentScanScreen({super.key, required this.kind});

  @override
  ConsumerState<DocumentScanScreen> createState() => _DocumentScanScreenState();
}

class _DocumentScanScreenState extends ConsumerState<DocumentScanScreen> {
  CameraController? _camera;
  final _scanner = DocumentScanner();

  bool _initialising = true;
  bool _busy = false;
  String? _cameraError;

  ScannedDocument? _document;
  VerificationResult? _result;
  Object? _error;

  @override
  void initState() {
    super.initState();
    _setUpCamera();
    // Warm a position while the officer frames the document, so the audit entry
    // carries one without the submit waiting on a fix.
    ref.read(locationServiceProvider).warm();
  }

  Future<void> _setUpCamera() async {
    try {
      final cameras = await availableCameras();
      final back = cameras.firstWhere(
        (c) => c.lensDirection == CameraLensDirection.back,
        orElse: () => cameras.first,
      );
      final controller = CameraController(
        back,
        // High rather than max: OCR needs detail, but a 4K frame costs seconds
        // to encode and decode on the handsets actually issued.
        ResolutionPreset.high,
        enableAudio: false,
      );
      await controller.initialize();
      if (!mounted) return;
      setState(() {
        _camera = controller;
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
    unawaited(_scanner.dispose());
    super.dispose();
  }

  Future<void> _capture() async {
    final camera = _camera;
    if (camera == null || _busy) return;

    setState(() {
      _busy = true;
      _error = null;
    });

    try {
      final shot = await camera.takePicture();
      final document = await _scanner.scan(shot.path, widget.kind);

      if (!mounted) return;
      if (document == null || !document.isUsable) {
        setState(() {
          _busy = false;
          _document = null;
        });
        _showUnreadable();
        return;
      }
      setState(() {
        _busy = false;
        _document = document;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = ApiFailure.from(e);
      });
    }
  }

  void _showUnreadable() {
    final t = ref.read(stringsProvider);
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(widget.kind == ScanKind.passport
            ? 'Could not read the machine-readable zone. Hold the passport flat.'
            : 'Could not read the ID number. Try again, or enter it by hand.'),
        action: SnackBarAction(
          label: t.methodManualId,
          onPressed: () => context.pushReplacement('/identity/manual'),
        ),
      ),
    );
  }

  Future<void> _submit() async {
    final document = _document;
    if (document == null) return;

    setState(() {
      _busy = true;
      _error = null;
    });

    try {
      final repository = ref.read(identityRepositoryProvider);
      final result = widget.kind == ScanKind.passport
          ? await repository.byPassport(document.passport!)
          : await repository.byIdScan(document.nationalIdHash!);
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
        _document = null;
        _result = null;
        _error = null;
      });

  @override
  Widget build(BuildContext context) {
    final t = ref.watch(stringsProvider);
    final title = widget.kind == ScanKind.passport
        ? t.methodPassportScan
        : t.methodIdScan;

    return ImsScaffold(
      title: title,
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
    if (_cameraError != null || _camera == null) {
      return _CameraUnavailable(detail: _cameraError);
    }
    if (_document != null) {
      return _ConfirmRead(
        document: _document!,
        busy: _busy,
        onSubmit: _submit,
        onRetake: _reset,
      );
    }
    return _CameraView(
      controller: _camera!,
      kind: widget.kind,
      busy: _busy,
      onCapture: _capture,
    );
  }
}

class _CameraView extends ConsumerWidget {
  final CameraController controller;
  final ScanKind kind;
  final bool busy;
  final VoidCallback onCapture;

  const _CameraView({
    required this.controller,
    required this.kind,
    required this.busy,
    required this.onCapture,
  });

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);
    return Stack(
      fit: StackFit.expand,
      children: [
        CameraPreview(controller),

        // A fixed guide the officer aims with. ID-1 cards and passport data
        // pages have different aspect ratios, so the frame differs.
        Center(
          child: AspectRatio(
            aspectRatio: kind == ScanKind.passport ? 1.42 : 1.586,
            child: Container(
              margin: const EdgeInsets.symmetric(horizontal: 24),
              decoration: BoxDecoration(
                border: Border.all(color: Colors.white, width: 3),
                borderRadius: BorderRadius.circular(12),
              ),
            ),
          ),
        ),

        Positioned(
          left: 0,
          right: 0,
          bottom: 0,
          child: Container(
            padding: const EdgeInsets.fromLTRB(24, 20, 24, 32),
            color: Colors.black.withValues(alpha: 0.6),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  kind == ScanKind.passport
                      ? 'Frame the two lines of code at the foot of the page'
                      : t.holdSteady,
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: Colors.white, fontSize: 14),
                ),
                const SizedBox(height: 16),
                ElevatedButton.icon(
                  onPressed: busy ? null : onCapture,
                  icon: busy
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(
                              strokeWidth: 2, color: Colors.white))
                      : const Icon(Icons.camera_alt),
                  label: Text(busy ? t.scanning : t.verify),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

/// Confirm the read before it is sent.
///
/// A checkpoint decision on a misread document is worse than a second scan, and
/// the officer is the only one who can see both the card and the screen.
class _ConfirmRead extends ConsumerWidget {
  final ScannedDocument document;
  final bool busy;
  final VoidCallback onSubmit;
  final VoidCallback onRetake;

  const _ConfirmRead({
    required this.document,
    required this.busy,
    required this.onSubmit,
    required this.onRetake,
  });

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);
    final lowConfidence = document.confidence < 0.99;

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        if (lowConfidence)
          Container(
            padding: const EdgeInsets.all(12),
            margin: const EdgeInsets.only(bottom: 16),
            decoration: BoxDecoration(
              color: Theme.of(context).colorScheme.tertiaryContainer,
              borderRadius: BorderRadius.circular(10),
            ),
            child: Row(
              children: [
                const Icon(Icons.warning_amber_outlined, size: 20),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    document.kind == ScanKind.passport
                        ? 'Some check digits did not verify. Compare the values below against the passport before continuing.'
                        : 'The number did not match the expected format. Compare it against the card, or enter it by hand.',
                    style: const TextStyle(fontSize: 13),
                  ),
                ),
              ],
            ),
          ),

        SectionCard(
          title: 'Read from the document',
          child: Column(
            children: [
              FactRow(
                label: document.kind == ScanKind.passport
                    ? t.passportNumber
                    : t.nationalId,
                value: document.maskedIdentifier,
              ),
              if (document.kind == ScanKind.passport) ...[
                FactRow(label: t.fullName, value: document.displayName),
                FactRow(label: 'Date of birth', value: document.dateOfBirth),
                FactRow(label: 'Nationality', value: document.nationality),
                FactRow(label: 'Sex', value: document.sex),
                FactRow(label: 'Expires', value: document.expiryDate),
              ],
            ],
          ),
        ),

        if (document.kind == ScanKind.nationalId) ...[
          const SizedBox(height: 8),
          Text(
            'The ID number is hashed on this device. The digits themselves are '
            'never stored or sent.',
            style: Theme.of(context).textTheme.bodySmall,
          ),
        ],

        const SizedBox(height: 24),
        ElevatedButton(
          onPressed: busy ? null : onSubmit,
          child: busy
              ? const SizedBox(
                  width: 20,
                  height: 20,
                  child: CircularProgressIndicator(
                      strokeWidth: 2, color: Colors.white))
              : Text(t.verify),
        ),
        const SizedBox(height: 12),
        OutlinedButton(onPressed: busy ? null : onRetake, child: Text(t.retry)),
      ],
    );
  }
}

class _CameraUnavailable extends ConsumerWidget {
  final String? detail;
  const _CameraUnavailable({this.detail});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(stringsProvider);
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.no_photography_outlined, size: 44),
            const SizedBox(height: 16),
            Text(t.cameraUnavailable,
                style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 8),
            // Never a dead end. Manual entry is the universal fallback.
            Text(t.useManualEntryInstead,
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodyMedium),
            const SizedBox(height: 24),
            ElevatedButton(
              onPressed: () => context.pushReplacement('/identity/manual'),
              child: Text(t.methodManualId),
            ),
          ],
        ),
      ),
    );
  }
}
