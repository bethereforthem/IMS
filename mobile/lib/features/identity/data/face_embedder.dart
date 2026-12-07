/// Turning a camera frame into the vector `/identity/verify` FACE_SCAN expects.
///
/// **The server runs no model.** It receives a vector and scores it against the
/// corpus with a cosine similarity. Extraction happens on the capture device (the
/// officer's phone; camera nodes are out of scope), which means this file is the
/// mobile half of the face pipeline and its absence is why face matching has been
/// unavailable on mobile until now.
///
/// Two separate things, often confused:
///
/// * **Detection** — where is the face in this frame? ML Kit does this, ships with
///   the app, and always works.
/// * **Recognition embedding** — a vector that places this face near other photos
///   of the same person. ML Kit does NOT do this. It needs a face-recognition
///   model, and that model is a licensed binary this repository does not ship.
///
/// So the app is built to work without one. With no model installed, face
/// matching reports unavailable and names the alternatives; it never fabricates a
/// vector. A fabricated embedding would not merely fail — it would propose
/// candidates, and an officer would be shown another citizen's record.
///
/// See `assets/models/README.md` for installing a model.
library;

import 'dart:io';
import 'dart:math' as math;

import 'package:flutter/services.dart' show rootBundle;
import 'package:google_mlkit_face_detection/google_mlkit_face_detection.dart';
import 'package:image/image.dart' as img;
import 'package:tflite_flutter/tflite_flutter.dart';

/// The slot a model is dropped into. Kept as a constant so the path appears in
/// exactly one place — the README, the .gitignore and this file must agree.
const String kFaceModelAsset = 'assets/models/face_embedding.tflite';

/// Why a face cannot be turned into a vector right now.
enum FaceEmbedderStatus {
  ready,

  /// No model file installed. The expected state for a default checkout.
  modelMissing,

  /// A model is present but its output does not match what the server scores
  /// against. Sending it anyway would compare vectors from two different spaces,
  /// which produces confident nonsense rather than an obvious failure.
  modelMismatch,

  /// The model file is present but could not be loaded.
  modelInvalid,
}

class FaceEmbedderState {
  final FaceEmbedderStatus status;
  final String? detail;

  /// Dimension the loaded model emits, when one loaded.
  final int? dimension;

  const FaceEmbedderState(this.status, {this.detail, this.dimension});

  bool get isReady => status == FaceEmbedderStatus.ready;
}

/// A face located in a frame, with the crop the model wants.
class DetectedFace {
  final Rect boundingBox;

  /// Roughly how square-on the face is. A steep angle produces an embedding that
  /// matches poorly against a passport-style enrolment photo.
  final double? headEulerAngleY;
  final double? headEulerAngleZ;

  const DetectedFace({
    required this.boundingBox,
    this.headEulerAngleY,
    this.headEulerAngleZ,
  });

  /// Whether the pose is good enough to be worth extracting.
  ///
  /// Rejecting a bad pose up front is kinder than sending it: a low-quality probe
  /// returns "no match", which reads to an officer as "this person is not in the
  /// register" when it actually means "hold the camera straight".
  bool get isWellPosed {
    final y = headEulerAngleY?.abs() ?? 0;
    final z = headEulerAngleZ?.abs() ?? 0;
    return y <= 20 && z <= 20;
  }
}

class FaceEmbedder {
  Interpreter? _interpreter;
  FaceEmbedderState _state =
      const FaceEmbedderState(FaceEmbedderStatus.modelMissing);

  /// Input side length the model expects, read from its own input tensor rather
  /// than assumed — 112 for ArcFace/MobileFaceNet, 160 for FaceNet.
  int _inputSize = 112;
  int _dimension = 0;

  final FaceDetector _detector = FaceDetector(
    options: FaceDetectorOptions(
      performanceMode: FaceDetectorMode.accurate,
      enableLandmarks: false,
      enableClassification: false,
      // One face per probe. A frame with a crowd in it is ambiguous about who is
      // being checked, and picking the largest silently chooses for the officer.
      minFaceSize: 0.15,
    ),
  );

  FaceEmbedderState get state => _state;

  /// Load the model if one is installed. Safe to call repeatedly.
  ///
  /// [expectedDimension] comes from `/identity/capabilities` — the server tells
  /// the client what it scores against, so a retuned deployment does not need a
  /// new app build.
  Future<FaceEmbedderState> load({int? expectedDimension}) async {
    if (_interpreter != null) return _state;

    // Presence is checked by trying to load the asset. An asset directory
    // declared in pubspec with no matching file is not an error at build time,
    // which is what lets the app ship without a model.
    try {
      await rootBundle.load(kFaceModelAsset);
    } catch (_) {
      _state = const FaceEmbedderState(
        FaceEmbedderStatus.modelMissing,
        detail: 'No face model installed on this device',
      );
      return _state;
    }

    try {
      final interpreter = await Interpreter.fromAsset(kFaceModelAsset);
      final inputShape = interpreter.getInputTensor(0).shape;
      final outputShape = interpreter.getOutputTensor(0).shape;

      // [1, H, W, 3]
      _inputSize = inputShape.length >= 3 ? inputShape[1] : 112;
      _dimension = outputShape.last;

      if (expectedDimension != null && _dimension != expectedDimension) {
        interpreter.close();
        _state = FaceEmbedderState(
          FaceEmbedderStatus.modelMismatch,
          dimension: _dimension,
          detail: 'Model emits $_dimension values; the server scores '
              '$expectedDimension. Install the matching model.',
        );
        return _state;
      }

      _interpreter = interpreter;
      _state = FaceEmbedderState(FaceEmbedderStatus.ready, dimension: _dimension);
    } catch (e) {
      _state = FaceEmbedderState(
        FaceEmbedderStatus.modelInvalid,
        detail: 'Face model could not be loaded: $e',
      );
    }
    return _state;
  }

  /// Locate faces in an image file.
  Future<List<DetectedFace>> detect(String imagePath) async {
    final faces = await _detector.processImage(InputImage.fromFilePath(imagePath));
    return faces
        .map((f) => DetectedFace(
              boundingBox: Rect(
                f.boundingBox.left.toInt(),
                f.boundingBox.top.toInt(),
                f.boundingBox.width.toInt(),
                f.boundingBox.height.toInt(),
              ),
              headEulerAngleY: f.headEulerAngleY,
              headEulerAngleZ: f.headEulerAngleZ,
            ))
        .toList();
  }

  /// Extract an embedding for [face] from the image at [imagePath].
  ///
  /// Returns null when no model is installed — callers must treat that as
  /// "unavailable", never as "no match".
  Future<List<double>?> embed(String imagePath, DetectedFace face) async {
    final interpreter = _interpreter;
    if (interpreter == null) return null;

    final bytes = await File(imagePath).readAsBytes();
    final decoded = img.decodeImage(bytes);
    if (decoded == null) return null;

    // Crop with a margin: recognition models are trained on a loose crop that
    // includes some forehead and chin, and a tight box on the detected bounds
    // measurably degrades the match.
    final margin = (face.boundingBox.width * 0.2).round();
    final x = math.max(0, face.boundingBox.x - margin);
    final y = math.max(0, face.boundingBox.y - margin);
    final w = math.min(decoded.width - x, face.boundingBox.width + margin * 2);
    final h = math.min(decoded.height - y, face.boundingBox.height + margin * 2);
    if (w <= 0 || h <= 0) return null;

    final cropped = img.copyCrop(decoded, x: x, y: y, width: w, height: h);
    final resized =
        img.copyResize(cropped, width: _inputSize, height: _inputSize);

    // [-1, 1] normalisation, the ArcFace/MobileFaceNet convention. A model
    // trained on [0, 1] needs this changed — and would otherwise produce a
    // plausible-looking vector that matches nobody.
    final input = List.generate(
      1,
      (_) => List.generate(
        _inputSize,
        (yy) => List.generate(_inputSize, (xx) {
          final p = resized.getPixel(xx, yy);
          return [
            (p.r - 127.5) / 128.0,
            (p.g - 127.5) / 128.0,
            (p.b - 127.5) / 128.0,
          ];
        }),
      ),
    );

    final output = List.generate(1, (_) => List<double>.filled(_dimension, 0));
    interpreter.run(input, output);

    return l2Normalise(output[0]);
  }

  /// L2-normalise so the server's dot product IS the cosine similarity.
  ///
  /// The threshold (0.62 by default) is stated for normalised ArcFace vectors.
  /// Sending an unnormalised vector does not error — it silently rescales every
  /// similarity, which moves the effective threshold and either floods the
  /// officer with candidates or matches nobody. That silence is why this is
  /// public and unit-tested rather than trusted.
  static List<double> l2Normalise(List<double> v) {
    var sum = 0.0;
    for (final x in v) {
      sum += x * x;
    }
    final norm = math.sqrt(sum);
    if (norm == 0) return v;
    return v.map((x) => x / norm).toList(growable: false);
  }

  Future<void> dispose() async {
    _interpreter?.close();
    _interpreter = null;
    await _detector.close();
  }
}

/// Minimal integer rect — avoids dragging dart:ui into the data layer so this
/// file stays unit-testable without a Flutter binding.
class Rect {
  final int x;
  final int y;
  final int width;
  final int height;
  const Rect(this.x, this.y, this.width, this.height);
}
