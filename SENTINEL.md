# Sentinel — National Intelligence Platform

**Rwanda's unified, multi-institutional criminal intelligence and identity verification system**

---

## 1. Background

Rwanda's security and justice sector is carried by six distinct institutions: the Rwanda National Police (RNP), the Rwanda Investigation Bureau (RIB), the Rwanda Defence Force (RDF), the National Intelligence and Security Service (NISS), the Rwanda Correctional Service (RCS), and community-level security forces (Irondo, Dasso, and Village Leaders at cell and village level). Historically, each of these institutions kept its own isolated records — filing cabinets, spreadsheets, and databases that did not talk to one another. An arrest recorded by RNP was invisible to an RIB investigator, a suspect flagged by NISS was unknown to the border officer checking IDs at Gatuna, and a warrant sitting in one institution's inbox could not stop a release being processed by another.

The national mandate behind Sentinel is twofold:

1. **Prevent criminal cases before they happen**, and
2. **Track subjects of interest anywhere in the country — including where they are going.**

To serve that mandate, all six institutions record into **one centralised database**. No institution keeps a private store. A record created by one institution becomes instantly visible to the others — strictly within the boundary of what each institution is legally authorised to see.

**Sentinel (IMS v3.0)** is the current generation of this platform. Its defining capabilities are:

- **Digital Identity Verification (DIV)** — field officers verify a person on the spot by scanning a National ID (OCR), entering an NID manually, or scanning a face, and instantly learn whether that person appears in the criminal intelligence database.
- **GPS location capture on criminal-record finds** — whenever a verification reveals a criminal record, the officer's coordinates are captured and tied to the intelligence event, building a structured movement picture for wanted and active suspects.
- **Intelligence source attribution** — every intelligence event is permanently tagged with its exact origin (GPS tracker, face scan, NID check, Interpol feed, officer report, system alert, …) so commanders and auditors can always trace where information came from.
- **Cross-institutional intelligence sharing with row-level enforcement** — access control is enforced independently at three layers (Next.js routing, Spring Boot RBAC, PostgreSQL Row Level Security), each within the limits of the user's institution and clearance level (UNCLASSIFIED < CONFIDENTIAL < SECRET < TOP_SECRET).
- **An immutable audit trail** — every data access, authentication event, and modification is written to a tamper-proof log that no user, including a system administrator, can alter or delete.
- **IoT field trackers (GPS)** — purpose-built trackers (ESP32, NEO-6M GPS, 4G LTE module, Li-Po battery with TP4056 USB-C charger, power button, SOS button, red/yellow/green LEDs) carried by officers and mounted in patrol vehicles report their position over MQTT/TLS every 30 s during operations. Commanders see every unit live; an SOS press alerts the commander and the nearest units with the position; leaving an operation's area raises a geofence alert; a tracker going silent is a SIEM event. GPS tracking is the only IoT function: camera nodes and other sensors are out of scope (proposal §1.3).
- **Machine-learning crime analytics** — an ML-ready dataset built directly from the suspect/case intake forms (crime category, district, period, status, threat level, source tag) powers hotspot analysis — *where crime is excessive in the country* — and reporting over any given period.
- **An in-app help assistant** — an offline-capable chart-and-answer bot (local LLM + Apache ECharts) that explains how to use the system and draws charts from live dashboard data, in English, Kinyarwanda, and French.

Sentinel is designed for compliance with **Rwanda Law No. 058/2021 on Personal Data Protection**, the **Interpol Rules on the Processing of Data**, and bilateral MOUs with neighbouring countries (Uganda, Kenya, DR Congo): national ID numbers are stored only as SHA-256 hashes, only 512-dimensional face embeddings are kept (never raw photos), a citizen's location is captured only on a criminal record find, officer tracker positions are visible only to their own institution's commanders (NISS sees all) and to the operations they are committed to, are deleted after a retention period (default 365 days), and never leave the country, and citizen data from a clean check is discarded immediately.

### Technology at a glance

| Layer | Technology |
|---|---|
| Web application | Next.js 16 (App Router), TypeScript, Tailwind — `web/` on port 3000 |
| Backend API | Java Spring Boot (`rw.gov.ims`), port 8080 — proxied by Next.js at `/api/v1/*` |
| Database | PostgreSQL + PostGIS on a server in Rwanda (locally :5433/ims_db), Row Level Security; schema in `database/*.sql`. No cloud services: the backend refuses any database host outside the approved list, media files are stored on the server's own disk, and the help assistant uses only a model on the same machine |
| Mobile app | Flutter (Android/iOS) — talks directly to Spring Boot; camera/ID/face flows are mobile-only |
| Field trackers | ESP32 + GPS + 4G LTE firmware (`firmware/sentinel-tracker`), MQTT/TLS broker embedded in the backend (`rw.gov.ims.tracking`), simulator in `firmware/simulator` |
| ML / analytics | Python dataset builder (`ml/`), datasets in `data/datasets/` |
| Help assistant | Local-LLM tiered answers + Apache ECharts (`web/src/lib/help-*.ts`, `/api/help`) |

---

## 2. Problem Statement

Sentinel exists to solve six interconnected operational problems that reduce the collective effectiveness of Rwanda's security institutions:

**2.1 Siloed intelligence.** Each institution maintained its own records in separate, non-communicating systems. A suspect arrested by RDF at a border post might be unknown to RNP officers at an urban checkpoint, and intelligence gathered by RIB during an investigation was invisible to border officers encountering the same person crossing in from the DRC.

**2.2 No real-time identity verification in the field.** Field officers — patrol police, border soldiers, community patrol — had no digital tool to check whether a person was a wanted suspect, active convict, or flagged by Interpol. Verification meant radio calls back to headquarters, creating delays during which suspects could flee.

**2.3 No source attribution on intelligence events.** When an alert was raised it was often unclear whether it came from a field check, an officer's manual report, an Interpol feed, or a cross-institution query. Without source attribution, commanders could not properly assess the reliability of intelligence.

**2.4 Location data not tied to criminal encounters.** When a wanted suspect was found at a specific location, that location was rarely captured in a structured, searchable form. Movement patterns could not be reconstructed and responding institutions lacked a shared location picture.

**2.5 No central monitoring or threat detection.** There was no automated mechanism to detect anomalous activity — an officer querying hundreds of records in minutes, a GPS tracker going offline, repeated failed logins, bulk enumeration of sensitive data — that might indicate insider threats or system compromise.

**2.6 No live picture of officers in the field.** Commanders could not see where their officers and patrol vehicles were during an operation, an officer in danger had no one-press way to call for help with their position, and nobody knew when a unit left the area it was assigned to.

**2.7 Manual international notice handling.** Interpol Red Notices and alerts from partner countries were received manually and entered into separate logs, with no automated linkage between a notice and the national suspect database.

Additionally, records of persons in transit, service desertions, community threats, and non-compliant convocations had no home in the system at all, forcing institutions to keep those registers outside the platform; and reporting was slow and ad-hoc because record types and filter dimensions differed between dashboards.

---

## 3. Objectives

### 3.1 General Objective

To build a unified, secure, multi-institutional criminal intelligence management system that enables Rwanda's security forces to share intelligence in real time, verify identities in the field, track criminal movements, analyse where and when crime is concentrated, and detect internal threats — all within a framework that respects Rwanda's data protection law and each institution's legal authority.

### 3.2 Specific Objectives

| # | Objective |
|---|---|
| **SO1** | **Digital identity verification in the field** — enable any authorised field officer to verify a person against the criminal intelligence database within seconds, using an NID card scan, a manual NID entry, or a live face scan. |
| **SO2** | **Cross-institutional intelligence sharing** — make intelligence collected by any institution immediately visible to every other institution with the appropriate clearance, eliminating the delay of manual inter-agency communication. |
| **SO3** | **Source attribution on every intelligence event** — tag every event at creation with its origin method so commanders, investigators, and auditors can always trace where a piece of intelligence came from. |
| **SO4** | **Automatic GPS capture on criminal-record finds** — record the officer's coordinates whenever a field verification reveals a criminal record, building a structured location history for wanted and active suspects. |
| **SO5** | **Live tracking of officers and patrol vehicles (IoT)** — give every officer and patrol vehicle a GPS tracker (ESP32 + GPS + 4G LTE) whose position commanders see live during operations (< 30 s delay), with an SOS button that sends an emergency alert with the position to the commander and the nearest units, and a geofence alert when a unit leaves its operation's area. |
| **SO6** | **Corrections system integration** — give RCS a real-time interface to manage custody status, flag escapes with automatic cross-institution alerts, and record releases with threat-level notifications. |
| **SO7** | **Automated security and threat detection (SIEM)** — detect, log, and automatically respond to suspicious system behaviour: brute force, MFA bypass, bulk enumeration, off-hours access, location over-access, offline GPS trackers, revoked-account access, and unusual cross-institution access. |
| **SO8** | **Role-based access with zero privilege creep** — enforce access control at every layer (UI, API, database) so each user sees only the data their institution and role are legally authorised to access, with no escalation path through the API. |
| **SO9** | **International partner integration** — automate ingestion of Interpol I-24/7 notices and enable authorised officers to submit and receive bilateral queries with partner countries within treaty boundaries. |
| **SO10** | **Full immutable audit trail** — keep a permanent, tamper-proof log of every data access, authentication event, and modification, readable by NISS and SIEM analysts and unalterable by any user including administrators. |
| **SO11** | **Reporting over any period** — let users generate filtered reports (daily, weekly, monthly, annual, or custom date range) across suspects, cases, and intelligence events using one uniform filter framework on every dashboard. |
| **SO12** | **Crime hotspot prediction from ML-ready data** — maintain a dataset built from the actual intake forms (crime category, district/sector, period, status, threat level, source tag) that trains a model to show where crimes are excessive and how they trend over time. |
| **SO13** | **Always-available user assistance** — provide an in-app help assistant that answers questions about how to use the system and how to access services, and renders charts from live data, working offline via a local LLM. |

*SO1–SO10 follow `PROJECT_GUIDE.md` §4, with SO5 changed from camera nodes to GPS field trackers to match the December 2026 proposal (Group 4), which is the reference for the project's scope; SO11–SO13 extend them with the reporting, ML-analytics, and help-assistant objectives.*

---

## 4. Users of the System

The database defines **14 system roles** (`user_role` enum in `database/schema.sql`). They group into seven user populations; every user signs in with a **badge number + password + TOTP code**, and is routed to the dashboard of their institution.

### 4.1 Users at a Glance

| # | Role | Institution | Dashboard | Clearance |
|---|---|---|---|---|
| 1 | `NISS_DIRECTOR` | NISS | `/niss` | TOP_SECRET |
| 2 | `NISS_OFFICER` | NISS | `/niss` | TOP_SECRET |
| 3 | `SIEM_ANALYST` | NISS | `/niss` | SECRET |
| 4 | `RNP_COMMANDER` | RNP | `/rnp` | SECRET |
| 5 | `RNP_DETECTIVE` | RNP | `/rnp` | CONFIDENTIAL |
| 6 | `RNP_PATROL` | RNP | `/rnp` | CONFIDENTIAL |
| 7 | `RIB_INVESTIGATOR` | RIB | `/rib` | SECRET |
| 8 | `RIB_ANALYST` | RIB | `/rib` | CONFIDENTIAL |
| 9 | `RDF_COMMANDER` | RDF | `/rdf` | SECRET |
| 10 | `RDF_BORDER_OFFICER` | RDF | `/rdf` | CONFIDENTIAL |
| 11 | `RCS_SUPERINTENDENT` | RCS | `/rcs` | CONFIDENTIAL |
| 12 | `RCS_OFFICER` | RCS | `/rcs` | CONFIDENTIAL |
| 13 | `VILLAGE_LEADER` | Community patrol (Irondo/Dasso/village level) | `/patrol` | UNCLASSIFIED |
| 14 | `SYSTEM_ADMIN` | RNP (technical) | `/admin` | SECRET (infrastructure only — no intelligence data) |

Clearances above are the values seeded in `database/seeds/seed_users.sql`. The cross-institution intelligence workspace lives at `/intel`, and every institution except the village leader also has global search, alerts, and the detail modals of the records they are cleared to see.

### 4.2 NISS — National Intelligence and Security Service

**What NISS is:** Rwanda's apex intelligence authority — the institution that sees the full picture: who are the threats, where are they, and how do all the pieces connect across the country and across borders.

**`NISS_DIRECTOR` — NISS Director**
- Sees every suspect, every case, every alert, audit entry, and location record across **all** institutions simultaneously (TOP_SECRET clearance).
- Creates and maintains the national suspect database: builds profiles, assigns threat classification (scale 1–10), makes them visible to relevant institutions.
- Approves international partner access, tracks bilateral queries, and flags Interpol notices against suspects.
- Initiates **emergency lockdown** of the whole platform (suspending all non-NISS access) — requiring confirmation from a second NISS Director.
- Reviews the immutable audit log for compliance and investigation; revokes any user's access across all institutions.

**`NISS_OFFICER` — NISS Officer**
- Monitors the Command Center for cross-institutional alerts and security events.
- Reviews and actions SIEM events within 24 hours.
- Authorises international partner queries and receives partner responses.
- Accesses full GPS location history for suspects (the only role group with this reach) and builds intelligence assessments from the complete national picture.

**`SIEM_ANALYST` — SIEM Analyst**
- Monitors system-level security events: failed logins, abnormal API access patterns, privilege escalations, bulk queries, offline GPS trackers, failed tracker logins, off-hours access.
- Reviews, annotates, and escalates technical security incidents — **without** accessing criminal case files.
- Verifies that detected incidents trigger the correct automatic action (account lock, rate limit, session kill, alerts).

### 4.3 RNP — Rwanda National Police

**What RNP is:** the frontline law enforcement institution — officers on the streets every day responding to crime, investigating, issuing warrants, and catching wanted individuals. RNP uses the DIV verification app most frequently.

**`RNP_COMMANDER` — RNP Commander**
- Full operational visibility: searches suspects, manages active cases, issues and revokes arrest warrants, and sees every RNP officer and patrol vehicle on the live tracking map; registers trackers and issues them to officers; acknowledges and resolves SOS alerts.
- Reviews cases by status and issues operational orders through the system.
- Maintains the national wanted persons list — a warrant issued here appears instantly at every border post and village checkpoint.
- Responds to village-intel alerts: a village leader's NID match appears as a marker on the patrol map with the full suspect profile.

**`RNP_DETECTIVE` — RNP Detective**
- Opens and manages criminal cases: builds evidence files, links suspects to cases, coordinates overlapping investigations with RIB.
- Conducts NID and face verifications during investigations; files intelligence reports.
- Queries Interpol notices to check a suspect's international record.
- Updates suspect status after arrest; executes warrants tracked in the system.

**`RNP_PATROL` — RNP Patrol Officer**
- Uses the DIV app in the field: NID scan, manual NID entry, or face scan during patrols and checkpoint stops.
- Runs the "is this person clear?" check — a verdict of CLEAR / NOT CLEAR with the record types and dates (not full case files).
- Reports incidents as officer-report intelligence events; carries a GPS tracker on duty, with an SOS button for emergencies.
- On a criminal-record hit: GPS coordinates are captured automatically and a CRITICAL alert lands on the RNP dashboard and patrol map.

### 4.4 RIB — Rwanda Investigation Bureau

**What RIB is:** the investigative authority for serious and complex crime — corruption, financial crime, organised crime, cybercrime, trafficking — operating independently for impartiality.

**`RIB_INVESTIGATOR` — RIB Investigator**
- Manages criminal case files end-to-end: suspects, evidence, timelines, connections between individuals, court-ready documentation.
- Sees whether a suspect is already known to RNP or NISS (their case-linked suspects and all intelligence events on them), preventing duplicated effort.
- Issues and tracks **convocations** (summons): ISSUED → COMPLIED / NON_COMPLIAN → cleared-as-innocent (record erased per data-protection rules) or escalated into a case.
- Files field intelligence reports; coordinates custody handoffs with RCS.

**`RIB_ANALYST` — RIB Analyst**
- Supports investigators **without** accessing full case files: monitors watchlists, tracks intelligence-event feeds, identifies patterns across cases.
- Produces intelligence assessments, summaries, and period reports from aggregated event and case data.
- Uses a dedicated dashboard focused on signals and trends rather than case management.

### 4.5 RDF — Rwanda Defence Force

**What RDF is:** border security at Rwanda's four land borders (Gatuna, Rubavu, Rusizi, Nyagatare) and Kigali International Airport, guarding against cross-border criminal movement.

**`RDF_COMMANDER` — RDF Commander**
- Full strategic visibility of border intelligence: suspects flagged by NISS or RNP, alert signals at each crossing, intelligence events at the border.
- Manages border suspect profiles, reviews border intelligence, and coordinates deployments across border posts, seeing RDF patrol units live on the tracking map.
- Monitors per-post alert activity; coordinates cross-border organised-crime cases with NISS.

**`RDF_BORDER_OFFICER` — RDF Border Officer**
- Scans National IDs (or faces) of persons entering or leaving Rwanda; the system instantly returns whether the person is wanted, flagged, or has a criminal record — no radio call needed.
- Views the border intelligence map with live overlays: alert signals and activity at each post.
- Reports border incidents as officer-report intelligence events; carries a GPS tracker with an SOS button on patrol.

### 4.6 RCS — Rwanda Correctional Service

**What RCS is:** the custodial authority — it holds suspects and convicted persons and owns the accuracy of custody status.

**`RCS_SUPERINTENDENT` — RCS Superintendent**
- Owns the live inmate register: facility, cell block, custody status (Pre-Trial or Sentenced), sentence length, threat level, intake and review dates.
- Records court decisions (transfers, sentence adjustments, releases) the moment they are issued — visible to other institutions in real time.
- Reviews sentence analytics: average sentence length, pre-trial vs. sentenced breakdown, per-facility reporting.

**`RCS_OFFICER` — RCS Officer**
- Maintains day-to-day custody records during inmate intake; verifies identity (NID/face) of persons entering the facility.
- Reports **escapes** immediately — automatically raising a CRITICAL alert to NISS, RNP, and RDF.
- Records releases; the system alerts other institutions automatically when a high-threat inmate is released.
- Checks whether a person being processed is already known to other institutions (active cases, warrants, special handling instructions).

### 4.7 Community Security — Irondo, Dasso & Village Leaders

**What they are:** the eyes and ears at community level — the earliest prevention sensor in the country. They are not police officers and never see criminal case files or suspect identities.

**`VILLAGE_LEADER` (incl. Irondo patrol and Dasso officers)**
- **NID check:** scans a 16-digit National ID on the spot and receives one of two answers only:
  - *Criminal record found* — returns **classification only**: threat level (1–10), status (Wanted / Under Arrest / Convicted), and owning institution. No name, no identity, no case details.
  - *No record found* — clean result, and **no data about the person is stored**.
- On a positive match, the system automatically captures the GPS coordinates of the check, raises a **CRITICAL alert** to the RNP operations dashboard, and places an orange marker on the RNP patrol map — seconds from community checkpoint to police response.
- **Files community insecurity reports** — repeated theft, assault, drug dealing, suspicious activity, threats, property damage — with type, description of the person, location, incident narrative, and optional image/video exhibits; these reach RNP Command as HIGH-severity `VILLAGE INTEL` alerts.
- Cannot query by partial names, cannot see who else is recorded, and cannot read any institution's intelligence feed — the endpoint is deliberately designed so it cannot be used to enumerate the registry.

### 4.8 Platform Operations

**`SYSTEM_ADMIN` — System Administrator**
- Manages user accounts and MFA enrolment; performs system updates and maintenance in defined change windows.
- Monitors system health: API uptime, database status, the tracker broker. (Tracker positions are location data and not visible to the administrator.)
- Executes access revocations **as directed by NISS**.
- Has **no access to intelligence content whatsoever**: no intelligence events, no suspect data, no location data — only accounts and infrastructure. The audit log is immutable, so even an administrator cannot alter history.

### 4.9 Cross-Cutting Qualities for All Users

Every user of Sentinel, regardless of role, is subject to and benefits from:

- **Three independent access-control layers** — UI routing, API RBAC, and database Row Level Security — so a compromise at one layer cannot bypass the others; filter the data differently and a filter can never widen access.
- **Uniform filters and reports** — every list surface filters server-side on the same dimensions (text, date range, institution, status, classification, district, record type) and reports can be generated for any period.
- **Global search** — anyone with clearance can find a person by name, NID hash, phone, or reference number across all record types.
- **The help assistant** — an always-on bot in the dashboard that answers "how do I…?" questions about the system in EN/RW/FR (offline-capable via a local LLM, with an offline knowledge base and glossary fallback) and draws charts (Apache ECharts) from live, permission-scoped data — so a user who forgets how to access a service can ask instead of hunting through documentation.
- **A full audit trail** — every action they take is recorded permanently and attributed to their badge.

---

## 5. How the Six Institutions Work Together

A realistic end-to-end sequence:

1. A **Village Leader** scans an ID at a community gathering — the system returns: criminal record found (classification only, no name).
2. A **CRITICAL alert** appears on the **RNP** dashboard and a marker with exact GPS coordinates appears on the patrol map.
3. The dispatched **RNP officer** opens the marker and sees the full suspect profile — name, IMS reference, status, threat level, case links.
4. **RNP** notifies **RIB** if the suspect connects to an ongoing investigation; both coordinate the arrest in real time.
5. **NISS** sees the whole chain in the immutable audit log and checks international links or Interpol notices.
6. **RDF** border alerts update simultaneously — anyone connected to this individual attempting to cross in the next hour is flagged at ID scan.
7. Once in custody, **RCS** receives the record automatically and opens an inmate file with threat level, case links, and handling instructions pre-filled.

From community checkpoint to coordinated arrest to custody record — minutes, with every institution seeing exactly what it is authorised to see, and every step logged forever.

---

*Document generated from `PROJECT_GUIDE.md`, `INSTITUTIONS.md`, `PROMPT_GUIDE.md`, and `database/schema.sql` — the normative sources for this project.*