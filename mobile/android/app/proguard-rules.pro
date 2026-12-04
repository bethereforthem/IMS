# R8 / ProGuard keep rules for the release build.
#
# `flutter build apk --release` failed in :app:minifyReleaseWithR8 without these.
# Both libraries below are loaded reflectively, so R8 cannot see the references
# and strips classes that are needed at runtime — and TFLite in particular fails
# at *shrink* time on its optional GPU delegate, which is compiled against but
# not shipped unless you add the GPU artifact.

# ---------------------------------------------------------------------------
# TensorFlow Lite (tflite_flutter) — the face embedding extractor.
# ---------------------------------------------------------------------------
-keep class org.tensorflow.lite.** { *; }
-keep interface org.tensorflow.lite.** { *; }
-dontwarn org.tensorflow.lite.**

# The GPU delegate is referenced by the interpreter's options but is an optional
# dependency. Without these, R8 aborts on unresolved references rather than
# warning — which is the "Compilation failed to complete" with no further detail.
-dontwarn org.tensorflow.lite.gpu.**
-keep class org.tensorflow.lite.gpu.** { *; }
-keep class org.tensorflow.lite.gpu.GpuDelegateFactory$Options { *; }

# ---------------------------------------------------------------------------
# ML Kit — text recognition (document OCR) and face detection.
# ---------------------------------------------------------------------------
-keep class com.google.mlkit.** { *; }
-keep class com.google.android.gms.internal.mlkit_** { *; }
-dontwarn com.google.mlkit.**

# ML Kit resolves optional language models by class name. Missing scripts we do
# not bundle (Chinese, Devanagari, Japanese, Korean) must warn, not fail: the
# app only ever constructs the Latin recogniser.
-dontwarn com.google.mlkit.vision.text.chinese.**
-dontwarn com.google.mlkit.vision.text.devanagari.**
-dontwarn com.google.mlkit.vision.text.japanese.**
-dontwarn com.google.mlkit.vision.text.korean.**

# ---------------------------------------------------------------------------
# Flutter plugins that register natively.
# ---------------------------------------------------------------------------
-keep class io.flutter.** { *; }
-keep class io.flutter.plugins.** { *; }
-dontwarn io.flutter.embedding.**
