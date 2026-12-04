# Face recognition model slot

Drop a TensorFlow Lite face-recognition model here as:

```
assets/models/face_embedding.tflite
```

The file is **gitignored on purpose** and the app ships without it.

## Why there is no model in the repository

`POST /api/v1/identity/verify` with `method: FACE_SCAN` takes an **embedding** — a
vector extracted on the capture device. The server deliberately runs no model
(`FaceMatchService` scores a cosine similarity against `person_face_embeddings`
and nothing else). So a face scan on mobile needs an on-device extractor.

ML Kit, which the app already bundles, does **detection** — where is the face —
but not **recognition**. Those are different models. A recognition model is a
licensed binary, often with terms that forbid redistribution, and it is not this
repository's to ship.

## What happens without one

Face matching reports unavailable and names the alternatives (national ID,
passport, manual entry). It does **not** fabricate a vector.

That distinction is the whole point. A fabricated or wrongly-scaled embedding does
not fail visibly — it returns *candidates*, and an officer is shown another
citizen's record on the strength of a number that meant nothing. The failure mode
of getting this wrong is a misidentification, not an error message.

## Choosing a model

Match the server, do not guess. `GET /api/v1/identity/capabilities` reports:

| Field | Meaning |
| --- | --- |
| `face_model` | the model the corpus was enrolled with |
| `face_embedding_dimension` | vector length the server scores (512 for ArcFace) |
| `face_match_threshold` | similarity bar, default 0.62 |

`FaceEmbedder.load()` reads the dimension from the model's own output tensor and
refuses to use it if it disagrees with the server. Two different embedding spaces
compared against each other produce confident nonsense rather than an obvious
failure, so this is checked rather than trusted.

**The corpus and the device must use the same model.** Enrolments made with
ArcFace are not comparable to probes from FaceNet, whatever the dimensions.

## Requirements the code assumes

* Input `[1, H, W, 3]` float32, square. `H` is read from the tensor — 112
  (ArcFace, MobileFaceNet) and 160 (FaceNet) both work.
* Pixels normalised to `[-1, 1]` as `(x - 127.5) / 128`. A model trained on
  `[0, 1]` needs `FaceEmbedder.embed` changed to match.
* Output `[1, D]` float32, which the client L2-normalises before sending, so the
  server's dot product is a true cosine similarity.

## Installing

1. Copy the `.tflite` file to `assets/models/face_embedding.tflite`.
2. `flutter clean && flutter pub get` — the asset directory is already declared
   in `pubspec.yaml`, so no manifest change is needed.
3. Rebuild. Confirm on the Face scan screen: it reports the model dimension
   rather than "no face model installed".

## Enrolment

A probe is only as useful as the corpus it is scored against. Enrolling a stored
photograph is `POST /api/v1/identity/face-enrolment`, which needs
`person_media:write` and an existing `person_media` FACE object. Embeddings are
never returned by any endpoint — a client holding the corpus could match against
everyone, offline, forever.

Note also that `database/identity_p11_migration.sql` must be applied for any of
this to store anything; until then face matching returns `MIGRATION_NOT_APPLIED`.
