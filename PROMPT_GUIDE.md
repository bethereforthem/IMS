# IMS Rwanda — Implementation Prompt Guide

**Purpose:** a ready-to-use library of engineering prompts that turn the national mandate
("prevent criminal cases before they happen; track criminals anywhere in the country and
know where they are going") into 13 sequenced, independently verifiable work packages.

**How to use it:** paste **§1 (Standing Context)** once at the start of a fresh session,
then paste **exactly one prompt from §5** and let it run to completion before moving to the
next. Do not batch. Each prompt is self-contained, states its own Definition of Done, and
ends by demanding a verification script and a written report.

---

## 0. Why this guide exists

The system is already large: a Next.js 16 web app (~87 API route files), a Spring Boot
backend mid-migration, a Supabase Postgres schema of ~40 tables, a Flutter mobile client,
and a Raspberry Pi edge agent. Vague prompts against a codebase this size produce
plausible-looking work that silently breaks a neighbouring institution's dashboard.

Every prompt below therefore carries four things a bare task description does not:

1. **Anchors** — the exact files, tables, and enums the change must touch.
2. **Guardrails** — the known failure modes of *this* codebase (schema drift, enum casts,
   theme tokens, the immutable audit log) so they are not rediscovered the hard way.
3. **A verification contract** — a `web/scripts/verify-*.js` harness that must pass before
   the task is called done.
4. **A blast-radius statement** — what must keep working unchanged.

---

## 1. Standing Context Block

> Paste this **once** at the top of any new session, before the first task prompt.

```
You are working on Sentinel — Rwanda's national intelligence platform, at
d:\InnovationHub\RCIMS. Read this context fully before your first tool call; treat it as
binding for the whole session.

MISSION
The system exists to (a) prevent criminal cases before they happen and (b) track subjects
of interest anywhere in Rwanda, including where they are heading. Every feature must serve
one of those two ends, or it does not belong. Six institutions — NISS, RNP, RIB, RDF, RCS
and Village Leaders — record into ONE centralised database. No institution keeps a private
store.

ARCHITECTURE (verify before relying on any of it)
- Web/UI: Next.js 16 App Router at web/ (:3000). Routes grouped as (auth) and (dashboard);
  one dashboard folder per institution: niss, rnp, rib, rdf, rcs, patrol (village leader),
  admin, plus the cross-institution intel workspace at (dashboard)/intel.
- API: **Java Spring Boot at backend/ is the backend** (package rw.gov.ims, :8080).
  web/next.config.js rewrites ALL /api/v1/:path* to IMS_BACKEND_URL in the beforeFiles
  bucket, unconditionally. 18 controllers cover 84 endpoint paths.
  84 legacy TypeScript route.ts files remain under web/src/app/api/v1/** but are DEAD —
  beforeFiles wins over the filesystem router, so they never execute. Editing one has no
  effect. They are a rollback option only if you also revert the rewrite.
  Verified coverage: 83 of 84 TS routes are fully served by Java. The single gap is
  PATCH and DELETE on /suspects/{id} — SuspectController implements only GET list,
  GET /{id} and POST, so those two verbs 405. Nothing calls them today (suspectsApi
  exposes only list/get/getWanted/create), but it means there is no way to update or
  remove a suspect record: P02 and P05 must add it.
- Database: Supabase Postgres. Schema lives in database/*.sql. Migrations are applied BY
  HAND in the Supabase SQL editor — writing a .sql file does not apply it. As of the last
  audit these were still unapplied: corrections_personal_info_migration.sql,
  person_profile_migration.sql, user_preferences_migration.sql. Confirm before assuming.
- Mobile: mobile/ — **Flutter (Dart) only**, Android and iOS. The Expo/React Native
  client was deleted on 2026-09-04; do not reintroduce it. Recover it from git history
  if ever needed. The app talks DIRECTLY to Spring Boot on :8080, never through Next.
  Camera-dependent flows (ID/passport scan, face scan) are mobile-only by design.
  Verify with: flutter analyze; flutter test; node tool/verify_mobile.js;
  node tool/gen_rbac.js --check. The last two matter — verify_mobile.js diffs every
  endpoint the app calls against the Java controllers (the previous client shipped
  three that did not exist), and the Dart RBAC matrix is GENERATED from Rbac.java.
- Edge: edge/node_agent.py — Raspberry Pi camera nodes.

RUNNING IT
- Backend: bash backend/run-backend.sh [--build]. NEVER `mvnw spring-boot:run` — it
  rewrites target/classes under the live JVM and every endpoint then 401s with a buried
  NoClassDefFoundError that looks exactly like an auth bug.
- Web: cd web && npm run dev.
- If "login is broken", check that :8080 is up BEFORE reading auth code. The proxy sends
  every API call there; a dead backend presents as a login failure.

CODEBASE LAWS (violating any of these has already cost this project real time)
1. Postgres enums: the JDBC URL uses stringtype=unspecified, so every optional parameter
   in a native query MUST be cast — cast(:x as text), cast(:x as boolean). Untyped nulls
   produce 42P18. Arrays need cast(:x as institution_type[]) with a literal '{RNP}'.
2. Jackson is globally SNAKE_CASE. Clients read full_name, page_size. A camelCase field
   renders blank with no error.
3. audit_log rows are immutable (DB trigger). Hibernate entities over it need
   @Immutable or a later flush kills the caller's transaction. Audit writes live in their
   own REQUIRES_NEW beans; self-invocation makes the annotation inert.
4. PostgREST rejects the WHOLE statement on one unknown column. A typo'd column name is a
   silent no-op that still returns success. Run `node web/scripts/audit-schema.js` after
   ANY schema or query change — it cross-references every .from() chain against the SQL.
5. Theming: light/dark works by re-declaring Tailwind scales as CSS variables
   (tailwind.config.ts + generated src/app/theme-tokens.css). Steps are POSITIONAL —
   700-950 = surfaces, 500-600 = fixed accents, 50-400 = text. Never hardcode a hex, never
   edit theme-tokens.css. Canvas/SVG attributes/PDF read lib/chart-theme.ts instead.
   Run `npm run theme:verify` (103 checks) after any visual change.
6. RBAC is duplicated: web/src/lib/rbac.ts PERMISSIONS and the Java RBAC matrix. A new
   permission must be added to BOTH or the proxy and the fallback disagree.
7. Clearance gating is real: CLEARANCE_RANK UNCLASSIFIED<CONFIDENTIAL<SECRET<TOP_SECRET.
   Any new read path over person or case data must filter by it and audit denials.
8. API responses are UNWRAPPED — apiSuccess returns the payload directly, not {data:...}.
9. PDFs use pdfmake 0.3 via lib/pdf-fonts.ts (Tahoma, addVirtualFileSystem + addFonts).
   The 0.2-era `pdfMake.vfs =` pattern is inert and fails silently.
10. On Windows, `node -e` eats double quotes — write a script file instead.

WORKING AGREEMENT
- Scan before you change. Cite file:line for anything you assert about current behaviour.
- No fabricated data in production paths. Seed/demo data goes through real APIs, is
  idempotent, and is labelled as test provenance where the schema supports it.
- Every task ends with: a verify script under web/scripts/, a green `next build`, and a
  short written report of what changed, what you verified, and what you could not.
- Commit one file per commit and push each, stopping on the first failure.
- If a requirement conflicts with a codebase law or with Rwandan data-protection duty,
  implement the rest, and surface the conflict as an explicit decision for me — do not
  silently pick a side.
```

---

## 2. Prompt anatomy

Every prompt in §5 follows the same eight-part shape. Keep the shape if you write your own.

| Part | Function |
|---|---|
| **Role & mission link** | Ties the task to prevention or tracking, so trade-offs resolve in the right direction |
| **Current state** | What exists today, with paths — prevents rebuilding what is already there |
| **Objective** | One sentence, testable |
| **Scope — in** | The enumerated deliverables |
| **Scope — out** | Explicit non-goals; the main defence against scope creep |
| **Constraints** | Task-specific traps beyond the standing laws |
| **Definition of Done** | Checkbox list, each item independently checkable |
| **Verification & report** | The harness to write, the checks it must contain, the report format |

---

## 3. Global engineering rules (binding on all 13 tasks)

1. **One database, six recorders.** Any new record type gets a single table (or a typed
   discriminator on an existing one) with an `owning_institution` column. Never create an
   institution-specific table.
2. **Every new record is searchable.** If it names a person, that person must be reachable
   through global search (name, national ID hash, phone) and must appear in
   `SuspectDetailModal`'s 360° profile. A record nobody can find prevents nothing.
3. **Every new record is filterable and reportable.** New tables must expose the standard
   filter dimensions (institution, date range, status, district, classification) from day
   one — P09 and P12 depend on this being uniform.
4. **National ID is never stored in plaintext.** SHA-256 of the digits-only string into
   `suspects.national_id_hash`; display masked (`••••1234`). Passports may be stored plain
   per current schema.
5. **Deletion is soft and audited by default.** Where the mandate requires true erasure
   (P05), it must be an explicit, separately named, permission-gated operation with a
   retained non-identifying audit stub.
6. **Clearance and institution scoping are enforced server-side**, never by hiding UI.
7. **No new hardcoded colours, no new raw Recharts primitives** — use
   `components/charts/ChartPrimitives.tsx`.
8. **Both stacks stay in sync.** If a route is ported to Java, the TS handler stays as
   rollback but must not diverge in contract.

---

## 4. Work packages and dependency order

| # | Package | Mandate item | Depends on |
|---|---|---|---|
| P01 | Record-type foundation & schema | 1, 2 | — |
| P02 | Universal Person Record intake form | 1, 2 | P01 |
| P03 | Desertion register (RNP/RDF/RIB/RCS/NISS) | 2a–2e | P01, P02 |
| P04 | RNP transit register | 2a | P01, P02 |
| P05 | RIB convocation non-compliance register | 2c | P01, P02 |
| P06 | NISS national top-secret case channel | 2e | P01 |
| P07 | Village leader parity & community threat register | 2f | P02 |
| P08 | Remove the officer-rescue subsystem | 3 | — (can run anytime) |
| P09 | Universal filter framework | 4 | P01–P07 |
| P10 | Clearance check for checkpoints ("is this person clear?") | 7 | P01–P07 |
| P11 | Multi-modal identity verification | 7 (verification clause) | P10 |
| P12 | Reporting engine (daily/weekly/monthly/annual/custom) | 5 | P09 |
| P13 | ML dataset, training and serving | 6 | P01–P07, P12 |

P08 is independent — run it early to shrink the surface every later task must keep working.

---

## 5. The prompts

### P01 — Record-type foundation and centralised schema

```
TASK P01 — Record-type foundation for the centralised national register.

MISSION LINK: prevention requires that every institution's knowledge lands in one queryable
place. Today the schema models suspects, cases, warrants, corrections and intelligence
events — it has NO concept of a deserter, a person in transit, or a summoned person who
refused to appear. Those three gaps are the entire reason institutions still keep records
outside the system.

CURRENT STATE — verify each claim before building:
- Core tables: database/supabase_migration.sql (suspects, cases, case_suspects, warrants,
  intelligence_events, location_records, corrections_records, alerts, audit_log, ...).
- Enums declared around L47-L131: institution_type, user_role, clearance_level, source_tag,
  suspect_status, case_status, alert_priority, custody_status, nid_method, crime_category.
- grep confirms no occurrence of "desert", "convocation" or "transit" anywhere in
  web/src, backend/src or database/*.sql.

OBJECTIVE
Introduce ONE additive migration that gives the register first-class support for the three
missing record classes plus the person media the identity checks in P10/P11 will need, and
wire the new enums/columns through both the TypeScript types and the Java domain layer —
without altering the shape of any existing API response.

SCOPE — IN
1. database/national_register_migration.sql, additive only:
   - enum `register_record_type`: DESERTION, TRANSIT, CONVOCATION_NONCOMPLIANCE,
     COMMUNITY_THREAT, NATIONAL_SECURITY, CRIMINAL_CASE.
   - table `service_desertions` — subject person (FK to suspects), originating institution
     (institution_type), service number/rank/unit, date last seen on duty, date declared
     deserted, weapon/equipment taken (jsonb), circumstances, status
     (DESERTED | RETURNED | APPREHENDED | DECEASED | CLEARED), resolution notes,
     recorded_by, clearance_level, standard timestamps.
   - table `transit_records` — subject, origin and destination (district/sector FKs or the
     existing Rwanda location fields), mode of travel, carrier/plate, departure and expected
     arrival, purpose, escorting officer, risk assessment, recorded_by, institution.
   - table `convocation_records` — subject, issuing RIB office, convocation reference,
     issued_at, report_by date, delivery method, service proof, status
     (ISSUED | COMPLIED | NON_COMPLIANT | CLEARED_INNOCENT | ESCALATED_TO_CASE),
     linked case_id (nullable), cleared_at/cleared_by/clearance_reason, recorded_by.
   - table `person_media` — subject FK, media_type (FACE | ID_DOCUMENT | PASSPORT |
     SCENE | OTHER), storage bucket/path, capture source (MOBILE_CAMERA | UPLOAD | EDGE_NODE),
     captured_by, captured_at, sha256, is_primary. Storage bucket policy modelled on
     database/field_media_storage.sql.
   - indexes on every column P09 will filter by: institution, status, created_at, district,
     clearance_level, and the subject FK.
2. TypeScript types in web/src/types/index.ts for all four tables plus the new enum.
3. Java @Entity + repository stubs under backend/src/main/java/rw/gov/ims/domain and
   /repository, with Instant (never OffsetDateTime) on native projections.
4. New permissions in BOTH web/src/lib/rbac.ts and the Java RBAC matrix:
   desertion:read/write, transit:read/write, convocation:read/write, person_media:read/write.
   Grant per the institution matrix in the mandate; do NOT grant desertion:write to
   VILLAGE_LEADER or RNP_PATROL.
5. Extend web/scripts/audit-schema.js so the new tables/enums are part of its corpus.

SCOPE — OUT
No UI, no intake forms, no API routes — those are P02-P07. No changes to existing tables
beyond additive columns. Do not touch the suspects response shape.

CONSTRAINTS
- Additive only: `CREATE TABLE IF NOT EXISTS`, `ALTER TYPE ... ADD VALUE`, no drops.
- The migration must be re-runnable.
- Person identity stays on `suspects` — these tables reference it, they do not duplicate it.
  Extended civil profile belongs in person_profiles (person_profile_migration.sql), which
  may still be unapplied; degrade gracefully if it is.
- Tell me explicitly at the end that this migration must be run by hand in the Supabase SQL
  editor, and give me the exact steps.

DEFINITION OF DONE
[ ] Migration file written, additive, idempotent, indexed
[ ] TS types + Java entities/repositories compile (`npm run build`, `./mvnw -o compile`)
[ ] Permissions added to both RBAC sources and asserted equal by a script
[ ] audit-schema.js extended and passing with 0 findings
[ ] Written summary of every table/column added and which mandate clause it serves

VERIFICATION
Write web/scripts/verify-register-schema.js: parses the new SQL offline, asserts every
table/column/index/enum value exists, asserts the two RBAC matrices agree, and (when the
migration has been applied and a dev server is up) probes each table through PostgREST with
a real column — never `id`, several tables have no id column and an id probe false-negatives.

REPORT BACK
What you added, what you deliberately did not, the exact apply steps, and any place the
mandate's data requirements did not fit the existing identity model.
```

---

### P02 — Universal Person Record intake form

```
TASK P02 — One intake form, six institutions.

MISSION LINK: mandate clause 1 — "all institutions will record information of criminals by
filling a given form and all data should be stored in a single centralised database."
Today each institution has its own bespoke form and several capture different fields for
the same human being, which is why the same person appears three times with three profiles.

CURRENT STATE
- The richest existing intake is the village-leader flow at (dashboard)/patrol/report — it
  captures the mandated 20-field civil profile (full name, party status, father/mother,
  DOB, sex, place of birth, residential and domicile address, phone, email, NID/passport,
  nationality, marital status, profession, properties, health, education, children, alt
  contact) plus a suspected-activity section, and POST /api/v1/patrol/report resolves the
  person against the suspects registry by NID hash then exact name.
- RIB's case intake at (dashboard)/rib/cases/new captures victims/suspects/witnesses/
  crime_info/exhibits/investigators as JSON in investigation_reports.report_data.
- Add modals exist: components/shared/AddSuspectModal, AddCaseModal, AddWarrantModal,
  AddCorrectionModal — each with its own field set.

OBJECTIVE
Extract a single reusable PersonRecordForm plus a shared identity-resolution service, so
that every institution records the same person the same way and the register converges on
one row per human being.

SCOPE — IN
1. components/shared/PersonRecordForm.tsx — the canonical 20-field civil profile, driven by
   a declarative schema (like lib/corrections-schema.ts) so each caller can mark sections
   required/optional/hidden without forking the component. Sections: Identity, Contact,
   Residence (using components/shared/LocationSelector for district/sector/cell/village),
   Family, Socio-economic, Documents & Media, Record-specific payload (slot).
2. lib/person-resolution.ts (server) — ONE implementation of "is this person already in the
   register": NID SHA-256 hash match first, then passport, then exact case-insensitive full
   name, and never merge when two NID hashes differ. Extracted from the patrol/report route
   so both stacks call the same rules. Mirror it in Java as PersonResolutionService.
3. Refactor patrol/report and the four Add*Modal flows to use the shared form + resolver.
   Behaviour must be identical where it is already correct.
4. Media capture slot wired to person_media from P01: photograph upload on desktop,
   camera capture on mobile (feature-detected, never assumed).
5. Field-level provenance: mark values that came from a matched existing record vs typed
   fresh, following the field_sources convention in person_profile_migration.sql.

SCOPE — OUT
No new record types (P03-P07 supply those as payload slots). No face recognition. No
changes to the suspects table shape.

CONSTRAINTS
- Never store plaintext NID; masked display only.
- suspects.nationality is CHAR(3) ISO alpha-3 — long strings fail insert.
- The resolver must not become a person-enumeration oracle: exact match only, no partial.
- Village leaders must keep working without source_attribution:read — that permission
  deliberately is not theirs and granting it would leak every institution's event feed.

DEFINITION OF DONE
[ ] One form component, one resolver, used by every intake path
[ ] No behavioural regression in the village-leader flow (verify-village-reports.js green)
[ ] New person created once, not once per institution, for the same NID
[ ] theme:verify green, next build exits 0

VERIFICATION
web/scripts/verify-person-intake.js — drives each institution's intake through the real API
with the same person, asserts exactly ONE suspects row results, asserts field merging fills
gaps without overwriting, asserts the NID never appears in plaintext in any response body.

REPORT BACK
Which call sites you unified, which you could not and why, and the resolver's exact
match/merge precedence rules as implemented.
```

---

### P03 — Desertion register

```
TASK P03 — Service desertion register for RNP, RDF, RIB, RCS and NISS.

MISSION LINK: mandate clause 2a-2e. A deserted officer with training, and often a weapon,
is a national-security subject. The system must hold every one of them, from every armed
and intelligence institution, because "the system must contain information of all criminal
cases across the country."

CURRENT STATE: `service_desertions` exists only as of P01. No UI, no API, no dashboard
surface anywhere.

OBJECTIVE
Ship the full desertion lifecycle — record, track, resolve — for all five institutions,
using the shared intake form, with each institution seeing its own desertions and NISS/RNP
seeing all (matching the existing cross-institution visibility rule on GET /cases).

SCOPE — IN
1. API (Java first, TS handler kept as rollback):
   - GET /api/v1/desertions — list, filtered, paginated, institution- and clearance-scoped
   - POST /api/v1/desertions — create; resolves or creates the subject via P02's resolver
   - GET /api/v1/desertions/:id — detail incl. subject 360° links
   - PATCH /api/v1/desertions/:id — status transitions with mandatory reason
   - POST /api/v1/desertions/:id/resolve — RETURNED | APPREHENDED | DECEASED | CLEARED
2. UI: a "Desertions" page in each of the five institution dashboards
   ((dashboard)/{rnp,rdf,rib,rcs,niss}/desertions), sharing ONE page component parameterised
   by institution, added to each layout's nav behind desertion:read.
3. Recording a desertion:
   - creates/links the suspect record,
   - sets suspect status to WANTED where the institution declares them so,
   - raises a HIGH alert to NISS and RNP (targeted alert insert needs the
     cast(:targets as institution_type[]) pattern — see AlertRepository.insertTargeted),
   - is audited with extractAuditContext(req).
4. The subject's 360° profile (SuspectDetailModal) gains a "Service Record / Desertion"
   section, and global search surfaces deserters.
5. Dashboard stat tiles: open desertions by institution, days outstanding, weapons
   outstanding.

SCOPE — OUT
No disciplinary-process modelling, no HR integration, no payroll. Desertion here is an
intelligence record, not a personnel action.

CONSTRAINTS
- An institution may only write desertions for ITSELF. Enforce server-side; a NISS officer
  cannot record an RDF desertion.
- Weapon/equipment outstanding is the highest-signal field — make it prominent and
  filterable, and default the alert priority to CRITICAL when a firearm is outstanding.
- Deserter records are at minimum CONFIDENTIAL; NISS records may be TOP_SECRET. Clearance
  filter every read path and audit denials as DESERTION_READ_DENIED.

DEFINITION OF DONE
[ ] All five institutions can record and resolve their own desertions
[ ] Cross-institution visibility matches the documented rule, verified for all 13 roles
[ ] Alerts fire and are targeted correctly
[ ] Deserters findable by name, NID and phone in global search
[ ] audit-schema.js 0 findings, next build 0, theme:verify green

VERIFICATION
web/scripts/verify-desertions.js — for each of the 5 institutions: create, read back, assert
another institution cannot write it, assert an under-cleared role cannot read a TOP_SECRET
one, assert the alert row exists with the right targets, assert the audit row exists.
Assert across the WHOLE corpus, not one sampled row — a check that lands on an empty
collection passes vacuously and has hidden a real bug in this repo before.
```

---

### P04 — RNP transit register

```
TASK P04 — Persons in transit (RNP).

MISSION LINK: mandate clause 2a and the second half of the system goal — "to track
criminals anywhere they are in the country AND when they are going." Transit records are
the movement layer: who is moving, from where, to where, when, and under whose escort.

CURRENT STATE: `transit_records` exists as of P01. RNP has cases, warrants, wanted, map and
incidents pages; there is no movement register. location_records and
agent_tracking sessions track OFFICERS, not subjects.

OBJECTIVE
Give RNP a transit register that uses the standard investigator form, plots movement on the
existing map stack, and turns a transit entry into a prevention signal when the subject has
any adverse record.

SCOPE — IN
1. API: GET/POST /api/v1/transit, GET/PATCH /api/v1/transit/:id, all clearance-scoped.
2. UI at (dashboard)/rnp/transit: table + filters + detail drawer, and a map view reusing
   the Leaflet + Google hybrid stack and lib/mapNav.ts (route between origin and destination
   with the existing /api/v1/geo/search and /api/v1/geo/route proxies).
3. Recording a transit runs an automatic register check on the subject (the same check P10
   will expose publicly): if the person is WANTED, INTERPOL_FLAGGED, has an active warrant,
   an open convocation non-compliance, or a desertion record, raise a CRITICAL alert titled
   for the destination district's command and block silent completion.
4. Movement appears on the subject's 360° profile as a timeline.
5. RNP dashboard tiles: transits today, high-risk transits, destinations concentration.

SCOPE — OUT
No GPS device integration, no live vehicle tracking, no ANPR. Origin/destination are
recorded, not sensed. (Sensing is the edge/IoT layer described in PROJECT_GUIDE.md §12 and
is out of scope here.)

CONSTRAINTS
- Reuse LocationSelector and the Rwanda administrative data in
  data/Rwanda_Administrative_Divisions.csv / lib/rw-locations*.ts. Do not invent a second
  location vocabulary.
- OSRM demo routing is fine for dev; note in the report what must change for production.
- The mandate says RNP uses "the normal form used by RIB investigators" — so the transit
  record's person section MUST be the P02 shared form, not a reduced one.

DEFINITION OF DONE
[ ] Transit CRUD live, institution-scoped to RNP with NISS read
[ ] Adverse-record check fires on create, with alert + audit
[ ] Map renders origin, destination and route; no basemap regression
[ ] Subject profile shows the movement timeline

VERIFICATION
web/scripts/verify-transit.js — creates transits for a clean person and for a WANTED person,
asserts exactly one CRITICAL alert in the second case and none in the first, asserts the
geo proxies are called with cached results, asserts scoping for all roles.
```

---

### P05 — RIB convocation non-compliance register

```
TASK P05 — Convocation issued, person refused to appear.

MISSION LINK: mandate clause 2c. RIB summons a person; they do not come. Until they report,
they are a live intelligence subject — findable at any checkpoint by any institution. When
they do report and are found innocent, they must leave the register. If they are implicated,
they become a case.

CURRENT STATE: `convocation_records` exists as of P01, with the status ladder
ISSUED → COMPLIED | NON_COMPLIANT → CLEARED_INNOCENT | ESCALATED_TO_CASE. Nothing else
exists. RIB already has cases, suspects, team, intelligence and AI pages.

OBJECTIVE
Implement the convocation lifecycle end-to-end, including the erasure rule, in a way that is
both faithful to the mandate and defensible under data-protection duty.

SCOPE — IN
1. API: POST /api/v1/convocations (issue), PATCH .../:id (record appearance),
   POST .../:id/clear (innocent → erase), POST .../:id/escalate (guilty/involved → create or
   link a case), GET list + detail.
2. UI at (dashboard)/rib/convocations: issue form (shared P02 person form + convocation
   fields), an "Outstanding" queue sorted by days overdue, and per-record actions.
3. Automatic status transition: ISSUED becomes NON_COMPLIANT when report_by passes with no
   appearance, via a query-time derivation (NOT a cron — do not add a scheduler for this).
   A NON_COMPLIANT person is visible to the P10 checkpoint check as "has an outstanding RIB
   convocation" — status only, never the underlying case detail.
4. Clearing an innocent person: removes them from the operational register — the convocation
   row, the derived adverse status, and any suspect record CREATED SOLELY by this
   convocation. A suspect who already existed for other reasons is NOT deleted; only this
   convocation's contribution is withdrawn.
5. Escalation: creates or links a case, moves the person into the normal suspects flow, and
   leaves the convocation row as historical context on the case.

SCOPE — OUT
Court process, prosecution files, summons printing/delivery tracking beyond the recorded
delivery method.

CONSTRAINT AND OPEN DECISION — RAISE THIS WITH ME BEFORE IMPLEMENTING STEP 4
"They should be deleted from system" collides with two things already true here: audit_log
rows are immutable by DB trigger, and an erased record leaves no way to prove the system
behaved lawfully. Implement the erasure, but implement it as:
  - hard delete of the convocation row and any solely-derived suspect row, AND
  - a retained, non-identifying audit stub: {action: CONVOCATION_CLEARED, convocation_ref,
    cleared_by, cleared_at, reason} with NO name, NO NID, NO NID hash.
Present this to me as a decision with the alternative (soft delete + permanent exclusion
from all read paths) and your recommendation, and say plainly which one you built. Do not
weaken the audit trail without my explicit instruction.

DEFINITION OF DONE
[ ] Full lifecycle live with permission gating (convocation:write = RIB roles only)
[ ] Overdue derivation correct across timezones (store UTC, derive at query time)
[ ] Clearing an innocent person removes them from every read path INCLUDING global search,
    the checkpoint check, and the intel graph — verified, not assumed
[ ] Escalation produces a real case linked to the person
[ ] The erasure decision is written up and surfaced to me

VERIFICATION
web/scripts/verify-convocations.js — issue, let it go overdue (backdated report_by), assert
the person shows as adverse at the checkpoint check, clear them as innocent, then assert
ZERO hits across search, checkpoint check, intel search, graph expansion and suspect detail;
then escalate a different person and assert the case exists and the link holds.
```

---

### P06 — NISS national-security case channel

```
TASK P06 — Top-secret national-level cases (NISS).

MISSION LINK: mandate clause 2e. NISS records cases that must exist in the central register
— so they inform prevention and checkpoint checks — while their content stays invisible to
everyone without the clearance.

CURRENT STATE
- clearance_level enum and CLEARANCE_RANK exist and ARE enforced on GET /suspects/:id
  (denials audited as SUSPECT_READ_DENIED; the modal has a clearance-denied state distinct
  from the TOP_SECRET justification gate, which requires a >=10-char audited justification).
- GET /cases already grants cross-institution visibility to NISS and RNP.
- NISS dashboard: ai, alerts, audit, cameras, cases, incidents, intelligence, location,
  lockdown, partners, suspects.
- KNOWN GAP: warrants carry NO clearance or institution filtering in either stack, even
  when the subject is a TOP_SECRET registry record.

OBJECTIVE
Give NISS a dedicated national-security case channel at TOP_SECRET, and close the clearance
leaks that would otherwise make it pointless.

SCOPE — IN
1. A NISS-only case creation path that defaults classification to TOP_SECRET and records a
   national-security category, at (dashboard)/niss/cases with a distinct "National Security"
   filter and creation entry point.
2. Compartment enforcement on every read surface: cases list/detail, investigation reports,
   search, intel graph nodes/edges, alerts, dashboard counts. A user below the clearance
   must not learn the case EXISTS, except through the deliberate checkpoint channel in P10
   which returns status only.
3. Close the warrants clearance leak — filter warrants by the subject's clearance_level,
   preserving the existing behaviour for unclassified subjects.
4. Justification gate reuse: TOP_SECRET reads by cleared-but-not-owning users require the
   existing audited justification flow. Do not build a second one.
5. Aggregate-count leakage review: a dashboard tile that counts rows the caller cannot read
   discloses their existence. Either scope the count or state clearly why it is safe.

SCOPE — OUT
No new clearance levels, no compartment/caveat system beyond the existing enum, no
key-based encryption at rest (flag it as a recommendation if you judge it necessary).

CONSTRAINTS
- Denial must be indistinguishable from absence in every list endpoint.
- Every denied read is audited with actor, target type, and reason — never the target's
  identifying content.
- Do not regress the 41-check verify-intel.js or 53-check verify-graph-view.js suites.

DEFINITION OF DONE
[ ] TOP_SECRET NISS cases creatable and fully functional for cleared users
[ ] Existence-hiding verified for every role x every read surface
[ ] Warrants clearance filtering added, with a note on the behaviour change
[ ] All existing intel/graph suites still green

VERIFICATION
web/scripts/verify-clearance-compartment.js — a matrix test: for each of the 13 roles x each
read surface (list, detail, search, graph, alerts, counts, PDF export), assert the expected
visible/invisible outcome for one UNCLASSIFIED, one SECRET and one TOP_SECRET record.
```

---

### P07 — Village leader parity and community threat register

```
TASK P07 — Village leaders: keep the form, fix the reach.

MISSION LINK: mandate clause 2f. Village leaders are the earliest prevention sensor in the
country — they see the threat before it is a case. Their reports must carry the same weight
in the register as an institutional record.

CURRENT STATE (this one is largely built — audit it before changing it)
- (dashboard)/patrol/report captures the 20-field civil profile + suspected activity.
- POST /api/v1/patrol/report resolves against the registry (NID hash, then exact name),
  creates the suspect if unknown (owning_institution RNP, UNCLASSIFIED, threat 1), fills
  missing identity fields on matched records, sets suspect_id on event + alert, and flags
  "KNOWN IMS Subject" when matched.
- The full profile lives in intelligence_events.notes JSON as person_profile.
- GET /suspects/:id returns community_reports[]; SuspectDetailModal renders them.
- POST /api/v1/patrol/screen (perm nid:scan:result_only) returns ONLY
  {found, matches:[{status, threat_level, owning_institution}]} — never identity.
- VILLAGE_LEADER deliberately lacks source_attribution:read; GET /patrol/report serves their
  own events only. Do not "fix" that by granting the permission.

OBJECTIVE
Bring the village-leader channel to full parity with the other five institutions under the
P01/P02 foundation, and make community reports first-class inputs to prediction.

SCOPE — IN
1. Migrate the report payload from intelligence_events.notes JSON to the structured
   COMMUNITY_THREAT record type from P01, WITHOUT losing the ~40 existing reports —
   write a backfill script and keep the JSON read path working during transition.
2. Add the standard filter/report surface (P09/P12 contract) to the village dashboard.
3. Threat escalation: a community report about a person who already carries a warrant,
   desertion, convocation non-compliance or transit flag raises an alert to RNP and RIB.
4. Give village leaders a read-only "my village" register view — who in their area is
   recorded, at status level only, never institutional detail.
5. Feed community reports into the P13 feature set as a labelled signal source.

SCOPE — OUT
Do not expand village-leader permissions beyond nid:scan:result_only, intel:report,
watchlist:read and the new own-area read. No cross-village visibility.

CONSTRAINTS
- The screening endpoint must stay non-enumerable: exact name or NID only, no partial match.
- Existing verify-village-reports.js must stay green throughout, including mid-migration.
- Masked NID (••••1234) convention preserved in the structured record.

DEFINITION OF DONE
[ ] All existing community reports migrated with zero data loss, verified by count and spot-check
[ ] Village dashboard has filters + reports like every other institution
[ ] Escalation alerts fire correctly
[ ] No permission expansion beyond the four listed

VERIFICATION
Extend web/scripts/verify-village-reports.js and add verify-community-register.js: assert
pre/post migration record counts and field equality, assert screening still returns
status-only, assert a village leader cannot read another village's records.
```

---

### P08 — Remove the officer-rescue subsystem

> **Superseded (2026-12-08).** The December 2026 proposal (Group 4) makes live tracking of officers and patrol vehicles, with an SOS button, a core objective. It is rebuilt on dedicated GPS trackers rather than the phone-based sessions P08 removed: see `firmware/README.md` and `database/migrations/20261208_gps_trackers.sql`. Do not re-run P08.


```
TASK P08 — Remove the officer rescue / SOS feature completely.

MISSION LINK: mandate clause 3. This subsystem protects officers, not the public, and it is
not part of the prevention-and-tracking mission. Removing it shrinks the surface every other
task must keep working.

CURRENT STATE — map it precisely before deleting anything:
- UI: components/shared/SOSButton.tsx (3s hold, 12s GPS ping loop),
  components/shared/SOSAlertBanner.tsx, components/shared/OfflineAgentBanner.tsx, and their
  mount points in components/shared/DashboardShell.tsx.
- Client API: sosApi and the agent-tracking helpers in web/src/lib/api.ts (~L768-L870):
  /alerts/sos, /alerts/sos/acknowledge, /agent-tracking/ping, /agent-tracking/sessions/:id,
  /agent-tracking/agents, /agent-tracking/sessions/:id/directive, /agent-tracking/heartbeat,
  /agent-tracking/offline.
- Routes: web/src/app/api/v1/alerts/sos/**, web/src/app/api/v1/agent-tracking/** (agents,
  heartbeat, offline, ping, sessions/[id], sessions/[id]/directive, sessions/my).
- Java: AgentOperationsController and its service/repository chain.
- Pages consuming it: (dashboard)/{niss,rnp,rdf}/incidents, (dashboard)/niss/location.
- DB: agent_tracking_sessions (+ closed_at/closed_by), agent_availability
  (database/agent_availability_migration.sql, field_agent_migration.sql) and SOS-typed alerts.
- Mobile: mobile/lib/tracking.ts, mobile/lib/location.ts and any SOS widget.
- Permissions: agent_tracking:read, agent_tracking:manage across 8 roles in rbac.ts.

OBJECTIVE
Remove the feature from UI, API, both stacks, mobile and the permission matrix, leaving no
dead imports, no orphan nav entries, no 404-generating client calls — and decide the data
question deliberately rather than by accident.

SCOPE — IN
1. Delete UI components and their mounts; remove nav entries; remove the incidents pages'
   live-agent panels while KEEPING the incident map itself, which serves the mission.
2. Delete client helpers, TS routes, Java controller/service/repository.
3. Remove the permissions from both RBAC sources and from every role that holds them.
4. Data: do NOT drop agent_tracking_sessions / agent_availability in this task. Write
   database/deprecate_agent_tracking.sql that revokes access and marks the tables deprecated,
   and tell me what dropping them would cost. Historical location data may have evidential
   value; that is my call, not yours.
5. Purge references from PROJECT_GUIDE.md, docs/BACKEND.md and docs/openapi.yaml; regenerate
   the OpenAPI spec (web/scripts/generate-openapi.js) and re-validate.

SCOPE — OUT
Do not remove: alerts generally, the alert banner infrastructure used by other alert types,
location_records, camera nodes, or the incident maps.

CONSTRAINTS
- The alerts table is shared. Remove only SOS-typed handling, not the alert pipeline.
- After removal, `npm run build` must exit 0 and no page may throw on mount.
- verify-openapi.js and verify-openapi-contract.js must pass after regeneration.

DEFINITION OF DONE
[ ] Zero references to sos/rescue/agent-tracking in web/src, backend/src, mobile and docs
    (case-insensitive grep, shown in your report)
[ ] Every dashboard loads clean for all 13 roles
[ ] OpenAPI regenerated and valid
[ ] Deprecation SQL written, tables NOT dropped, cost of dropping documented

VERIFICATION
web/scripts/verify-rescue-removal.js — greps the tree for the forbidden identifiers, hits
every removed endpoint expecting 404, loads each dashboard route for each role expecting no
client error, and asserts no role holds agent_tracking:*.
```

---

### P09 — Universal filter framework

```
TASK P09 — Filters on every dashboard, one implementation.

MISSION LINK: mandate clause 4 — "use filters on each user's dashboard so that the search
field will help the system user to get full information in all details." An officer who
cannot narrow 99 subjects and 46 cases to the 3 that matter cannot prevent anything.

CURRENT STATE
- Global search exists: GET /api/v1/search?q= (suspects by full_name/ims_reference, cases by
  title/case_reference, NID by SHA-256 hash for numeric queries >=8 digits), surfaced by
  components/shared/GlobalSearch.tsx in the DashboardShell topbar for every institution
  except VILLAGE_LEADER. Results open SuspectDetailModal / CaseDetailModal.
- The intel workspace has its own rich filter layer (lib/intel/filters.ts,
  lib/intel-graph-view.ts time presets).
- Everywhere else, list pages have ad-hoc local filtering or none, and it is client-side —
  so it filters the current page, not the dataset.

OBJECTIVE
Build ONE server-side filter contract and ONE filter UI, applied to every list surface in
every dashboard, so that filtering means the same thing everywhere and returns the full
detail the mandate asks for.

SCOPE — IN
1. lib/filters/contract.ts — a shared query-parameter grammar covering: free text, date
   range (with the P12 presets), institution, status, classification, threat level,
   district/sector/cell, record type, officer/recorder, and "has X" booleans (has warrant,
   has custody record, has desertion, outstanding convocation). Typed, serialised to the URL
   so a filtered view is shareable and bookmarkable.
2. Server side: a reusable filter applier for both stacks. In Java, every optional predicate
   MUST use cast(:x as text)/cast(:x as boolean) — an untyped null is 42P18, and in JPQL an
   untyped null makes lower('%'||?||'%') resolve to lower(bytea) and fail.
3. components/shared/FilterBar.tsx — chips + drawer, keyboard reachable, saved filter sets
   in localStorage per user id (follow the lib/theme.ts per-user key convention so one user
   never inherits another's), result count, clear-all, and a visible active-filter summary.
4. Apply to every list surface: suspects, cases, warrants, corrections/inmates, alerts,
   audit, intelligence events, field reports, cameras, desertions, transits, convocations,
   community reports, admin users.
5. Extend global search to the new record types from P01-P07, keeping the existing
   permission and clearance gating exactly as-is.
6. Server-side pagination on every filtered list (page/page_size, snake_case JSON).

SCOPE — OUT
No new search engine, no Elasticsearch, no saved server-side "views" table. pg_trgm indexes
already exist from intelligence_layer_migration.sql — use them.

CONSTRAINTS
- Filtering must never widen access. Every filtered query runs inside the same clearance and
  institution scoping as the unfiltered one. A filter that returns a row the user could not
  otherwise see is a security bug, and the count is part of the row.
- Empty filter = current behaviour. No regressions to existing pages.
- Index every new filter dimension or the register will crawl as it grows.

DEFINITION OF DONE
[ ] One contract, one FilterBar, applied to all listed surfaces
[ ] All filtering server-side and paginated
[ ] Filter state in the URL and restorable
[ ] Zero access widening, proven per role
[ ] theme:verify green, next build 0

VERIFICATION
web/scripts/verify-filters.js — for each surface: assert filter params reach SQL (not
client-side), assert result counts match a direct DB count under the caller's scope, assert
an under-cleared role gets the same restricted set filtered as unfiltered, assert pagination
totals are consistent, and assert a 42P18/bytea regression cannot pass silently by exercising
EVERY optional parameter individually omitted.
```

---

### P10 — Checkpoint clearance check ("is this person clear?")

```
TASK P10 — Universal clearance check for checkpoints and every system user.

MISSION LINK: mandate clause 7 — "add an option that will help officers at checkpoints to
see if people are clear or have recorded criminal cases. All users of the system are able to
check if someone is guilty or not." This is the single highest-frequency operation in the
whole system and the one that most directly prevents movement of wanted persons.

CURRENT STATE — two partial versions exist; unify, do not add a third:
- POST /api/v1/patrol/screen — village-leader screening, perm nid:scan:result_only, returns
  ONLY {found, matches:[{status, threat_level, owning_institution}]}. Exact name or NID hash.
  Logs NID_MANUAL with GPS; WANTED/INTERPOL_FLAGGED raises a CRITICAL alert.
- /api/v1/patrol/check and /api/v1/border/verify — richer checks for RNP patrol and RDF
  border, including warrants, watchlist_entries (composite PK — never select .id) and
  Interpol notices.
- .maybeSingle() without .limit(1) THROWS on >1 row and callers read that as "no match".
  national_id_hash has a NON-unique index, so duplicates are possible. This has already been
  a live bug in both patrol lookups.

OBJECTIVE
One clearance-check service, one endpoint, one UI component, available to every authenticated
role, returning a detail level determined by the caller's permissions and clearance — from
status-only for a village leader up to a full dossier for an investigator.

SCOPE — IN
1. POST /api/v1/clearance-check — accepts national_id | passport | phone | exact full name |
   subject_id. Aggregates, in one response: suspect status, threat level, active warrants,
   custody status, desertion records, outstanding convocations, transit flags, watchlist and
   Interpol hits, and community threat reports.
2. A three-tier response shape, chosen server-side by permission, never by a client flag:
   - RESULT_ONLY (nid:scan:result_only): CLEAR | NOT_CLEAR + threat level + which institution
     holds the record. No identity, no reasons.
   - STANDARD (nid:scan): the above plus record types and dates, no case content.
   - FULL (suspects:read + sufficient clearance): the 360° profile.
   A record above the caller's clearance contributes NOT_CLEAR without disclosing itself —
   this is the one deliberate existence-disclosure channel, and it must be documented as
   such and audited.
3. UI: components/shared/ClearanceCheck.tsx — prominent on EVERY institution dashboard, with
   a large unambiguous verdict (green CLEAR / red NOT CLEAR / amber PARTIAL) readable at a
   glance in daylight on a phone. Wire the P11 verification methods into its input.
4. Every check is logged with actor, method, GPS (useGeoAudit headers + extractAuditContext),
   and result; a hit on WANTED/INTERPOL raises a CRITICAL targeted alert.
5. Offline-tolerant on mobile: queue checks and reconcile (mobile/lib/offlineStore.ts).

SCOPE — OUT
No face recognition here (P11). No new watchlist management UI.

CONSTRAINTS
- ANTI-ENUMERATION IS A HARD REQUIREMENT. Exact match only; no partial name, no wildcard, no
  "did you mean". Rate-limit per user, and alert SIEM on abnormal check volume — a
  RESULT_ONLY endpoint is a registry oracle if it can be brute-forced.
- Always .limit(1) with .maybeSingle(), or handle multi-row explicitly. Duplicates exist.
- watchlist_entries has a composite PK and no id column.
- Never return plaintext NID in any tier.
- A person cleared under P05 must return CLEAR. Verify this explicitly.

DEFINITION OF DONE
[ ] One endpoint replaces/backs patrol/screen, patrol/check and border/verify with no
    behavioural regression for their current callers
[ ] Three tiers correct for all 13 roles
[ ] Every check audited with GPS; hits alert
[ ] Available on every dashboard and in the mobile app
[ ] Rate limiting live and tested

VERIFICATION
web/scripts/verify-clearance-check.js — role x tier matrix; a clean person returns CLEAR; a
person with each adverse record type returns NOT_CLEAR with the right tier of detail; an
over-clearance record yields NOT_CLEAR without disclosure; a P05-cleared person returns
CLEAR; duplicate national_id_hash rows do not throw; partial names return nothing; rate limit
trips and is logged.
```

---

### P11 — Multi-modal identity verification

```
TASK P11 — How the system establishes who a person is.

MISSION LINK: the mandate's verification clause — "scan his ID or passport, or verify his ID
manually, scan face, or search by name or telephone; whoever is recorded in the system should
have their images stored. Scanning face and ID/passport is only applicable on the mobile app;
the desktop app requires peripherals."

CURRENT STATE
- components/border/DocumentScanner.tsx + VerificationResult.tsx, and
  database/identity_verification_migration.sql (APPLIED). lib/documentOcr.ts exists.
- (dashboard)/rdf/verify uses them.
- mobile/lib/features/face_scan and div_app exist as scaffolding.
- person_media (P01) is the image store; database/field_media_storage.sql shows the bucket
  pattern.
- nid_verifications table records NID checks; nid_method enum is NID_SCAN | NID_MANUAL.

OBJECTIVE
Deliver five verification methods behind ONE interface, with correct platform gating, and
make stored photographs a standard part of every person record.

SCOPE — IN
1. lib/identity/verify.ts — one entry point, five methods:
   a) ID card scan (mobile camera + OCR → NID digits → hash → match)
   b) Passport scan (MRZ parse)
   c) Manual ID entry (all platforms — the universal fallback)
   d) Face scan (mobile camera → match against person_media FACE images)
   e) Name / telephone search (all platforms; exact match, anti-enumeration rules from P10)
2. Platform capability gating: a single capability detector. Camera methods render on mobile
   and on desktop ONLY when a real capture device is present (feature detection, not user
   agent). On desktop without one, show the manual path with a clear explanation — never a
   dead button.
3. Image storage: every person record can hold a face photograph and document images in
   person_media, with capture source, hash, and captured_by. Wire the capture into the P02
   form and the P10 check UI.
4. Face matching: define the pipeline and its confidence threshold explicitly. A face match
   is ALWAYS advisory — it proposes candidates for a human to confirm, and the confirmation
   is the record. Never auto-identify, never auto-alert on a face match alone.
5. Every verification attempt writes to nid_verifications (or its generalisation) with
   method, result, confidence, actor and GPS.
6. Mobile: complete the div_app and face_scan features against the real endpoints.

SCOPE — OUT
Do not integrate a live NIDA API in this task (backend-legacy-python/app/services/nida.py is
the prior stub); keep the adapter boundary and mock behind it. No gait/voice biometrics.

CONSTRAINTS
- Biometric data is the most sensitive category in the system. Images are private-bucket
  only, access-controlled, and every read is audited. No public URLs, ever.
- Store the NID hash, never the plaintext, from OCR output too — the OCR result must be
  hashed before it touches any log, cache or error message.
- Face matching runs server-side or on-device; do not ship embeddings to the client.
- State the false-match rate assumption you are designing to, and make the threshold
  configurable rather than magic.

DEFINITION OF DONE
[ ] Five methods behind one interface, correct on mobile and desktop
[ ] Capability detection real, with a graceful desktop path
[ ] Images stored in person_media, private, audited on read
[ ] Face match advisory-only with human confirmation, never auto-alerting
[ ] All attempts logged with method and GPS

VERIFICATION
web/scripts/verify-identity.js + a mobile test: each method resolves the same known person to
the same subject_id; OCR output is never logged in plaintext; an unauthenticated or
under-permissioned request cannot fetch a media object; a face match below threshold returns
candidates, not an identification.
```

---

### P12 — Reporting engine

```
TASK P12 — Reports on everything, on every dashboard.

MISSION LINK: mandate clause 5 — "on each dashboard and service there should be a report
option on a daily, weekly, monthly or annual basis, and a custom option where the user can
generate a report based on their own time range."

CURRENT STATE
- PDF generation works and is standardised: lib/report-pdf.ts (investigation reports),
  lib/custody-pdf.ts, lib/intel-report-pdf.ts, fonts via lib/pdf-fonts.ts (pdfmake 0.3,
  Tahoma, addVirtualFileSystem + addFonts; the 0.2 `pdfMake.vfs =` pattern is INERT).
  Tahoma has no italic face — italics render upright.
- CSV export exists in exactly ONE place: the audit log (admin/audit + /api/v1/audit).
- Charts: Recharts through components/charts/ChartPrimitives.tsx with useChartTheme().
- There is no period-based reporting anywhere.

OBJECTIVE
One reporting engine, exposed identically on every dashboard and every service, producing
period-scoped reports in PDF and CSV, honouring the caller's permissions and clearance.

SCOPE — IN
1. lib/reporting/ — a report definition registry. Each report declares: id, title,
   institutions, required permission, data source, period column, columns/aggregations,
   chart specs, and a redaction policy. Adding a report = adding a definition, not a page.
2. Period selector shared with P09's date-range filter: TODAY, YESTERDAY, THIS_WEEK,
   LAST_WEEK, THIS_MONTH, LAST_MONTH, THIS_QUARTER, THIS_YEAR, LAST_YEAR, CUSTOM(from,to).
   Store and compare in UTC; render in Africa/Kigali. Off-by-one at period boundaries is the
   classic failure here — test the boundaries explicitly.
3. POST /api/v1/reports/generate + GET /api/v1/reports/definitions, both stacks, scoped.
4. components/shared/ReportPanel.tsx on every dashboard: pick report, pick period, apply the
   current P09 filters, preview, export PDF or CSV.
5. Report coverage — at minimum, per institution: caseload and outcomes, suspects added and
   status changes, warrants issued/executed/expired, custody population and movements,
   desertions, transits, convocations and compliance rate, community reports, clearance
   checks performed and hit rate, alerts raised and response times, and (admin) user
   activity and system health.
6. PDF layout: institution header, period, generation timestamp, generating officer badge,
   classification banner matching the highest-classified row included, page numbers,
   charts rendered from the same data as the tables.
7. CSV: the same data, same scoping, streamed for large ranges.

SCOPE — OUT
No scheduled/emailed reports in this task (design the definition registry so a scheduler
could be added later). No BI tool integration.

CONSTRAINTS
- A report is a read path. It obeys clearance and institution scoping exactly like a list —
  aggregates included. A count of rows the caller cannot read is a disclosure.
- Every generated report is audited: who, which definition, which period, which filters, how
  many rows, highest classification included.
- Charts in PDFs cannot read CSS variables — go through lib/chart-theme.ts.
- Large custom ranges must not OOM the server; paginate/stream and cap with a clear message.

DEFINITION OF DONE
[ ] Every dashboard and service has period-based reporting with the custom range
[ ] PDF and CSV both correct, classification-banded, and audited
[ ] Period boundary maths correct across month/year ends and DST-free Kigali time
[ ] Scoping proven identical to the equivalent list endpoint

VERIFICATION
web/scripts/verify-reports-engine.js — for each definition x each period x each role: assert
row counts equal the equivalent scoped list query, assert boundary dates are inclusive
exactly once, assert the classification banner matches the highest row, assert the audit row
exists, and assert a PDF is produced with non-zero pages and the Tahoma font actually loaded.
```

---

### P13 — Machine learning: dataset, training, serving

```
TASK P13 — The prediction layer that makes the system preventive.

MISSION LINK: mandate clause 6 and the system's primary purpose. Everything up to here
records and finds. This is the part that anticipates.

CURRENT STATE — be precise about what is and is not ML today:
- ai_intelligence_migration.sql is APPLIED. Tables include ai_prediction_runs (status,
  completed_at, total_incidents_analyzed, error_message) and ai_insight_cache (priority
  LOW/MEDIUM/HIGH/CRITICAL).
- Routes: /api/v1/ai-intelligence/{analyze,predictions,feedback}. UI:
  components/ai/AIIntelligencePanel.tsx, components/ai/PredictionZoneMap.tsx, and per-
  institution /ai pages.
- The current "prediction" is heuristic spatial clustering (lib/crimeAnalysis.ts) — a real
  run has failed with "No spatial clusters found". There is no model, no training, no
  evaluation, no dataset.
- PROJECT_GUIDE.md §12.3 describes the intended predictive engine; edge/models/ exists.
- Real data available: ~99 registry persons, ~46 RIB cases with structured investigation
  reports, ~36 custody records, ~40 community reports, alerts, location_records — plus
  whatever P03-P07 accumulate. This is SMALL. Design accordingly.

OBJECTIVE
Stand up an honest, evaluated ML pipeline: a documented dataset, reproducible training
scripts, measured baselines, and a serving path that replaces the heuristic where — and
only where — it beats it.

SCOPE — IN
1. ml/ at the repo root: data/ (extraction + versioned snapshots), features/, models/,
   training/, evaluation/, serving/, notebooks/, README.md.
2. Dataset acquisition — this is the deliverable the mandate names, so treat it seriously:
   - Internal: an extraction script producing a de-identified, versioned training snapshot
     from the register (hashed identifiers only, no names, no plaintext NID, no images).
   - External: identify and document genuinely usable public sources (Rwanda NISR crime and
     demographic statistics, administrative boundary data already in
     data/Rwanda_Administrative_Divisions.csv, weather/calendar/event covariates, and
     established public crime datasets for architecture validation only). For each: licence,
     coverage, granularity, and honest applicability to Rwanda. Do NOT train a deployed model
     on foreign crime data — document why (distributional and legal mismatch) rather than
     quietly doing it.
3. Three concrete tasks, in order of tractability with the data actually available:
   a) Spatio-temporal incident risk by district/sector and time bucket (the honest primary).
   b) Case-linkage / repeat-offender likelihood from co-occurrence in the register.
   c) Escalation risk for a community-reported subject.
   For each: baseline (current heuristic + naive seasonal), model, metrics, and the decision
   rule for whether it ships.
4. Training scripts: reproducible, seeded, config-driven, CPU-runnable, logging metrics to
   a file. Python under ml/ with a pinned requirements.txt. Do NOT add Python to the request
   path — serve via a batch job writing into ai_prediction_runs / ai_insight_cache, which the
   existing endpoints already read.
5. Evaluation with temporal splits — train on the past, test on the future. Random splits
   leak and will produce a meaningless number. Report calibration, not just accuracy, and
   report per-district performance, not only the aggregate.
6. Fairness and legality section, written not boilerplate: which features risk proxying for
   ethnicity, region, or poverty; what you excluded and why; what a false positive costs a
   real person. The system's outputs can put someone at a checkpoint under suspicion —
   predictions must be presented as advisory, with confidence and contributing factors
   visible, never as a verdict.
7. Wire the feedback loop: /api/v1/ai-intelligence/feedback becomes real labelled data.

SCOPE — OUT
No LLM integration in this task. No facial-recognition model training (P11's matching is a
separate, advisory-only concern). No real-time inference in the API request path.

CONSTRAINTS
- Small-data honesty: with ~46 cases you cannot train a deep model. If the evidence says the
  heuristic baseline wins, SAY SO and ship the baseline with proper evaluation — a documented
  negative result is a valid completion of this task and far more valuable than an
  unvalidated model in a national security system.
- Training data leaves the DB de-identified. Never write names, plaintext NIDs or images into
  ml/data. Hashed subject keys only.
- Every prediction surfaced in the UI must carry: model version, confidence, top contributing
  factors, and the data window it was computed from.
- The existing AI panels must keep working throughout.

DEFINITION OF DONE
[ ] ml/ tree with README explaining how to reproduce every result from scratch
[ ] Dataset extraction script producing a versioned, de-identified snapshot
[ ] External data sources documented with licence and honest applicability assessment
[ ] Three tasks with baselines, models, temporal-split evaluation and calibration
[ ] A ship/no-ship decision per task, with the numbers behind it
[ ] Serving path writing into the existing tables; UI shows version, confidence and factors
[ ] Fairness/legality assessment written

VERIFICATION
ml/tests/ + web/scripts/verify-ml-pipeline.js — assert the extraction snapshot contains no
identifying field (scan every column against a denylist), assert training is reproducible
from a fixed seed, assert the temporal split has no leakage, assert the served predictions
carry version + confidence + factors, assert the AI panels render a run end to end.

REPORT BACK
The numbers. What beat what, by how much, on which metric, with which split — and your
recommendation on what should actually be deployed to officers.
```

---

## 6. Cross-cutting acceptance gate

No task is complete until all of these pass. Ask for them explicitly if they are not offered.

```
[ ] node web/scripts/audit-schema.js            → 0 findings
[ ] cd web && npm run build                     → exit 0
[ ] npm run theme:verify                        → 103/103
[ ] node web/scripts/verify-auth.js             → 28/28 (dev server + :8080 up)
[ ] node web/scripts/verify-intel.js            → 41/41
[ ] node web/scripts/verify-graph-view.js       → 53/53
[ ] node web/scripts/verify-openapi.js          → valid
[ ] the task's own verify-*.js                  → all green, non-vacuously
[ ] every new endpoint appears in the OpenAPI spec
[ ] every new read path is clearance- and institution-scoped, and denials are audited
[ ] every new record type is searchable, filterable and reportable
[ ] one file per commit, each pushed, stop on first failure
```

**On vacuous greens:** a check that lands on an empty collection passes without testing
anything. A 38/38 green run in this repo once hid a bug that broke every case with a
populated roster. Assert across the whole corpus, not one sampled row.

---

## 7. Progress tracker

| # | Package | Status | Verify script | Migration to apply by hand |
|---|---|---|---|---|
| P01 | Record-type foundation | ☐ | verify-register-schema.js | national_register_migration.sql |
| P02 | Universal intake form | ☐ | verify-person-intake.js | — |
| P03 | Desertion register | ☐ | verify-desertions.js | — |
| P04 | Transit register | ☐ | verify-transit.js | — |
| P05 | Convocation register | ☐ | verify-convocations.js | — |
| P06 | NISS top-secret channel | ☐ | verify-clearance-compartment.js | — |
| P07 | Village leader parity | ☐ | verify-community-register.js | — |
| P08 | Remove officer rescue | ☐ | verify-rescue-removal.js | deprecate_agent_tracking.sql |
| P09 | Filter framework | ☐ | verify-filters.js | filter index migration |
| P10 | Clearance check | ☐ | verify-clearance-check.js | — |
| P11 | Identity verification | ☐ | verify-identity.js | person_media bucket policy |
| P12 | Reporting engine | ☐ | verify-reports-engine.js | — |
| P13 | ML pipeline | ☐ | verify-ml-pipeline.js | — |

**Still unapplied from earlier work — apply before P01:**
`corrections_personal_info_migration.sql`, `person_profile_migration.sql`,
`user_preferences_migration.sql`.

---

## 8. Open decisions requiring your ruling

Hand these down before, or at, the task that needs them.

1. **P05 — convocation erasure.** True deletion of a cleared innocent person versus soft
   delete with permanent exclusion. Recommended: hard delete of the operational record plus a
   non-identifying audit stub. *Needed before P05 step 4.*
2. **P08 — agent tracking data.** Drop `agent_tracking_sessions` and `agent_availability`, or
   retain them as deprecated historical location evidence. Recommended: retain, revoke access.
   *Needed at P08 step 4.*
3. **P06 — warrants clearance.** Warrants currently carry no clearance or institution
   filtering in either stack, even for TOP_SECRET subjects. Tightening this is a deliberate
   behaviour change. Recommended: tighten. *Needed at P06 step 3.*
4. **Legacy Python backend.** `backend-legacy-python/` is superseded by the Java service.
   Delete once parity is confirmed, or keep as reference. *Any time.*
5. **`DELETE /cases/:id`.** The old handler wrote `status='ARCHIVED'`, which is not in the
   `case_status` enum, so it always 500'd and no case was ever archived; the Java port writes
   `CLOSED`. If archival must be distinct from closure, the enum needs a migration.
6. **Production routing/geocoding.** OSRM demo and Nominatim are dev-grade. Decide on
   self-hosted OSRM versus a keyed provider before P04 ships to real users.
7. **P13 — deployment bar.** What performance must a model beat before it is shown to an
   officer at a checkpoint? Set this number before training, not after.
