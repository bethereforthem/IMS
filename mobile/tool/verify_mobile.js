#!/usr/bin/env node
/**
 * Static checks over the Flutter client.
 *
 *   cd mobile && node tool/verify_mobile.js
 *
 * Two kinds of thing are checked here, and neither is reachable from a unit test:
 *
 * 1. **Every endpoint the app calls exists in the Java backend.** The previous
 *    mobile client called `/identity/nid/scan`, `/identity/nid/manual` and
 *    `/identity/face/scan` — none of which exist; the real endpoint is
 *    `POST /identity/verify` with a `method` discriminator. Nothing caught that,
 *    because a wrong path is a 404 at runtime on a device, and the app was never
 *    run. This check reads the controllers and diffs.
 *
 * 2. **Safety properties that live in the shape of the code**, not in its
 *    behaviour: that no type can carry a plaintext National ID, that cameras are
 *    enumerated in exactly one place, that the face path cannot fabricate a
 *    vector, that thresholds come from the server.
 *
 * Behavioural correctness is `flutter test`. Run both.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const MOBILE = path.resolve(__dirname, '..');
const REPO = path.resolve(MOBILE, '..');
const CONTROLLERS = path.join(
  REPO, 'backend', 'src', 'main', 'java', 'rw', 'gov', 'ims', 'web');

let passed = 0;
const failures = [];
const notes = [];

function check(name, condition, detail) {
  if (condition) {
    passed++;
  } else {
    failures.push(detail ? `${name}\n      ${detail}` : name);
  }
}

/** Every .dart file under lib/, as {path, source}. */
function dartFiles() {
  const out = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.dart')) {
        out.push({
          path: path.relative(MOBILE, full).replace(/\\/g, '/'),
          source: fs.readFileSync(full, 'utf8'),
        });
      }
    }
  })(path.join(MOBILE, 'lib'));
  return out;
}

/** Strip // and /* *​/ comments so a path named in prose is not read as a call. */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => {
      let inStr = false;
      let quote = '';
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (c === '\\') { i++; continue; }
        if (inStr) { if (c === quote) inStr = false; continue; }
        if (c === '"' || c === "'") { inStr = true; quote = c; continue; }
        if (c === '/' && line[i + 1] === '/') return line.slice(0, i);
      }
      return line;
    })
    .join('\n');
}

// ---------------------------------------------------------------------------
// 1. Endpoint existence
// ---------------------------------------------------------------------------

function backendPaths() {
  const paths = new Set();
  for (const file of fs.readdirSync(CONTROLLERS)) {
    if (!file.endsWith('Controller.java')) continue;
    const src = fs.readFileSync(path.join(CONTROLLERS, file), 'utf8');

    const classMatch = /@RequestMapping\(\s*"([^"]+)"\s*\)/.exec(src);
    const base = classMatch ? classMatch[1] : '';

    const methodRe =
      /@(?:Get|Post|Put|Patch|Delete)Mapping\(\s*(?:value\s*=\s*)?"([^"]*)"/g;
    let m;
    while ((m = methodRe.exec(src)) !== null) {
      paths.add(normalise(base + m[1]));
    }
    // Mapping with no path argument = the base path itself.
    if (/@(?:Get|Post|Put|Patch|Delete)Mapping(\s*\n|\s*$|\()/.test(src)) {
      paths.add(normalise(base));
    }
  }
  return paths;
}

/** `/api/v1/suspects/{id}` -> `/suspects/:p` so client and server compare. */
function normalise(p) {
  return p
    .replace(/^\/api\/v1/, '')
    .replace(/\{[^}]+\}/g, ':p')
    .replace(/\/+$/, '') || '/';
}

/** Client call sites: string literals passed to the ImsApi verbs. */
function clientPaths(files) {
  const found = new Map();
  const callRe =
    /\b(?:getMap|postMap|patchMap|getList|get|post|patch|put|delete)\(\s*'(\/[^']*)'/g;
  for (const { path: file, source } of files) {
    const clean = stripComments(source);
    let m;
    while ((m = callRe.exec(clean)) !== null) {
      const raw = m[1];
      // Collapse interpolations: '/suspects/$id' -> '/suspects/:p'
      const norm = raw.replace(/\$\{[^}]+\}|\$\w+/g, ':p').replace(/\/+$/, '');
      if (!found.has(norm)) found.set(norm, file);
    }
  }
  return found;
}

// ---------------------------------------------------------------------------

function main() {
  const files = dartFiles();
  const byPath = Object.fromEntries(files.map((f) => [f.path, f.source]));
  const all = files.map((f) => stripComments(f.source)).join('\n');

  // --- Endpoints ------------------------------------------------------------
  const server = backendPaths();
  const client = clientPaths(files);

  check('backend controllers were parsed', server.size > 50,
    `only ${server.size} paths found — did the controller layout change?`);

  for (const [callPath, file] of client) {
    // `/actuator/health` is outside /api/v1 and has its own client.
    if (callPath.startsWith('/actuator')) continue;
    check(`endpoint exists: ${callPath}`, server.has(callPath),
      `called from ${file}, not found among ${server.size} backend paths`);
  }

  // The specific dead paths the deleted Expo client used. Kept as named checks
  // so that anything reintroduced from git history — or written from memory of
  // the old app — is caught immediately rather than 404ing on a device.
  for (const dead of ['/identity/nid/scan', '/identity/nid/manual', '/identity/face/scan']) {
    check(`retired endpoint absent: ${dead}`, !all.includes(dead),
      'this endpoint does not exist; use POST /identity/verify with a method');
  }

  // --- The plaintext National ID cannot be carried --------------------------
  // Comments stripped: these files DISCUSS the fields they must not declare, and
  // matching the prose would fail the check for saying the right thing.
  const models = stripComments(
    byPath['lib/features/identity/data/identity_models.dart'] || '');
  check('ScannedDocument has a hash field', /nationalIdHash/.test(models));
  check('ScannedDocument has NO plaintext national ID field',
    !/final String\?? +nationalId *;/.test(models),
    'a field that can hold the digits is a field that will eventually hold them');
  check('ScannedDocument has no raw OCR field',
    !/rawOcrText|rawText|ocrDump/.test(models),
    'an OCR dump of an ID card is a plaintext ID in free text');

  const scanner = byPath['lib/features/identity/data/document_scanner.dart'] || '';
  check('the scanner hashes at the point of extraction',
    /nationalIdHash: hashNationalId\(/.test(scanner));
  check('the scanner never returns recognised text',
    !/return .*\btext\b *;/.test(scanner),
    'recognised text must not escape scan()');

  const repository =
    byPath['lib/features/identity/data/identity_repository.dart'] || '';
  check('manual entry hashes on the device before sending',
    /hashNationalId\(rawDigits\)/.test(repository),
    'the backend hashes too, but there is no reason to put digits on the wire');
  check("no call site sends a bare 'national_id'",
    !/'national_id'\s*:/.test(stripComments(repository)),
    'send national_id_hash');

  // --- Camera capability is detected once, and never by platform ------------
  const enumerations = files.filter((f) =>
    /\bavailableCameras\(\)/.test(stripComments(f.source)));
  const enumerationFiles = enumerations.map((f) => f.path);
  check('cameras are enumerated in a small, deliberate set of places',
    enumerations.length <= 3,
    `found in ${enumerations.length}: ${enumerationFiles.join(', ')}`);
  check('there is a single capability provider',
    /cameraAvailableProvider/.test(all),
    'capability must be one answer, not one per screen');
  check('no user-agent or platform sniffing decides capability',
    !/Platform\.isAndroid|Platform\.isIOS/.test(all),
    'capability is feature detection, never a platform check');

  // --- The face path cannot fabricate a vector ------------------------------
  const embedder = byPath['lib/features/identity/data/face_embedder.dart'] || '';
  check('no model means no embedding',
    /if \(interpreter == null\) return null;/.test(embedder),
    'embed() must return null rather than inventing a vector');
  check('a dimension mismatch is refused, not sent',
    /modelMismatch/.test(embedder) && /expectedDimension/.test(embedder),
    'two embedding spaces compared produce confident nonsense');
  check('vectors are L2-normalised before sending',
    /l2Normalise\(output\[0\]\)/.test(embedder),
    'an unnormalised vector silently moves the effective threshold');
  check('the face screen offers alternatives when unavailable',
    /_FaceUnavailable/.test(
      byPath['lib/features/identity/screens/face_scan_screen.dart'] || ''),
    '"unavailable" alone strands an officer who still has a person present');

  // --- Thresholds and model come from the server ----------------------------
  const screens = files
    .filter((f) => f.path.includes('/screens/') || f.path.includes('/widgets/'))
    .map((f) => stripComments(f.source))
    .join('\n');
  check('no screen hardcodes the face-match threshold',
    !/0\.62/.test(screens),
    'read face_match_threshold from /identity/capabilities');
  check('the embedder is loaded against the server dimension',
    /load\(expectedDimension: caps\.faceEmbeddingDimension\)/.test(
      byPath['lib/features/identity/screens/face_scan_screen.dart'] || ''));

  // --- Failure classification -----------------------------------------------
  const failure = byPath['lib/core/network/api_failure.dart'] || '';
  check('failure classification distinguishes unreachable from rejected',
    /FailureKind\.unreachable/.test(failure) && /FailureKind\.rejected/.test(failure));
  check('5xx is resolved by body shape, not by status alone',
    /data\['error'\] is String/.test(failure),
    'a dead upstream answers 500 with plain text, not 502');

  const login = byPath['lib/features/auth/screens/login_screen.dart'] || '';
  check('login handles the unreachable case separately',
    /case LoginUnreachable\(\)/.test(login),
    'THE bug: reporting an unreachable backend as invalid credentials');
  check('login shows the backend-starting banner',
    /backendHealthProvider/.test(login) && /_HealthBanner/.test(login),
    'the ~90s boot window must be visible, not mistaken for a bad password');

  const auth = byPath['lib/core/auth/auth_provider.dart'] || '';
  check('an unreachable refresh does NOT sign the officer out',
    /classifyFailure\(e\) == FailureKind\.rejected/.test(
      byPath['lib/core/network/api_client.dart'] || ''),
    'losing signal for a minute must not log you out at a checkpoint');
  check('sign-in outcomes are a sealed type, not a caught exception',
    /sealed class LoginOutcome/.test(auth));

  // --- Refresh is single-flight ---------------------------------------------
  const client_ = byPath['lib/core/network/api_client.dart'] || '';
  check('token refresh is single-flight',
    /_refreshInFlight \?\?=/.test(client_),
    'refresh tokens are single-use; concurrent refreshes revoke each other');

  // --- Permission gating ----------------------------------------------------
  const router = stripComments(byPath['lib/core/router.dart'] || '');
  check("identity is gated on nid:scan ALONE, not result_only",
    /gate\(const \['nid:scan'\]\)/.test(router),
    "/identity/verify returns a name, which result_only exists to withhold — " +
    "the identity branch must not accept 'nid:scan:result_only'");
  check('clearance admits result-only roles',
    /gate\(const \['nid:scan', 'nid:scan:result_only'\]\)/.test(router),
    'a village leader must reach the clearance check');

  // The shell declares all branches unconditionally, so the bottom bar is the
  // only thing hiding a forbidden section from view. If a destination lost its
  // permission list it would be offered to everyone.
  const shell = stripComments(byPath['lib/shared/widgets/app_shell.dart'] || '');
  const destinations = shell.match(/branchIndex:\s*\d+/g) || [];
  const permissionLists = shell.match(/anyOf:\s*\[/g) || [];
  check('every shell destination declares a permission list',
    destinations.length > 0 && destinations.length === permissionLists.length,
    `${destinations.length} destinations but ${permissionLists.length} anyOf lists`);
  check('the bottom bar is capped so it stays usable one-handed',
    /kMaxShellDestinations\s*=\s*[45]\s*;/.test(shell));
  check('settings sits on the left of the top bar',
    /leading:\s*IconButton\([\s\S]{0,200}Icons\.settings/.test(shell));
  check('profile sits on the right of the top bar',
    /actions:\s*const \[_ProfileButton\(\)\]/.test(shell));
  check('the RBAC matrix is generated, not hand-written',
    /GENERATED FILE/.test(
      byPath['lib/core/rbac/permissions.g.dart'] || ''));

  // --- The system name is written once -------------------------------------
  const branding = byPath['lib/core/branding.dart'] || '';
  const nameMatch = /const String kSystemName = '([^']+)'/.exec(branding);
  check('the system name is declared in branding.dart', nameMatch !== null);

  if (nameMatch) {
    const name = nameMatch[1];

    // No Dart file may hard-code it; every use goes through the constant, so
    // renaming the product is one edit rather than a search across widgets.
    const hardcoded = files.filter((f) =>
      f.path !== 'lib/core/branding.dart' &&
      new RegExp(`'${name}'`).test(stripComments(f.source)));
    check('no Dart file hard-codes the system name',
      hardcoded.length === 0,
      `hard-coded in: ${hardcoded.map((f) => f.path).join(', ')}`);

    // The launcher label and the iOS bundle name are outside Dart, so they can
    // only be kept in step by checking them.
    const manifest = fs.readFileSync(
      path.join(MOBILE, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
    check(`the Android launcher label is "${name}"`,
      new RegExp(`android:label="${name}"`).test(manifest),
      'the name under the launcher icon must match kSystemName');

    const plist = fs.readFileSync(
      path.join(MOBILE, 'ios/Runner/Info.plist'), 'utf8');
    check(`the iOS display name is "${name}"`,
      new RegExp(`<string>${name}</string>`).test(plist));

    // The retired wordmark must be gone — but ONLY as a standalone wordmark.
    // "IMS reference" is the register's own record identifier
    // (RWA-IMS-2026-00013) and has nothing to do with the product name;
    // renaming that would break what the label describes.
    const stragglers = files.filter((f) =>
      /(^|[^A-Za-z])'IMS'([^A-Za-z]|$)/.test(stripComments(f.source)));
    check('the retired "IMS" wordmark is gone from the UI',
      stragglers.length === 0,
      `still present in: ${stragglers.map((f) => f.path).join(', ')}`);
  }

  // --- i18n -----------------------------------------------------------------
  const strings = byPath['lib/core/i18n/strings.dart'] || '';
  const abstractGetters =
    (strings.match(/^\s+String get \w+;$/gm) || []).length;
  for (const locale of ['StringsEn', 'StringsRw', 'StringsFr']) {
    const body = strings.split(`class ${locale} `)[1] || '';
    const overrides = (body.match(/@override String get/g) || []).length;
    check(`${locale} implements every string (${overrides}/${abstractGetters})`,
      overrides >= abstractGetters,
      'a missing override is a compile error, so this should never fail');
  }

  // --- Model slot -----------------------------------------------------------
  const modelPath = path.join(MOBILE, 'assets', 'models', 'face_embedding.tflite');
  if (!fs.existsSync(modelPath)) {
    notes.push(
      'No face model installed (assets/models/face_embedding.tflite).\n' +
      '      Face matching will report unavailable at runtime. This is the\n' +
      '      expected state for a default checkout — see assets/models/README.md.');
  }

  // --- Report ---------------------------------------------------------------
  console.log('');
  console.log(`  Endpoints checked : ${client.size} client paths against ${server.size} backend paths`);
  console.log(`  Passed            : ${passed}`);
  console.log(`  Failed            : ${failures.length}`);
  if (notes.length) {
    console.log('');
    for (const note of notes) console.log(`  NOTE  ${note}`);
  }
  if (failures.length) {
    console.log('');
    for (const f of failures) console.log(`  FAIL  ${f}`);
    console.log('');
    process.exit(1);
  }
  console.log('');
}

main();
