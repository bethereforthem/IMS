#!/usr/bin/env node
/**
 * verify-identity.js — P11 acceptance harness.
 *
 *   node web/scripts/verify-identity.js          static
 *   node web/scripts/verify-identity.js --live   against the running backend
 *
 * Four properties, in the order they matter:
 *
 *  1. **The plaintext National ID does not exist outside the moment it is read.**
 *     Not in a request body, not in a stored column, not in an OCR dump, not in a
 *     log line or an error message. This is the one that cannot be fixed later —
 *     a number written to a row today is in every backup taken since.
 *  2. **A face match never identifies anybody.** Above the threshold it proposes;
 *     a human confirms; the confirmation is the record.
 *  3. **Every method resolves the same person to the same subject_id**, or the
 *     five methods are five registries.
 *  4. **Biometric objects cannot be fetched without authorisation**, and every
 *     read of one is audited.
 *
 * The live section reports what it could NOT prove as loudly as what it could.
 * `identity_p11_migration.sql` is applied by hand, so on a database where that has
 * not happened the face path is announced as unproven rather than skipped quietly.
 */

const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..', '..')
const WEB = path.join(ROOT, 'web', 'src')
const JAVA = path.join(ROOT, 'backend', 'src', 'main', 'java', 'rw', 'gov', 'ims')
const MOBILE = path.join(ROOT, 'mobile')
const DB = path.join(ROOT, 'database')

const LIVE = process.argv.includes('--live')
const VERBOSE = process.argv.includes('--verbose')

let pass = 0
const failures = []
const notes = []
const unproven = []

function check(label, condition, detail) {
  if (condition) {
    pass++
    if (VERBOSE) console.log('  ok   ' + label)
  } else {
    failures.push(detail ? `${label}\n         ${detail}` : label)
  }
}

const read = p => fs.readFileSync(p, 'utf8')

/**
 * Text with comment leaders and line breaks flattened.
 *
 * A phrase in a javadoc or a SQL comment wraps, and a naive search for it then
 * fails on prose that is present. Asserting on documentation is worth doing —
 * several of these rules survive only because somebody wrote down why — but it
 * has to be done against text the wrapping cannot break.
 */
const prose = p => read(p)
  .replace(/^\s*(?:\*|--|\/\/)\s?/gm, ' ')
  .replace(/`/g, '')
  .replace(/\s+/g, ' ')
const exists = p => fs.existsSync(p)

/** Source with comments stripped, so a guard is counted and its explanation is not. */
const code = p => read(p)
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1')

const j = rel => path.join(JAVA, rel)
const w = rel => path.join(WEB, rel)

// ===========================================================================
// 1. The pieces exist
// ===========================================================================

const FILES = {
  migration:   path.join(DB, 'identity_p11_migration.sql'),
  verifySvc:   j('service/identity/IdentityVerificationService.java'),
  faceMatch:   j('service/identity/FaceMatchService.java'),
  faceStore:   j('service/identity/FaceEmbeddingStore.java'),
  enrolment:   j('service/identity/FaceEnrolmentService.java'),
  verLog:      j('service/identity/VerificationLog.java'),
  nida:        j('service/identity/NidaDirectory.java'),
  controller:  j('web/IdentityController.java'),
  media:       j('service/PersonMediaService.java'),
  props:       j('config/ImsProperties.java'),
  capability:  w('lib/identity/capability.ts'),
  clientVerify: w('lib/identity/verify.ts'),
  ui:          w('components/shared/IdentityVerification.tsx'),
  capture:     w('components/shared/PersonMediaCapture.tsx'),
  clearanceUi: w('components/shared/ClearanceCheck.tsx'),
  mobileLib:   path.join(MOBILE, 'lib', 'identity.ts'),
  mobileScreen: path.join(MOBILE, 'app', '(app)', 'identity.tsx'),
}

for (const [name, p] of Object.entries(FILES)) {
  check(`${name} exists`, exists(p), p)
}

// ===========================================================================
// 2. Five methods behind one interface
// ===========================================================================

const METHODS = ['ID_SCAN', 'PASSPORT_SCAN', 'MANUAL_ID', 'FACE_SCAN', 'NAME_SEARCH', 'PHONE_SEARCH']

if (exists(FILES.verLog)) {
  const src = code(FILES.verLog)
  for (const m of METHODS) {
    check(`${m} is a recorded method`, new RegExp(`\\b${m}\\(`).test(src))
  }
  check('the nid_method enum is not extended',
    /legacy/.test(src) && !/ALTER TYPE/.test(src),
    'ALTER TYPE ... ADD VALUE cannot be used in the transaction that then writes '
    + 'the new value — the legacy column is populated with the closest existing value')
  check('outcomes distinguish CANDIDATES from RESOLVED',
    /CANDIDATES/.test(src) && /RESOLVED/.test(src) && /NO_MATCH/.test(src)
    && /AMBIGUOUS/.test(src) && /REFUSED/.test(src))
}

if (exists(FILES.verifySvc)) {
  const src = code(FILES.verifySvc)
  check('one entry point dispatches all five methods',
    /switch \(method\) \{/.test(src)
    && METHODS.every(m => new RegExp(`case[^:]*${m}`).test(src)),
    'a method missing from the switch is a method that silently cannot be used')

  check('resolution is delegated, not reimplemented',
    /clearance\.resolve\(/.test(src) && /clearance\.resolveByNationalIdHash\(/.test(src)
    && !/findByFullNameIgnoreCase|findByPassportNumber|findByTelephoneDigits/.test(src),
    'a second resolver is a second copy of P10\'s anti-enumeration rules, and the '
    + 'one that drifts is the one an attacker uses')

  check('the length floors match P10',
    /MIN_ID_DIGITS = 8/.test(src) && /MIN_PHONE_DIGITS = 9/.test(src)
    && /MIN_NAME_LENGTH = 3/.test(src))

  check('confirmation is a separate operation',
    /public Map<String, Object> confirm\(/.test(src))
}

if (exists(FILES.controller)) {
  const src = code(FILES.controller)
  check('POST /identity/verify exists', /@PostMapping\("\/verify"\)/.test(src))
  check('POST /identity/confirm exists', /@PostMapping\("\/confirm"\)/.test(src))
  check('POST /identity/face-enrolment exists', /@PostMapping\("\/face-enrolment"\)/.test(src))
  check('GET /identity/capabilities exists', /@GetMapping\("\/capabilities"\)/.test(src))
  check('verify needs nid:scan, not the result-only permission',
    /@PreAuthorize\("hasAuthority\('nid:scan'\)"\)[\s\S]{0,4000}?@PostMapping\("\/verify"\)|@PostMapping\("\/verify"\)\s*@PreAuthorize\("hasAuthority\('nid:scan'\)"\)/.test(src),
    'this endpoint returns a name, which is exactly what nid:scan:result_only withholds')
  check('enrolment needs person_media:write',
    /@PostMapping\("\/face-enrolment"\)\s*@PreAuthorize\("hasAuthority\('person_media:write'\)"\)/.test(src))
}

// ===========================================================================
// 3. THE PLAINTEXT NATIONAL ID
// ===========================================================================

if (exists(FILES.verifySvc)) {
  const src = code(FILES.verifySvc)

  check('a supplied National ID is hashed before anything else happens',
    /hash = Hashing\.sha256Hex\(digits\)/.test(src))

  // The test is whether a VALUE is concatenated into a message, not whether the
  // message mentions the field by name. "send national_id instead" is fine;
  // `+ digits` is not. An earlier version matched the field name and failed on
  // the help text, which is the wrong thing to make somebody delete.
  const interpolated = /(badRequest|forbidden|notFound|log\.(?:info|warn|debug|error))\s*\([^;]*\+\s*(digits|nid|rawId|plaintext)\b/
  check('no error or log concatenates the identifier itself',
    !interpolated.test(src),
    'an error message is a log line somewhere, and a log line is a file on a disk')

  check('the local holding the digits is never logged',
    !/log\.(info|warn|debug|error)\([^;]*\bdigits\b/.test(src))

  check('only a digest is passed to the verification log',
    /verifications\.record\(user, method, outcome, nationalIdHash/.test(src))

  check('a supplied hash must actually look like one',
    /\[0-9a-f\]\{64\}/.test(src),
    'accepting anything as "the hash" would let a caller send the digits in the '
    + 'field that is never masked')

  check('the subject block returns a masked identifier only',
    /m\.put\("national_id", s\.getNationalIdHash\(\) == null \? null : "/.test(src)
    && !/m\.put\("national_id_hash"/.test(src))
}

if (exists(FILES.verLog)) {
  const src = read(FILES.verLog)
  check('the log has no overload taking plaintext digits',
    /There is no overload taking the digits/.test(prose(FILES.verLog))
    && !/String nationalId\b/.test(code(FILES.verLog)),
    'a method that accepts the digits is one somebody will eventually call')
}

// The border document path — where a National ID scan actually lands.
const BORDER = j('service/BorderService.java')
if (exists(BORDER)) {
  const src = code(BORDER)
  check('a national ID document number is masked before storage',
    /storedDocNumber = \(nationalId && docNumber != null\)\s*\?\s*maskId\(docNumber\)/.test(src)
    && /verification\.setDocNumber\(storedDocNumber\)/.test(src),
    'doc_number held the sixteen digits in the clear for a NATIONAL_ID scan')
  check('the OCR dump is dropped for a national ID',
    /setRawOcrText\(nationalId\s*\?\s*null/.test(src),
    'the dump is free text containing the digits, usually more than once')
  check('the alert message carries the masked number, not the digits',
    /raiseBorderAlert\(user, imsSuspectId, docType, storedDocNumber/.test(src))
  check('the raw number is still used for the hash lookup',
    /Hashing\.sha256Hex\(docNumber\)/.test(src),
    'masking must not break the match — the digits are needed to hash, and only '
    + 'to hash')
}

// Client side: the extraction result must not be able to carry the number.
if (exists(FILES.clientVerify)) {
  const src = read(FILES.clientVerify)
  check('the scanned-document type cannot hold a plaintext national ID',
    /Omit<ExtractedDocument, 'doc_number' \| 'raw_ocr_text'>/.test(src),
    'a shape that cannot carry the number cannot leak it into component state, a '
    + 'DevTools tree, or an error boundary that serialises props')
  check('sanitising happens inside extraction, not in the caller',
    /export async function scanDocument\([\s\S]{0,400}sanitiseExtraction\(extracted\)/.test(src),
    'a two-step API where the caller must remember to sanitise gets called in one step')
  check('the OCR dump is dropped for a national ID', /raw_ocr_text: null/.test(src))
  check('the national ID is hashed on the device', /hashNationalId\(digits\)/.test(src))
}

if (exists(FILES.capability)) {
  const src = read(FILES.capability)
  check('the client hash is digits-only lower-case hex',
    /replace\(\/\\D\/g, ''\)/.test(src) && /toString\(16\)\.padStart\(2, '0'\)/.test(src),
    'must match Hashing.sha256Hex and Postgres encode(sha256(...),\'hex\') exactly — '
    + 'a different encoding never matches, and a wanted person comes back clean')
  check('an absent SubtleCrypto is explicit, not a silent fallback',
    /Returns null when SubtleCrypto is unavailable/.test(src))
}

if (exists(FILES.mobileLib)) {
  const src = read(FILES.mobileLib)
  check('mobile hashes on the device', /Crypto\.digestStringAsync/.test(src))
  check('mobile sends only the digest',
    /body\.national_id_hash = digest/.test(code(FILES.mobileLib))
    && !/body\.national_id\s*=/.test(code(FILES.mobileLib)))
}

// ===========================================================================
// 4. A face match never identifies anybody
// ===========================================================================

if (exists(FILES.faceMatch)) {
  const src = code(FILES.faceMatch)
  const doc = read(FILES.faceMatch)

  check('the response always says identified: false',
    /out\.put\("identified", false\)/.test(src)
    && !/out\.put\("identified", true\)/.test(src))
  check('the response demands human confirmation',
    /out\.put\("requires_human_confirmation", true\)/.test(src))
  check('the advisory-only contract is documented, not incidental',
    /never returns an identification/i.test(doc) && /confirmation is the evidence/i.test(doc))
  check('below-threshold scores are discarded, not returned',
    /if \(score < cfg\.getFaceMatchThreshold\(\)\) \{\s*continue;/.test(src),
    'a returned sub-threshold score against a classified subject is a disclosure '
    + 'with no operational use')
  check('the corpus is clearance-filtered before scoring',
    /Rbac\.allowedClearances\(user\.clearance\(\)\)/.test(src))
  check('the best score is taken per person, not per image',
    /bestScore\.put\(face\.suspectId\(\), score\)/.test(src),
    'one person with six photographs would otherwise fill the candidate list')
  check('ties break deterministically',
    /byScoreDesc\(\)/.test(src) && /thenComparing/.test(src),
    'an officer who retries a scan must not be shown a different first face — the '
    + 'first face is the one people confirm')
  check('a mismatched embedding length is refused',
    /probe\.length != cfg\.getFaceEmbeddingDimension\(\)/.test(src),
    'scoring a wrong-length vector compares against nothing and reports clear')
  check('corpus size is reported so an empty corpus is distinguishable',
    /out\.put\("corpus_size"/.test(src) && /out\.put\("corpus_available"/.test(src),
    '"no match against 0 stored faces" is not evidence of anything')
}

if (exists(FILES.verifySvc)) {
  const src = code(FILES.verifySvc)
  check('a face scan records CANDIDATES, never RESOLVED',
    /Outcome\.CANDIDATES\s*:\s*VerificationLog\.Outcome\.NO_MATCH/.test(src))
  check('a face scan raises no alert and writes no sighting',
    !/alertRaiser|raiseTargeted|raiseBroadcast|recordSighting/.test(src),
    'a similarity score is not grounds for an operational act against a named person')
  check('a face scan retains nothing about the citizen',
    /\/\/ NOT a criminal-record find[\s\S]{0,200}false,/.test(read(FILES.verifySvc))
    || /false,\s*\n\s*result\.anyProposed\(\)/.test(src))
  check('matching needs person_media:read',
    /!user\.can\("person_media:read"\)/.test(src))
  check('confirmation is clearance-checked',
    /Rbac\.allowedClearances\(user\.clearance\(\)\)[\s\S]{0,200}IDENTITY_CONFIRM_DENIED|IDENTITY_CONFIRM_DENIED/.test(src))
}

// The threshold, and the stated false-match rate it is designed to.
if (exists(FILES.props)) {
  const src = read(FILES.props)
  check('the threshold is configurable, not magic',
    /faceMatchThreshold/.test(src) && /DEFAULT_FACE_MATCH_THRESHOLD = 0\.62/.test(src))
  check('the false-match rate assumption is stated',
    /false match rate/i.test(src) && /1e-4|1 in 10,000/.test(src),
    'a threshold without a stated operating point is a magic number with a comment')
  check('the asymmetry of the two errors is argued',
    /not symmetric|are not symmetric/i.test(src))
}

// The UI must not turn a candidate into an identification.
if (exists(FILES.ui)) {
  const src = read(FILES.ui)
  check('candidates are rendered as a question',
    /is one of these the person in front of you/i.test(src))
  check('confirming is an explicit act', /This is them/.test(src))
  check('the UI never auto-confirms a single candidate',
    !/candidates\.length === 1/.test(src),
    'the "if there is only one, it must be him" line is the failure mode here')
  check('onResolved fires only on RESOLVED or an explicit confirm',
    /res\.outcome === 'RESOLVED' && res\.subject/.test(src)
    && /onResolved\?\.\(candidate\.suspect_id/.test(src))
}

// ===========================================================================
// 5. Capability detection is real, and the fallback is never a dead button
// ===========================================================================

if (exists(FILES.capability)) {
  const src = read(FILES.capability)
  check('capability comes from enumerateDevices',
    /enumerateDevices\(\)/.test(src) && /kind === 'videoinput'/.test(src))
  check('no user-agent sniffing anywhere in the detector',
    !/userAgent|navigator\.platform|iPhone|Android/i.test(code(FILES.capability)),
    'a UA test offers a camera button that does nothing on a laptop and hides it '
    + 'on a tablet that has one')
  check('a secure context is required for camera methods',
    /secureContext/.test(src) && /cap\.camera && cap\.secureContext/.test(src))
  check('the three non-camera methods are always available',
    /case 'MANUAL_ID':\s*case 'NAME_SEARCH':\s*case 'PHONE_SEARCH':\s*return true/.test(code(FILES.capability)))
  check('every unavailable reason names the alternative',
    /use the National ID number/.test(src) && /works on every device/.test(src),
    '"camera unavailable" alone leaves an officer at a checkpoint with no next step')
}

// One detector, not several.
const detectors = []
for (const dir of [w('components'), w('lib'), w('hooks'), w('app')]) {
  if (!exists(dir)) continue
  ;(function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (/\.tsx?$/.test(e.name) && /enumerateDevices/.test(read(p))) detectors.push(p)
    }
  })(dir)
}
check('exactly one place detects the camera',
  detectors.length === 1 && detectors[0] === FILES.capability,
  detectors.map(p => path.relative(WEB, p)).join(', ')
  + ' — two detectors that disagree is a button that appears on one screen and not the next')

if (exists(FILES.capture)) {
  check('PersonMediaCapture uses the shared detector',
    /detectCapability/.test(read(FILES.capture))
    && !/enumerateDevices/.test(read(FILES.capture)))
}

if (exists(FILES.ui)) {
  const src = read(FILES.ui)
  check('an unavailable method is absent, not disabled',
    /methods\.map\(m =>/.test(src) && !/disabled=\{!methodAvailable/.test(src))
  check('the reason is stated once, in words', /cameraHidden/.test(src))
}

// ===========================================================================
// 6. Images: private, clearance-gated, audited on every read
// ===========================================================================

if (exists(FILES.media)) {
  const src = code(FILES.media)
  check('the bucket is the private one', /BUCKET = "person-media"/.test(src))
  check('no public URL is ever built',
    !/getPublicUrl|\/object\/public\//.test(src),
    'a public URL publishes the biometric corpus to anyone who ever saw one link')
  check('reads are signed and short-lived',
    /\/storage\/v1\/object\/sign\//.test(src) && /SIGNED_URL_TTL_SECONDS = 300/.test(src))
  check('listing images is audited', /PERSON_MEDIA_VIEWED/.test(src))
  check('a refused read is audited too', /PERSON_MEDIA_READ_DENIED/.test(src))
  check('clearance is enforced on the subject',
    /Rbac\.allowedClearances\(user\.clearance\(\)\)\.contains\(subject\.getClearanceLevel\(\)\)/.test(src))
}

if (exists(FILES.enrolment)) {
  const src = code(FILES.enrolment)
  check('enrolment is clearance-gated', /FACE_ENROLMENT_DENIED/.test(src))
  check('enrolment is audited', /FACE_ENROLLED/.test(src))
  check('only FACE images can be enrolled', /"FACE"\.equalsIgnoreCase/.test(src))
  // Scoped to the audit call. `body.get("embedding")` reads the request field
  // and is not a leak; what must not appear is the vector in the audit row.
  const auditBlock = src.slice(src.indexOf('FACE_ENROLLED'), src.indexOf('.context(ctx).save()',
    src.indexOf('FACE_ENROLLED')))
  check('the audit names the image by hash, not by vector',
    /"media_sha256"/.test(auditBlock) && !/embedding/i.test(auditBlock),
    'an audit row can name the object without carrying the biometric itself')
  check('the response does not echo the vector',
    !/out\.put\("embedding"/.test(src))
}

if (exists(FILES.faceStore)) {
  const src = read(FILES.faceStore)
  check('embeddings never leave the server — stated and structural',
    /Embeddings never leave the server/.test(src)
    && !/public .*float\[\] .*get(Embedding|Vector)\(/.test(code(FILES.faceStore)))
  check('vectors are normalised on write, not trusted',
    /float\[\] unit = normalise\(vector\)/.test(code(FILES.faceStore)))
  check('a zero vector cannot produce NaN',
    /if \(norm == 0 \|\| Double\.isNaN\(norm\)\)/.test(code(FILES.faceStore)),
    'a NaN sorts unpredictably and can land above the threshold')
  check('similarity is clamped',
    /Math\.max\(-1, Math\.min\(1, dot\)\)/.test(code(FILES.faceStore)))
}

// No endpoint may return an embedding.
const controllers = fs.readdirSync(j('web')).filter(f => f.endsWith('.java'))
const leaks = controllers.filter(f => /embedding/i.test(code(j('web/' + f)))
  && /return|out\.put/.test(code(j('web/' + f)))
  && /getEmbedding|"embedding",/.test(code(j('web/' + f))))
check('no controller returns an embedding', leaks.length === 0, leaks.join(', '))

// ===========================================================================
// 7. The migration
// ===========================================================================

if (exists(FILES.migration)) {
  const sql = read(FILES.migration)
  check('the corpus table is created', /CREATE TABLE IF NOT EXISTS public\.person_face_embeddings/.test(sql))
  check('embeddings cascade from the image',
    /REFERENCES public\.person_media\(id\) ON DELETE CASCADE/.test(sql),
    'an erasure that removed the photograph but left a vector that still matches '
    + 'the face would not be an erasure')
  check('the dimension is constrained',
    /array_length\(embedding, 1\) = dimension/.test(sql),
    'a wrong-length vector would silently poison every future match')
  check('the model is part of the key',
    /UNIQUE \(media_id, model\)/.test(sql),
    'two embeddings from different models are not comparable')
  check('the verification log is widened, not replaced',
    /ALTER TABLE public\.nid_verifications/.test(sql)
    && /ADD COLUMN IF NOT EXISTS verification_method/.test(sql))
  check('national_id_hash becomes nullable',
    /ALTER COLUMN national_id_hash DROP NOT NULL/.test(sql),
    'a face scan, a name search and a phone search carry no National ID')
  check('the enum is deliberately not altered',
    /ALTER TYPE \.\.\. ADD VALUE cannot be used/.test(prose(FILES.migration))
    && !/^\s*ALTER TYPE/m.test(sql.replace(/^\s*--.*$/gm, '')),
    'ADD VALUE cannot be used in the transaction that then writes the new value, '
    + 'so the decision not to extend the enum has to be both taken and recorded')
  check('why pgvector is not used is written down',
    /WHY NOT pgvector/.test(sql) && /does not exist and the extension is not enabled/.test(sql))
  check('the pgvector upgrade path is recorded', /USING ivfflat/.test(sql))
  check('the migration is re-runnable',
    !/CREATE TABLE public\./.test(sql.replace(/CREATE TABLE IF NOT EXISTS/g, ''))
    && /IF NOT EXISTS/.test(sql))
}

// ===========================================================================
// 8. NIDA stays behind its boundary
// ===========================================================================

if (exists(FILES.nida)) {
  const src = read(FILES.nida)
  check('the adapter takes a hash, not digits',
    /Optional<Boolean> exists\(String nationalIdHash\)/.test(src))
  check('the shipped implementation answers "not checked"',
    /return Optional\.empty\(\)/.test(src) && /live\(\) \{\s*return false;/.test(code(FILES.nida)))
  check('the mock does not fabricate a positive',
    /deliberately does <b>not<\/b> return\s*\n?\s*\* \{@code true\}/.test(src)
    || /does not return \{@code true\}/.test(src)
    || /A mock that says yes/.test(src),
    'a mock that says yes puts a green "NIDA verified" tick on screen that nobody earned')
  check('no live HTTP client is wired',
    !/RestClient|HttpClient|WebClient/.test(code(FILES.nida)))
}

if (exists(FILES.verifySvc)) {
  const src = code(FILES.verifySvc)
  check('NIDA is not conflated with the criminal-record answer',
    /nida\.exists\(hash\)/.test(src) && /nidaMatch\.orElse\(null\)/.test(src))
  check('"not checked" is reported as its own state',
    /out\.put\("nida_checked", nida\.live\(\)\)/.test(src))
}

// ===========================================================================
// 9. Wiring
// ===========================================================================

if (exists(FILES.clearanceUi)) {
  const src = read(FILES.clearanceUi)
  check('the P10 capture slot is filled by P11',
    /<IdentityVerification/.test(src) && /onIdentifier=/.test(src))
  check('the slot hands back an identifier, not a verdict',
    /onIdentifier=\{\(m, v\) => fill\(m as ClearanceMethod, v\)\}/.test(src),
    'the identity endpoint answers who; the clearance endpoint answers what is '
    + 'held against them — merging them makes a face scan a record disclosure')
}

if (exists(FILES.mobileScreen)) {
  const src = read(FILES.mobileScreen)
  check('the mobile screen offers the methods from the shared module',
    /offeredMethods\(cameraGranted, server\)/.test(src))
  check('mobile candidates require an explicit confirmation', /This is them/.test(src))
  check('mobile falls back to manual when the camera is refused',
    /setMethod\('MANUAL_ID'\)/.test(src) && /it is the exact method/.test(src))
  check('the missing on-device extractor is stated, not faked',
    /no on-device face extractor/.test(src) && !/Math\.random/.test(src),
    'a fabricated embedding would put nonsense in a national biometric index and '
    + 'score it against real people')
}

// ===========================================================================
// LIVE
// ===========================================================================

async function live() {
  const { JWT_SECRET, SUPABASE_URL, SERVICE_ROLE_KEY } = require('./env')
  const { SignJWT } = require('jose')
  const { createClient } = require('@supabase/supabase-js')
  const { createHash, randomUUID } = require('crypto')

  const BASE = process.env.BASE || 'http://localhost:8080/api/v1'
  const secret = new TextEncoder().encode(JWT_SECRET)
  const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })
  const sha = v => createHash('sha256').update(v).digest('hex')

  const { data: users, error: userErr } = await db.from('users')
    .select('id, badge_number, full_name, role, institution, clearance_level')
  if (userErr) { notes.push('live skipped: ' + userErr.message); return }
  const byRole = {}
  for (const u of users) if (!byRole[u.role]) byRole[u.role] = u

  async function token(role) {
    const u = byRole[role]
    if (!u) return null
    return new SignJWT({
      user_id: u.id, badge_number: u.badge_number, full_name: u.full_name,
      institution: u.institution, role: u.role, clearance: u.clearance_level,
      session_id: randomUUID(), type: 'access',
    }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt()
      .setExpirationTime(Math.floor(Date.now() / 1000) + 3600).sign(secret)
  }

  async function call(role, method, url, body) {
    const t = role === null ? null : await token(role)
    const res = await fetch(BASE + url, {
      method,
      headers: {
        ...(t ? { authorization: `Bearer ${t}` } : {}),
        'content-type': 'application/json',
        'x-gps-lat': '-1.9441', 'x-gps-lng': '30.0619',
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    let json; try { json = await res.json() } catch { json = null }
    return { status: res.status, json }
  }

  let logGeneralised = false

  // Reachability.
  try {
    const ping = await call('NISS_DIRECTOR', 'GET', '/identity/capabilities')
    if (ping.status !== 200) {
      notes.push(`live skipped: ${BASE}/identity/capabilities answered ${ping.status}`)
      return
    }
    notes.push('server capabilities: '
      + `face_match=${JSON.stringify(ping.json.face_match)} `
      + `threshold=${ping.json.face_match_threshold} `
      + `log_generalised=${ping.json.verification_log_generalised}`)

    check('capabilities does not leak a model beyond its name',
      !JSON.stringify(ping.json).includes('embedding_v') && !('corpus' in ping.json))

    logGeneralised = ping.json.verification_log_generalised === true
    if (!logGeneralised) {
      unproven.push('identity_p11_migration.sql is NOT applied — the generalised '
        + 'verification log and the whole face-match path are unproven live. '
        + 'Apply it in the Supabase SQL editor, then re-run.')
    }
  } catch (e) {
    notes.push(`live skipped: ${BASE} unreachable (${e.message})`)
    return
  }

  // ── Permissions ─────────────────────────────────────────────────────────
  check('unauthenticated verification is refused',
    (await call(null, 'POST', '/identity/verify',
      { method: 'MANUAL_ID', national_id: '1199080012345678' })).status === 401)

  check('a village leader cannot use the identity endpoint',
    (await call('VILLAGE_LEADER', 'POST', '/identity/verify',
      { method: 'MANUAL_ID', national_id: '1199080012345678' })).status === 403,
    'nid:scan:result_only exists to withhold exactly the name this returns')

  check('unauthenticated media fetch is refused',
    (await call(null, 'GET', '/suspects/' + randomUUID() + '/media')).status === 401)

  check('a village leader cannot list photographs',
    (await call('VILLAGE_LEADER', 'GET', '/suspects/' + randomUUID() + '/media')).status === 403)

  check('a village leader cannot enrol a face',
    (await call('VILLAGE_LEADER', 'POST', '/identity/face-enrolment',
      { media_id: randomUUID(), embedding: [0, 1] })).status === 403)

  // ── Fixtures: one person, reachable five ways ───────────────────────────
  const stamp = Date.now()
  const NID = ('7' + String(stamp)).padEnd(16, '0').slice(0, 16)
  const PASSPORT = 'ZZ' + String(stamp).slice(-7)
  const PHONE = '078' + String(stamp).slice(-7)
  const NAME = `ZZIdentity Subject${String(stamp).slice(-4)}`
  const created = []

  try {
    const { data: person, error } = await db.from('suspects').insert({
      first_name: 'ZZIdentity',
      last_name: `Subject${String(stamp).slice(-4)}`,
      status: 'ACTIVE', clearance_level: 'UNCLASSIFIED', threat_level: 1,
      owning_institution: 'RNP',
      national_id_hash: sha(NID),
      passport_number: PASSPORT,
      notes: 'P11 verification fixture — delete on sight',
    }).select('id').single()
    if (error) throw new Error('fixture person: ' + error.message)
    created.push(person.id)

    // The phone lives on person_profiles, which may not be migrated.
    let prof = await db.from('person_profiles')
      .insert({ suspect_id: person.id, telephone: PHONE }).select('suspect_id').single()
    if (prof.error) {
      prof = await db.from('person_profiles')
        .insert({ suspect_id: person.id, telephone: PHONE }).select('suspect_id').single()
    }
    const phoneUsable = !prof.error
    if (!phoneUsable) {
      unproven.push('person_profiles unavailable (' + prof.error.message
        + ') — PHONE_SEARCH could not be exercised')
    }

    // ── Every method resolves the SAME subject_id ─────────────────────────
    const resolved = {}
    const attempts = [
      ['MANUAL_ID',     { method: 'MANUAL_ID',     national_id: NID }],
      ['ID_SCAN',       { method: 'ID_SCAN',       national_id_hash: sha(NID) }],
      ['PASSPORT_SCAN', { method: 'PASSPORT_SCAN', passport: PASSPORT }],
      ['NAME_SEARCH',   { method: 'NAME_SEARCH',   full_name: NAME }],
    ]
    if (phoneUsable) attempts.push(['PHONE_SEARCH', { method: 'PHONE_SEARCH', phone: PHONE }])

    for (const [label, body] of attempts) {
      const r = await call('NISS_DIRECTOR', 'POST', '/identity/verify', body)
      check(`${label} resolves the fixture`,
        r.status === 200 && r.json?.outcome === 'RESOLVED' && !!r.json?.subject,
        `${r.status} ${r.json?.outcome} ${JSON.stringify(r.json?.subject ?? {}).slice(0, 90)}`)
      if (r.json?.subject?.id) resolved[label] = r.json.subject.id
      check(`${label} returns no plaintext National ID`,
        !JSON.stringify(r.json).includes(NID),
        'the response carried the digits')
    }

    const distinct = new Set(Object.values(resolved))
    check('every method resolves to the SAME subject_id',
      distinct.size === 1 && distinct.has(person.id),
      `${Object.keys(resolved).length} methods produced ${distinct.size} ids — `
      + 'five methods that disagree are five registries')

    // ── Anti-enumeration is inherited from P10 ───────────────────────────
    check('a partial name matches nobody',
      (await call('NISS_DIRECTOR', 'POST', '/identity/verify',
        { method: 'NAME_SEARCH', full_name: 'ZZIdentity' })).json?.outcome === 'NO_MATCH')
    check('a short National ID is refused',
      (await call('NISS_DIRECTOR', 'POST', '/identity/verify',
        { method: 'MANUAL_ID', national_id: '123' })).status === 400)
    check('a malformed hash is refused, not treated as an identifier',
      (await call('NISS_DIRECTOR', 'POST', '/identity/verify',
        { method: 'ID_SCAN', national_id_hash: NID })).status === 400,
      'accepting anything in the hash field would let a caller send the digits '
      + 'in the one field that is never masked')

    // ── Every attempt is logged, with method and GPS ─────────────────────
    const since = new Date(stamp - 5000).toISOString()
    const { data: logs, error: logErr } = await db.from('nid_verifications')
      .select('*').gte('verified_at', since).limit(200)
    if (logErr) {
      unproven.push('nid_verifications unreadable: ' + logErr.message)
    } else if (!logGeneralised) {
      // The writer inserts verification_method, confidence and candidate_count —
      // columns the migration adds. Without it every insert fails and is
      // swallowed by the REQUIRES_NEW catch, which is the correct behaviour (a
      // verification must not fail because its log row could not be written) and
      // is NOT evidence that logging is broken. Reported as unproven rather than
      // as a failure, because the two need completely different responses.
      unproven.push(`verification logging is unproven: ${logs.length} rows, and the `
        + 'P11 columns do not exist yet, so every insert is being refused and '
        + 'swallowed. This becomes a hard assertion once the migration is applied.')
    } else {
      check('verification attempts are logged', logs.length > 0, `${logs.length} rows`)
      if (logs.length) {
        check('every logged attempt carries GPS',
          logs.every(l => l.location_lat !== null && l.location_lng !== null),
          `${logs.filter(l => l.location_lat === null).length} rows without coordinates`)
        check('no log row carries a plaintext National ID',
          !JSON.stringify(logs).includes(NID))
        if ('verification_method' in logs[0]) {
          const methods = new Set(logs.map(l => l.verification_method))
          check('the log distinguishes the methods',
            methods.size >= 3, [...methods].join(','))
          check('misses are logged as well as hits',
            logs.some(l => l.outcome === 'NO_MATCH'),
            'a log of only hits cannot show somebody probing the register')
        }
      }
    }

    // ── Face matching ────────────────────────────────────────────────────
    const caps = await call('NISS_DIRECTOR', 'GET', '/identity/capabilities')
    const corpusReason = caps.json?.face_match?.reason

    if (corpusReason === 'MIGRATION_NOT_APPLIED') {
      unproven.push('the face corpus table is absent, so face matching is unproven '
        + 'live. The matcher\'s contract is asserted statically above.')
      check('an absent corpus is reported, not silently treated as "no match"',
        caps.json.face_match.available === false
        && caps.json.face_match.reason === 'MIGRATION_NOT_APPLIED')
    } else {
      // A media row is enough: matching never touches image bytes.
      const { data: mediaRow, error: mediaErr } = await db.from('person_media').insert({
        suspect_id: person.id, media_type: 'FACE', capture_source: 'UPLOAD',
        storage_bucket: 'person-media',
        storage_path: `${person.id}/p11-fixture-${stamp}.jpg`,
        mime_type: 'image/jpeg', sha256: sha('p11-fixture-' + stamp),
        clearance_level: 'UNCLASSIFIED',
      }).select('id').single()

      if (mediaErr) {
        unproven.push('could not create a media fixture: ' + mediaErr.message)
      } else {
        const dim = caps.json.face_embedding_dimension
        // A deterministic unit-ish vector, and one orthogonal to it. The first
        // must match itself; the second must match nothing.
        const same = Array.from({ length: dim }, (_, i) => (i % 2 === 0 ? 1 : 0))
        const orthogonal = Array.from({ length: dim }, (_, i) => (i % 2 === 0 ? 0 : 1))

        const enrolled = await call('NISS_DIRECTOR', 'POST', '/identity/face-enrolment',
          { media_id: mediaRow.id, embedding: same })
        check('a face can be enrolled',
          enrolled.status === 200 && enrolled.json?.enrolled === true,
          `${enrolled.status} ${JSON.stringify(enrolled.json).slice(0, 120)}`)
        check('enrolment does not echo the embedding',
          !JSON.stringify(enrolled.json ?? {}).includes('"embedding"'))

        const hit = await call('NISS_DIRECTOR', 'POST', '/identity/verify',
          { method: 'FACE_SCAN', embedding: same })
        check('an above-threshold face returns CANDIDATES',
          hit.json?.outcome === 'CANDIDATES' && hit.json?.candidates?.length > 0,
          `${hit.status} ${hit.json?.outcome}`)
        check('an above-threshold face is NOT an identification',
          hit.json?.identified === false && hit.json?.requires_human_confirmation === true,
          'this is the property the whole design rests on')
        check('the candidate is the fixture',
          hit.json?.candidates?.[0]?.suspect_id === person.id)
        check('the candidate carries its similarity',
          typeof hit.json?.candidates?.[0]?.similarity === 'number')
        check('no embedding comes back',
          !JSON.stringify(hit.json).includes('"embedding"'))

        const miss = await call('NISS_DIRECTOR', 'POST', '/identity/verify',
          { method: 'FACE_SCAN', embedding: orthogonal })
        check('a below-threshold face returns nobody',
          miss.json?.outcome === 'NO_MATCH' && (miss.json?.candidates ?? []).length === 0,
          `${miss.json?.outcome} with ${(miss.json?.candidates ?? []).length} candidates`)
        check('a below-threshold face is still not an identification',
          miss.json?.identified === false)

        const wrongSize = await call('NISS_DIRECTOR', 'POST', '/identity/verify',
          { method: 'FACE_SCAN', embedding: [1, 2, 3] })
        check('a wrong-length embedding is refused', wrongSize.status === 400)

        // The confirmation, and that it is what gets recorded.
        if (hit.json?.verification_id && hit.json?.candidates?.length) {
          const confirmed = await call('NISS_DIRECTOR', 'POST', '/identity/confirm', {
            verification_id: hit.json.verification_id,
            subject_id: hit.json.candidates[0].suspect_id,
          })
          check('a candidate can be confirmed',
            confirmed.status === 200 && confirmed.json?.confirmed === true,
            `${confirmed.status}`)

          const { data: row } = await db.from('nid_verifications')
            .select('outcome, confirmed_by, suspect_id_linked')
            .eq('id', hit.json.verification_id).maybeSingle()
          check('the confirmation is what the log records',
            row?.outcome === 'RESOLVED' && row?.confirmed_by != null
            && row?.suspect_id_linked === person.id,
            JSON.stringify(row))
        }

        // A face scan must not have raised anything.
        const { data: faceAlerts } = await db.from('alerts')
          .select('id').eq('suspect_id', person.id)
        check('a face match raises no alert', (faceAlerts?.length ?? 0) === 0,
          'a similarity score is not grounds for an operational act')
        const { data: faceEvents } = await db.from('intelligence_events')
          .select('id').eq('suspect_id', person.id)
        check('a face match writes no sighting', (faceEvents?.length ?? 0) === 0)
      }
    }

  } finally {
    if (created.length) {
      const { data: bv } = await db.from('border_verifications')
        .select('id').in('ims_suspect_id', created)
      if (bv?.length) await db.from('border_verifications').delete().in('id', bv.map(r => r.id))
      for (const t of ['person_face_embeddings', 'alerts', 'location_records',
        'intelligence_events', 'nid_verifications', 'person_media', 'person_profiles']) {
        const col = t === 'nid_verifications' ? 'suspect_id_linked' : 'suspect_id'
        await db.from(t).delete().in(col, created)
      }
      await db.from('suspects').delete().in('id', created)
      const { count } = await db.from('suspects')
        .select('id', { count: 'exact', head: true }).in('id', created)
      check('every fixture was deleted', (count ?? 0) === 0,
        `${count} fixture people still in the register — REMOVE THEM: ${created.join(', ')}`)
    }
  }
}

// ===========================================================================

async function main() {
  if (LIVE) {
    try {
      await live()
    } catch (e) {
      failures.push('live section threw: ' + e.message + '\n' + (e.stack ?? ''))
    }
  }

  console.log('')
  console.log('verify-identity — P11' + (LIVE ? ' (live)' : ''))
  console.log('─'.repeat(64))
  for (const n of notes) console.log('  note ' + n)
  if (notes.length) console.log('')
  for (const u of unproven) console.log('  UNPROVEN ' + u)
  if (unproven.length) console.log('')
  for (const f of failures) console.log('  FAIL ' + f)
  console.log('')
  console.log(`  ${pass} passed, ${failures.length} failed`
    + (unproven.length ? `, ${unproven.length} unproven` : ''))
  if (!LIVE) console.log('  (run with --live against a running backend)')
  process.exit(failures.length ? 1 : 0)
}

main()
