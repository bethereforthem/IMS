# Sentinel — mobile client

Flutter (Dart), Android and iOS. The field half of the system: the camera flows
that only make sense on a handset — national ID and passport scanning, face
capture — plus the checkpoint clearance check, the register, alerts and the
community channel.

## What it talks to

**Directly to the Spring Boot service on `:8080`.** Not through the Next.js dev
server. Every endpoint the app calls is implemented in Java; routing through Next
would add a proxy that only exists in development.

```bash
# From the repository root, in a separate terminal:
bash backend/run-backend.sh          # :8080  — NEVER mvnw spring-boot:run
```

The Java service takes **about 90 seconds** to boot. The sign-in screen polls
`/actuator/health` and shows an amber "the server is starting" banner during that
window. If you see it, wait — it is not an authentication problem. This is the
single most re-reported non-bug in the project's history.

## Running it

```bash
cd mobile
flutter pub get

# Android emulator — 10.0.2.2 is the host machine from inside the emulator
flutter run --dart-define=IMS_API_URL=http://10.0.2.2:8080/api/v1

# Physical device on the same Wi-Fi — use your machine's LAN address
flutter run --dart-define=IMS_API_URL=http://192.168.1.20:8080/api/v1
```

The address can also be set on the device: the app shows a server-setup screen
when none is configured, and Settings → Connection → Change reaches it again.
Build with `--dart-define=IMS_LOCK_API_URL=true` to pin it for a managed rollout.

> Plain `http` to a LAN address works because Android's cleartext policy permits
> it in debug builds. A release build against an `http` address needs a network
> security configuration; production should be `https`.

## Verifying

```bash
flutter analyze                 # must be clean
flutter test                    # 62 tests — pure logic, no device needed
node tool/verify_mobile.js      # 46 static checks, including endpoint existence
node tool/gen_rbac.js --check   # fails if the permission matrix has drifted
```

`verify_mobile.js` diffs every endpoint the app calls against the paths the Java
controllers actually expose. This exists because the previous mobile client
shipped three endpoints that did not exist (`/identity/nid/scan`,
`/identity/nid/manual`, `/identity/face/scan` — the real one is
`POST /identity/verify` with a `method` discriminator) and nothing caught it.

## Architecture

```
lib/
├── main.dart                  ← startup: reads server address + session BEFORE first frame
├── core/
│   ├── config/                ← server address, timeouts, device settings
│   ├── network/               ← ImsApi (single-flight refresh), failure classification, health probe
│   ├── auth/                  ← session record, secure storage, sign-in outcomes
│   ├── rbac/                  ← permissions.g.dart (GENERATED — see below)
│   ├── i18n/                  ← en / rw / fr, typed so a gap is a compile error
│   ├── location/              ← GPS for the audit trail; never blocks a request
│   ├── theme/                 ← institution accents, reserved status colours
│   └── router.dart            ← one shell, permission-guarded routes
├── features/
│   ├── auth/ home/ settings/
│   ├── identity/              ← 6 verification methods, OCR/MRZ, face pipeline
│   ├── clearance/             ← "is this person clear?"
│   ├── suspects/ alerts/
│   └── patrol/                ← community screening and reporting
└── shared/widgets/
```

### The permission matrix is generated

`lib/core/rbac/permissions.g.dart` is produced from
`backend/src/main/java/rw/gov/ims/security/Rbac.java` by `tool/gen_rbac.js`.
**Do not edit it by hand.** The matrix already exists twice (Java and
`web/src/lib/rbac.ts`) and both files carry a comment asking whoever edits one to
edit the other; a third hand-maintained copy would be the one that fell behind,
and a mobile menu gated on a stale matrix shows an officer a button that 403s.

These helpers gate **navigation only**. They grant nothing — every endpoint is
enforced server-side by `@PreAuthorize`. Where the two disagree the server wins.

### Face matching needs a model you supply

`POST /identity/verify` with `FACE_SCAN` takes an **embedding**; the server runs no
model. ML Kit (bundled) does face *detection*, not *recognition*. Drop a TFLite
recognition model at `assets/models/face_embedding.tflite` — see
`assets/models/README.md` for the requirements and why the file is gitignored.

Without one, face matching reports unavailable and names the alternatives. It
never fabricates a vector: a fabricated embedding does not fail visibly, it
proposes candidates, and an officer is shown another citizen's record.

## Things that are load-bearing

* **Unreachable is not rejected.** `core/network/api_failure.dart` classifies a
  failure by whether the backend actually answered. Reporting an unreachable
  server as a credential rejection is the bug that made correct badges look wrong
  for 90 seconds after every restart.
* **Refresh is single-flight.** Refresh tokens are single-use — presenting one
  twice revokes the session. A naive interceptor fires one refresh per concurrent
  401 and signs the officer out whenever a screen loads several panels at once.
* **A refresh that failed because the network was down does not sign you out.**
  Only a rejection ends the session.
* **The plaintext National ID cannot be carried.** `ScannedDocument` has no field
  for it — the digits are hashed inside the scanner. A shape that cannot hold the
  number cannot leak it into widget state or a crash report.
* **Clearance verdicts are a trichotomy.** `PARTIAL` and "inconclusive" both mean
  *do not read this as clear*. An unknown verdict parses to `PARTIAL`, never
  `CLEAR`.
* **Withheld is not no-match.** A record classified above the caller still makes
  a person `NOT_CLEAR`; rendering that as "nothing found" tells an officer nobody
  exists when somebody does.

## Not yet built

Package 1 covered the foundation and the field flows. Still to come: the offline
capture queue, biometric unlock, the institution register screens (desertion,
transit, convocation), cases, corrections, the intel workspace, and admin.

## There is no Expo client

The Expo / React Native app was **deleted on 2026-09-04**. Flutter is the only
mobile client. It is recoverable from git history if ever needed (49 files under
`mobile/` in the history preceding that date), but it should not be reintroduced:
it called three endpoints that do not exist, and its `android/` project was what
prevented the Flutter app from ever building.
