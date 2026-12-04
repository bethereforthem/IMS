/// What the system is called.
///
/// One constant, referenced everywhere — the login screen, the boot splash, the
/// app bar, the launcher label. A product name typed into six widgets is a
/// product name that ends up spelled two ways.
///
/// **A note on the spelling.** This app briefly shipped `Sentinell` with two
/// Ls while the web client used `Sentinel` with one. They are now reconciled on
/// the single-L spelling, which is the canonical one — it matches
/// `SYSTEM_NAME` in `web/src/lib/branding.ts`, the policy documents, and the
/// launcher labels in `android/app/src/main/AndroidManifest.xml` and
/// `ios/Runner/Info.plist`. Those two manifests are the easy ones to forget:
/// they cannot import this constant, so changing the name here means changing
/// it there in the same commit.
///
/// Deliberately NOT part of the translated dictionary. A product name is not
/// translated — an officer switching to Kinyarwanda should not find themselves
/// using a differently-named system.
library;

/// The system's name, as displayed to users.
const String kSystemName = 'Sentinel';

/// Shown under the wordmark on the boot splash.
///
/// Not localised, unlike the descriptor beneath the name on the sign-in card —
/// that one IS translated, because it describes what the system does rather than
/// naming it.
const String kSystemOwner = 'REPUBLIC OF RWANDA';
