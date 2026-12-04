/**
 * openapi-components.js — reusable OpenAPI components for the IMS API.
 *
 * Every shape here was read off the route handler that returns it, not
 * inferred from a type name. Where a handler renames a column on the way out
 * (`clearance_level` → `classification`, `confidence` → `confidence_score`),
 * the schema documents what the client actually receives.
 *
 * Consumed by scripts/generate-openapi.js.
 */

// ── Enumerations, straight from database/schema.sql and src/lib/rbac.ts ──────

const INSTITUTIONS = ['NISS', 'RNP', 'RIB', 'RDF', 'RCS', 'VILLAGE_LEADER', 'SYSTEM']

const USER_ROLES = [
  'NISS_DIRECTOR', 'NISS_OFFICER', 'SIEM_ANALYST',
  'RNP_COMMANDER', 'RNP_DETECTIVE', 'RNP_PATROL',
  'RIB_INVESTIGATOR', 'RIB_ANALYST',
  'RDF_COMMANDER', 'RDF_BORDER_OFFICER',
  'RCS_SUPERINTENDENT', 'RCS_OFFICER',
  'VILLAGE_LEADER', 'SYSTEM_ADMIN',
]

const CLEARANCE_LEVELS = ['UNCLASSIFIED', 'CONFIDENTIAL', 'SECRET', 'TOP_SECRET']

const SOURCE_TAGS = [
  'CCTV_NODE', 'FACE_SCAN', 'NID_SCAN', 'NID_MANUAL',
  'INTERPOL_FEED', 'PARTNER_QUERY', 'OFFICER_REPORT', 'SYSTEM_ALERT',
]

const SUSPECT_STATUSES = [
  'WANTED', 'ACTIVE', 'IN_CUSTODY', 'ARRESTED',
  'CONVICTED', 'RELEASED', 'DECEASED', 'INTERPOL_FLAGGED', 'CLEARED',
]

const CASE_STATUSES = [
  'OPEN', 'UNDER_INVESTIGATION', 'PROSECUTION', 'PENDING_PROSECUTION',
  'CLOSED', 'COLD', 'SUSPENDED', 'ARCHIVED',
]

const CUSTODY_STATUSES = [
  'PRE_TRIAL', 'SENTENCED', 'TRANSFERRED', 'RELEASED', 'ESCAPED', 'DECEASED',
]

const ALERT_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']

const RISK_LEVELS = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']

// ── Small field builders ────────────────────────────────────────────────────

const uuid = (description, example = '3f7c1e94-2a5b-4d18-9c3e-6b0a71d24f85') =>
  ({ type: 'string', format: 'uuid', description, example })

const ts = (description, example = '2026-08-07T09:22:00.000Z') =>
  ({ type: 'string', format: 'date-time', description, example })

const date = (description, example = '2026-08-07') =>
  ({ type: 'string', format: 'date', description, example })

const enumOf = (values, description, example) =>
  ({ type: 'string', enum: values, description, example: example ?? values[0] })

// ── Schemas ─────────────────────────────────────────────────────────────────

const schemas = {
  // -- Errors ---------------------------------------------------------------
  Error: {
    type: 'object',
    description:
      'Standard error envelope returned by every failing endpoint. The `error` ' +
      'string is safe to show to an operator — it never contains stack traces, ' +
      'SQL, or the existence of records the caller may not see.',
    required: ['error', 'timestamp'],
    properties: {
      error: {
        type: 'string',
        description: 'Human-readable explanation of what went wrong.',
        example: 'Insufficient clearance — this case is classified TOP_SECRET and your clearance is SECRET',
      },
      timestamp: ts('When the server produced the error.'),
    },
  },

  // -- Pagination -----------------------------------------------------------
  PaginationMeta: {
    type: 'object',
    description:
      'Paging envelope fields returned alongside a list. `total` is the count of ' +
      'rows matching the filters **after** clearance and institution scoping, so ' +
      'it is safe to render directly as "N results".',
    properties: {
      total: { type: 'integer', minimum: 0, description: 'Total matching rows.', example: 43 },
      page: { type: 'integer', minimum: 1, description: 'Page number returned (1-based).', example: 1 },
      page_size: { type: 'integer', minimum: 1, maximum: 200, description: 'Rows per page.', example: 25 },
    },
  },

  // -- Auth -----------------------------------------------------------------
  AuthUser: {
    type: 'object',
    description: 'The signed-in officer, as embedded in a token response.',
    properties: {
      id: uuid('Internal user id.', 'a0000003-0000-0000-0000-000000000001'),
      badge_number: { type: 'string', description: 'Service badge number — the login identifier.', example: 'RIB-INV-001' },
      full_name: { type: 'string', description: 'Officer full name.', example: 'Investigateur Pascal Habimana' },
      institution: enumOf(INSTITUTIONS, 'Owning institution, derived from the role.', 'RIB'),
      role: enumOf(USER_ROLES, 'Role, which determines the permission set.', 'RIB_INVESTIGATOR'),
      clearance_level: enumOf(CLEARANCE_LEVELS, 'Highest classification this officer may read.', 'SECRET'),
      has_accepted_policies: { type: 'boolean', description: 'False until the officer accepts all mandatory policies.', example: true },
      session_id: uuid('Session this token belongs to. Revoking it invalidates the token.'),
      exp: { type: 'integer', description: 'Access-token expiry as a Unix timestamp (seconds).', example: 1786000000 },
    },
  },

  TokenResponse: {
    type: 'object',
    description: 'Issued by a successful sign-in or token refresh.',
    required: ['access_token', 'refresh_token', 'token_type', 'expires_in', 'user'],
    properties: {
      access_token: {
        type: 'string',
        description: 'Short-lived JWT. Send as `Authorization: Bearer <access_token>` on every other endpoint.',
        example: 'eyJhbGciOiJIUzI1NiJ9.eyJ1c2VyX2lkIjoiYTAwMDAwMDMt…',
      },
      refresh_token: {
        type: 'string',
        description: 'Longer-lived token, exchanged at `POST /auth/refresh`. Single use — refreshing rotates the pair.',
        example: 'eyJhbGciOiJIUzI1NiJ9.eyJ0eXBlIjoicmVmcmVzaCIs…',
      },
      token_type: { type: 'string', enum: ['bearer'], example: 'bearer' },
      expires_in: { type: 'integer', description: 'Access-token lifetime in seconds.', example: 28800 },
      user: { $ref: '#/components/schemas/AuthUser' },
    },
  },

  // -- Suspects -------------------------------------------------------------
  Suspect: {
    type: 'object',
    description:
      'A person of interest. Only records at or below the caller\'s clearance are ' +
      'ever returned — the list endpoint filters on `clearance_level` server-side.',
    properties: {
      id: uuid('Suspect id.'),
      ims_reference: { type: 'string', description: 'Human-facing national reference.', example: 'RWA-IMS-2026-00051' },
      full_name: { type: 'string', example: 'Deo Sibomana' },
      first_name: { type: 'string', example: 'Deo' },
      last_name: { type: 'string', example: 'Sibomana' },
      aliases: { type: 'array', items: { type: 'string' }, description: 'All recorded aliases.', example: ['Deo S.'] },
      alias: { type: 'string', nullable: true, description: 'Convenience field — the first alias, or null.', example: 'Deo S.' },
      status: enumOf(SUSPECT_STATUSES, 'Current legal status.', 'WANTED'),
      threat_level: { type: 'integer', minimum: 1, maximum: 5, nullable: true, description: 'Assessed threat, 1 (minimal) to 5 (critical). Null when unscored.', example: 4 },
      nationality: { type: 'string', description: 'ISO 3166 alpha-3 country code or country name.', example: 'RWA' },
      date_of_birth: date('Date of birth.', '1988-04-12'),
      gender: { type: 'string', nullable: true, example: 'M' },
      physical_description: { type: 'string', nullable: true, example: 'Approx. 178cm, scar on left forearm' },
      distinguishing_marks: { type: 'string', nullable: true, example: 'Tattoo, right shoulder' },
      known_associates: { type: 'array', items: { type: 'string' }, example: ['Jean Bosco'] },
      owning_institution: enumOf(INSTITUTIONS, 'Owning institution, as stored. Also exposed as `institution_classification`.', 'RIB'),
      institution_classification: enumOf(INSTITUTIONS, 'Alias of `owning_institution`, added by the API.', 'RIB'),
      clearance_level: enumOf(CLEARANCE_LEVELS, 'Classification of the record, as stored. Also exposed as `clearance_required`.', 'CONFIDENTIAL'),
      clearance_required: enumOf(CLEARANCE_LEVELS, 'Alias of `clearance_level`, added by the API.', 'CONFIDENTIAL'),
      height_cm: { type: 'integer', nullable: true, description: 'Recorded height in centimetres.', example: 178 },
      weight_kg: { type: 'integer', nullable: true, description: 'Recorded weight in kilograms.', example: 74 },
      eye_color: { type: 'string', nullable: true, example: 'Brown' },
      passport_number: { type: 'string', nullable: true, description: 'Passport number, when one is on file.', example: 'PC1234567' },
      national_id_hash: {
        type: 'string', nullable: true,
        description:
          'SHA-256 of the national ID. The raw number is never stored or returned — ' +
          'screening endpoints hash the input and compare digests.',
        example: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
      },
      mugshot_sha256: { type: 'string', nullable: true, description: 'Digest of the stored mugshot, for integrity checking.', example: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' },
      interpol_file_no: { type: 'string', nullable: true, description: 'Interpol file number when the subject is flagged internationally.', example: '2026/45821' },
      interpol_notice: { type: 'string', nullable: true, description: 'Interpol notice colour, when one applies.', example: 'RED' },
      notes: { type: 'string', nullable: true, description: 'Free-text intelligence notes.', example: 'Linked to SACCO fraud network.' },
      created_by: uuid('Officer who created the record.'),
      created_at: ts('When the record was created.'),
      updated_at: ts('When the record was last modified.'),
    },
  },

  SuspectDetail: {
    allOf: [
      { $ref: '#/components/schemas/Suspect' },
      {
        type: 'object',
        description: 'The 360° view assembled by `GET /suspects/{id}`.',
        properties: {
          linked_cases: {
            type: 'array',
            description: 'Cases this suspect is attached to, via `case_suspects`.',
            items: {
              type: 'object',
              properties: {
                id: uuid('Case id.'),
                case_reference: { type: 'string', example: 'RWA-RIB-2026-00017' },
                title: { type: 'string', example: 'SACCO fraud — Musanze' },
                status: enumOf(CASE_STATUSES, 'Case status.', 'UNDER_INVESTIGATION'),
                lead_institution: enumOf(INSTITUTIONS, 'Institution leading the case.', 'RIB'),
                role: { type: 'string', nullable: true, description: 'This suspect\'s role in the case.', example: 'PRINCIPAL' },
              },
            },
          },
          warrants: {
            type: 'array',
            description: 'Warrants issued against this suspect.',
            items: { $ref: '#/components/schemas/Warrant' },
          },
          corrections_records: {
            type: 'array',
            description: 'Custody history from the RCS corrections module.',
            items: { $ref: '#/components/schemas/CorrectionsRecord' },
          },
          community_reports: {
            type: 'array',
            description: 'Village-leader reports naming this person, parsed out of `intelligence_events.notes`.',
            items: {
              type: 'object',
              properties: {
                id: uuid('Source intelligence event id.'),
                insecurity_type: { type: 'string', nullable: true, example: 'THEFT' },
                description: { type: 'string', nullable: true, example: 'Seen near the market after curfew' },
                location_description: { type: 'string', nullable: true, example: 'Nyabugogo, Nyarugenge' },
                reported_at: ts('When the report was filed.'),
                reporter: {
                  type: 'object',
                  nullable: true,
                  properties: {
                    full_name: { type: 'string', example: 'Village Leader Anne Uwase' },
                    badge_number: { type: 'string', example: 'VIL-0042' },
                  },
                },
                institution: enumOf(INSTITUTIONS, 'Institution the reporter belongs to.', 'VILLAGE_LEADER'),
              },
            },
          },
        },
      },
    ],
  },

  // -- Cases ----------------------------------------------------------------
  Case: {
    type: 'object',
    description:
      'An investigation case. Listings are capped at the caller\'s clearance and, ' +
      'for institutions other than NISS and RNP, scoped to their own cases.',
    properties: {
      id: uuid('Case id.'),
      case_reference: { type: 'string', description: 'Human-facing reference, `RWA-<INSTITUTION>-<YEAR>-<SEQ>`.', example: 'RWA-RIB-2026-00017' },
      title: { type: 'string', example: 'SACCO fraud — Musanze' },
      summary: { type: 'string', nullable: true, description: 'Free-text case summary.', example: 'Misappropriation of SACCO funds across three districts.' },
      category: { type: 'string', nullable: true, description: 'Case category.', example: 'FINANCIAL_CRIME' },
      status: enumOf(CASE_STATUSES, 'Workflow status.', 'UNDER_INVESTIGATION'),
      clearance_level: enumOf(CLEARANCE_LEVELS, 'Classification of the case file.', 'SECRET'),
      classification: enumOf(CLEARANCE_LEVELS, 'Alias of `clearance_level`, added by the API for client convenience.', 'SECRET'),
      lead_institution: enumOf(INSTITUTIONS, 'Institution leading the case.', 'RIB'),
      lead_officer_id: uuid('Officer who leads the case. This is what "My Cases" filters on.', 'a0000003-0000-0000-0000-000000000001'),
      incident_date: date('When the incident occurred.', '2026-06-14'),
      location_name: { type: 'string', nullable: true, example: 'Musanze District' },
      created_by: uuid('Officer who opened the case.'),
      created_at: ts('When the case was opened.'),
      updated_at: ts('When the case was last modified.'),
    },
  },

  CaseDetail: {
    allOf: [
      { $ref: '#/components/schemas/Case' },
      {
        type: 'object',
        properties: {
          suspects: {
            type: 'array',
            description: 'Suspects linked to this case, flattened from `case_suspects`.',
            items: {
              type: 'object',
              properties: {
                id: uuid('Suspect id.'),
                full_name: { type: 'string', example: 'Deo Sibomana' },
                ims_reference: { type: 'string', example: 'RWA-IMS-2026-00051' },
                status: enumOf(SUSPECT_STATUSES, 'Suspect status.', 'IN_CUSTODY'),
                threat_level: { type: 'integer', nullable: true, minimum: 1, maximum: 5, example: 3 },
                role: { type: 'string', nullable: true, description: 'Role in this case.', example: 'PRINCIPAL' },
                added_at: ts('When the suspect was linked.'),
              },
            },
          },
        },
      },
    ],
  },

  InvestigationReport: {
    type: 'object',
    description:
      'The detailed investigation report attached to a case — victims, suspects, ' +
      'witnesses, crime scene and their administrative addresses. This is the most ' +
      'sensitive payload in the system and is gated by the same clearance and ' +
      'institution rules as the parent case.',
    properties: {
      id: uuid('Report id.'),
      case_id: uuid('Case this report belongs to.'),
      status: { type: 'string', enum: ['DRAFT', 'SUBMITTED'], description: 'Reports are drafted, then submitted.', example: 'DRAFT' },
      report_data: {
        type: 'object',
        description:
          'Free-form report body. Recognised keys carry Rwandan administrative ' +
          'chains (`province`/`district`/`sector`/`cell`/`village`) which the server ' +
          're-validates against the official dataset.',
        additionalProperties: true,
        properties: {
          crime_info: { type: 'object', additionalProperties: true, description: 'Crime scene details, including its administrative chain.' },
          victims: { type: 'array', items: { type: 'object', additionalProperties: true }, description: 'Victims, each with an address chain.' },
          suspects: { type: 'array', items: { type: 'object', additionalProperties: true }, description: 'Suspects, each with an address chain.' },
          witnesses: { type: 'array', items: { type: 'object', additionalProperties: true }, description: 'Witnesses, each with an address chain.' },
        },
      },
      created_by: uuid('Officer who created the report.'),
      submitted_by: uuid('Officer who submitted it. Null while it is still a draft.'),
      submitted_at: ts('When it was submitted. Null while it is still a draft.'),
      updated_at: ts('Last save.'),
    },
  },

  // -- Intelligence ---------------------------------------------------------
  IntelligenceEvent: {
    type: 'object',
    description:
      'A single intelligence observation from any of the eight source channels. ' +
      'Events above the caller\'s clearance are never returned.',
    properties: {
      id: uuid('Event id.'),
      source_tag: enumOf(SOURCE_TAGS, 'Channel that produced the observation.', 'NID_SCAN'),
      source_device_id: { type: 'string', nullable: true, description: 'Camera node or device fingerprint.', example: 'GTN-BORDER-04' },
      officer_id: uuid('Officer who recorded the event.'),
      reporting_officer_id: uuid('Alias of `officer_id`, added by the API.'),
      institution: enumOf(INSTITUTIONS, 'Institution that recorded it.', 'RNP'),
      suspect_id: uuid('Linked suspect, when one was identified.'),
      suspect_name: { type: 'string', nullable: true, description: 'Joined from `suspects`.', example: 'Alexis Mugisha' },
      suspect_ims_reference: { type: 'string', nullable: true, description: 'Joined from `suspects`.', example: 'RWA-IMS-2024-00001' },
      suspect_status: enumOf(SUSPECT_STATUSES, 'Joined from `suspects`.', 'WANTED'),
      suspect_threat_level: { type: 'integer', nullable: true, minimum: 1, maximum: 5, example: 5 },
      classification: enumOf(CLEARANCE_LEVELS, 'Classification of the event itself.', 'CONFIDENTIAL'),
      criminal_record_found: { type: 'boolean', description: 'True when the check matched an existing criminal record.', example: true },
      alert_generated: { type: 'boolean', description: 'True when this event raised an alert.', example: true },
      confidence: { type: 'number', format: 'float', nullable: true, minimum: 0, maximum: 1, description: 'Match confidence, 0–1.', example: 0.94 },
      confidence_score: { type: 'number', format: 'float', nullable: true, minimum: 0, maximum: 1, description: 'Alias of `confidence`, added by the API.', example: 0.94 },
      camera_node_id: { type: 'string', nullable: true, example: 'GTN-BORDER-04' },
      location_lat: { type: 'number', format: 'double', nullable: true, example: -1.9441 },
      location_lng: { type: 'number', format: 'double', nullable: true, example: 30.0619 },
      location_description: { type: 'string', nullable: true, example: 'Nyabugogo Checkpoint' },
      notes: { type: 'string', nullable: true, example: 'Officer GPS captured at scan time.' },
      event_timestamp: ts('When the observation happened — the field the feed is ordered by.'),
      created_at: ts('Alias of `event_timestamp`, added by the API.'),
    },
  },

  // -- Alerts ---------------------------------------------------------------
  Alert: {
    type: 'object',
    description:
      'A dispatched alert. Non-NISS callers only receive alerts targeted at their ' +
      'own institution plus broadcasts (`target_institutions: null`).',
    properties: {
      id: uuid('Alert id.'),
      severity: enumOf(ALERT_SEVERITIES, 'Alert severity.', 'CRITICAL'),
      title: { type: 'string', example: 'ESCAPE — Deo Sibomana (RWA-IMS-2026-00051)' },
      message: { type: 'string', example: 'Inmate reported ESCAPED from Mageragere Prison. Escape protocol triggered.' },
      source_tag: enumOf(SOURCE_TAGS, 'Channel that raised the alert.', 'OFFICER_REPORT'),
      suspect_id: uuid('Subject of the alert, when there is one.'),
      suspect_name: { type: 'string', nullable: true, example: 'Deo Sibomana' },
      intelligence_event_id: uuid('Event that triggered the alert, when applicable.'),
      event_id: uuid('Alias of `intelligence_event_id`, added by the API.'),
      target_institutions: {
        type: 'array',
        nullable: true,
        items: enumOf(INSTITUTIONS, 'Institution.'),
        description: 'Recipients. `null` means broadcast to every institution.',
        example: ['RCS', 'RNP', 'NISS', 'RDF'],
      },
      is_read: { type: 'boolean', description: 'True once acknowledged. Acknowledgement is one-way.', example: false },
      read_by: uuid('Officer who acknowledged it.'),
      read_at: ts('When it was acknowledged.'),
      requires_action: { type: 'boolean', description: 'True when the alert demands a response, not just awareness.', example: true },
      expires_at: ts('When the alert stops being relevant. Null when it does not expire.'),
      created_at: ts('When the alert was raised.'),
    },
  },

  // -- Corrections (RCS) ----------------------------------------------------
  CorrectionsRecord: {
    type: 'object',
    description: 'A custody record held by the Rwanda Correctional Service.',
    properties: {
      id: uuid('Custody record id.'),
      suspect_id: uuid('Person held.'),
      case_id: uuid('Originating case, when linked.'),
      full_name: { type: 'string', nullable: true, description: 'Joined from `suspects`.', example: 'Deo Sibomana' },
      ims_reference: { type: 'string', nullable: true, description: 'Joined from `suspects`.', example: 'RWA-IMS-2026-00051' },
      suspect_status: enumOf(SUSPECT_STATUSES, 'The linked suspect\'s legal status, joined from `suspects`. Distinct from `custody_status`.', 'CONVICTED'),
      facility_name: { type: 'string', description: 'Holding facility. Free text — see `GET /corrections/stats` for the names in use.', example: 'Mageragere Prison' },
      facility: { type: 'string', description: 'Alias of `facility_name`, added by the API.', example: 'Mageragere Prison' },
      cell_block: { type: 'string', nullable: true, example: 'B-3' },
      custody_status: enumOf(CUSTODY_STATUSES, 'Current custody status.', 'PRE_TRIAL'),
      status: enumOf(CUSTODY_STATUSES, 'Alias of `custody_status`, added by the API.', 'PRE_TRIAL'),
      intake_date: ts('When the person entered custody.'),
      sentence_start: date('Sentence start date.', '2026-06-01'),
      sentence_end: date('Sentence end date.', '2031-06-01'),
      sentence_years: { type: 'integer', nullable: true, example: 5 },
      offense_description: { type: 'string', nullable: true, example: 'Financial fraud — misappropriation of SACCO funds.' },
      court_name: { type: 'string', nullable: true, example: 'Tribunal de Grande Instance de Musanze' },
      next_review: date('Next scheduled case review.', '2026-09-15'),
      release_date: date('Scheduled release date.', '2031-06-01'),
      actual_release_at: ts('When release actually happened. Null while still in custody.'),
      threat_level: { type: 'integer', nullable: true, minimum: 1, maximum: 5, example: 3 },
      notes: { type: 'string', nullable: true, example: 'High-risk prisoner.' },
      created_at: ts('Record creation.'),
      updated_at: ts('Last modification.'),
    },
  },

  CustodyStats: {
    type: 'object',
    description: 'Aggregates computed over the whole `corrections_records` table.',
    properties: {
      total: { type: 'integer', description: 'All custody records, historical included.', example: 36 },
      in_custody: { type: 'integer', description: 'PRE_TRIAL + SENTENCED — the live population.', example: 26 },
      pre_trial: { type: 'integer', example: 17 },
      sentenced: { type: 'integer', example: 9 },
      released: { type: 'integer', example: 10 },
      transferred: { type: 'integer', example: 0 },
      escaped: { type: 'integer', example: 0 },
      deceased: { type: 'integer', example: 0 },
      high_threat: { type: 'integer', description: 'Records at threat level 4 or 5.', example: 9 },
      reviews_due: { type: 'integer', description: 'Reviews falling inside `review_window_days`.', example: 3 },
      reviews_overdue: { type: 'integer', description: 'Reviews already past due for someone still in custody.', example: 18 },
      admissions_recent: { type: 'integer', description: 'Intakes within `recent_window_days`.', example: 4 },
      releases_recent: { type: 'integer', description: 'Releases within `recent_window_days`.', example: 2 },
      recent_window_days: { type: 'integer', description: 'Window used for the "recent" counters.', example: 30 },
      review_window_days: { type: 'integer', description: 'Window used for `reviews_due`.', example: 14 },
      avg_sentence_years: { type: 'number', nullable: true, description: 'Mean sentence across SENTENCED records. Null when none.', example: 18.1 },
      by_status: { type: 'object', additionalProperties: { type: 'integer' }, description: 'Counts keyed by custody status.', example: { PRE_TRIAL: 17, SENTENCED: 9, RELEASED: 10 } },
      by_threat: { type: 'object', additionalProperties: { type: 'integer' }, description: 'Counts keyed by threat level 1–5.', example: { 1: 1, 2: 14, 3: 12, 4: 7, 5: 2 } },
      by_facility: {
        type: 'array',
        description: 'Per-facility population, busiest first.',
        items: {
          type: 'object',
          properties: {
            facility_name: { type: 'string', example: 'Mageragere Prison' },
            total: { type: 'integer', example: 6 },
            in_custody: { type: 'integer', example: 5 },
            pre_trial: { type: 'integer', example: 3 },
            sentenced: { type: 'integer', example: 2 },
          },
        },
      },
      monthly: {
        type: 'array',
        description: 'Last six calendar months of intake and release volume, oldest first.',
        items: {
          type: 'object',
          properties: {
            month: { type: 'string', example: 'Jun' },
            intake: { type: 'integer', example: 11 },
            releases: { type: 'integer', example: 2 },
          },
        },
      },
    },
  },

  CustodyEvent: {
    type: 'object',
    description:
      'One entry in the custody activity feed. Built server-side from the date ' +
      'columns on `corrections_records` joined with the corrections audit trail, ' +
      'which supplies the officer who recorded each action.',
    properties: {
      id: { type: 'string', description: 'Synthetic id, `<record>:<kind>` or `audit:<id>`.', example: '80000000-0000-0000-0000-000000000002:intake' },
      event_type: {
        type: 'string',
        enum: ['INTAKE', 'RELEASE', 'REVIEW', 'INCIDENT', 'TRANSFER', 'RECORD_UPDATE'],
        description: 'What happened.',
        example: 'INTAKE',
      },
      occurred_at: ts('When it happened, or is scheduled to.'),
      description: { type: 'string', example: 'Intake registered · cell B-3' },
      status: {
        type: 'string',
        enum: ['COMPLETED', 'SCHEDULED', 'OVERDUE'],
        description: 'COMPLETED for past facts, SCHEDULED for future dates, OVERDUE for missed reviews and releases.',
        example: 'COMPLETED',
      },
      correction_id: uuid('Custody record this event belongs to.'),
      inmate_name: { type: 'string', nullable: true, example: 'Deo Sibomana' },
      ims_reference: { type: 'string', nullable: true, example: 'RWA-IMS-2026-00051' },
      facility: { type: 'string', nullable: true, example: 'Mageragere Prison' },
      cell_block: { type: 'string', nullable: true, example: 'B-3' },
      custody_status: enumOf(CUSTODY_STATUSES, 'Status of the record at read time.', 'PRE_TRIAL'),
      officer_name: { type: 'string', nullable: true, description: 'From the audit trail. Null for events derived from date columns.', example: 'Surintendant Joseph Muvunyi' },
      officer_badge: { type: 'string', nullable: true, example: 'RCS-SUP-001' },
      officer_institution: enumOf(INSTITUTIONS, 'Institution of the acting officer.', 'RCS'),
    },
  },

  // -- Warrants -------------------------------------------------------------
  Warrant: {
    type: 'object',
    description: 'A judicial warrant issued against a suspect.',
    properties: {
      id: uuid('Warrant id.'),
      suspect_id: uuid('Subject of the warrant.'),
      warrant_type: { type: 'string', description: 'Kind of warrant.', example: 'ARREST' },
      charges: { type: 'string', description: 'Charges the warrant covers.', example: 'Aggravated fraud, criminal conspiracy' },
      issued_by_court: { type: 'string', nullable: true, example: 'Kigali High Court' },
      case_reference: { type: 'string', nullable: true, example: 'RWA-RIB-2026-00017' },
      priority: { type: 'string', description: 'Execution priority.', example: 'HIGH' },
      active: { type: 'boolean', description: 'False once executed, withdrawn or expired.', example: true },
      issued_at: ts('When it was issued.'),
      expires_at: ts('When it lapses. Null when open-ended.'),
      notes: { type: 'string', nullable: true },
    },
  },

  // -- Team -----------------------------------------------------------------
  TeamMember: {
    type: 'object',
    description: 'An active officer of the caller\'s institution, with live caseload.',
    properties: {
      id: uuid('User id.'),
      badge_number: { type: 'string', example: 'RIB-INV-001' },
      full_name: { type: 'string', example: 'Investigateur Pascal Habimana' },
      role: enumOf(USER_ROLES, 'Role.', 'RIB_INVESTIGATOR'),
      institution: enumOf(INSTITUTIONS, 'Institution.', 'RIB'),
      clearance_level: enumOf(CLEARANCE_LEVELS, 'Clearance.', 'SECRET'),
      active: { type: 'boolean', description: 'Only active officers are listed.', example: true },
      last_login_at: ts('Last successful sign-in. Null if never. The UI treats <24h as on duty.'),
      active_cases: { type: 'integer', description: 'Open cases this officer leads (OPEN, UNDER_INVESTIGATION or PROSECUTION).', example: 15 },
    },
  },

  // -- Dashboard ------------------------------------------------------------
  DashboardStats: {
    type: 'object',
    description: 'Cross-module counters for the landing dashboards.',
    properties: {
      total_suspects: { type: 'integer', example: 99 },
      wanted_count: { type: 'integer', description: 'Suspects with status WANTED.', example: 8 },
      in_custody_count: { type: 'integer', description: 'Suspects with status IN_CUSTODY.', example: 18 },
      active_warrants: { type: 'integer', example: 7 },
      alerts_today: { type: 'integer', description: 'Alerts raised since midnight.', example: 3 },
      critical_alerts: { type: 'integer', description: 'Unread CRITICAL alerts.', example: 3 },
      events_today: { type: 'integer', description: 'Intelligence events since midnight.', example: 12 },
      camera_nodes_online: { type: 'integer', example: 8 },
      camera_nodes_total: { type: 'integer', example: 10 },
    },
  },

  // -- AI intelligence ------------------------------------------------------
  AIPredictionRun: {
    type: 'object',
    description: 'One execution of the crime-pattern analysis for an institution.',
    properties: {
      id: uuid('Run id.'),
      institution: enumOf(INSTITUTIONS, 'Institution the run covers.', 'RIB'),
      total_incidents_analyzed: { type: 'integer', example: 7 },
      time_window_days: { type: 'integer', description: 'How far back the run looked.', example: 90 },
      status: { type: 'string', enum: ['RUNNING', 'COMPLETED', 'FAILED'], example: 'COMPLETED' },
      model_version: { type: 'string', nullable: true, example: 'v1.0' },
      claude_model: { type: 'string', nullable: true, description: 'The model the run actually used.', example: 'claude-sonnet-4-6' },
      error_message: { type: 'string', nullable: true, description: 'Populated on FAILED runs.', example: 'No spatial clusters found' },
      created_at: ts('When the run started.'),
      completed_at: ts('When it finished. Null while RUNNING.'),
    },
  },

  AIPrediction: {
    type: 'object',
    description: 'A predicted crime hotspot produced by an analysis run.',
    properties: {
      id: uuid('Prediction id.'),
      run_id: uuid('Run that produced it.'),
      rank: { type: 'integer', description: 'Severity rank within the run, 1 = highest.', example: 1 },
      center_lat: { type: 'number', format: 'double', example: -1.9441 },
      center_lng: { type: 'number', format: 'double', example: 30.0619 },
      radius_km: { type: 'number', format: 'float', description: 'Radius of the predicted zone.', example: 1.8 },
      district: { type: 'string', nullable: true, example: 'Nyarugenge' },
      province: { type: 'string', nullable: true, example: 'Kigali City' },
      confidence_score: { type: 'integer', minimum: 0, maximum: 100, description: 'Model confidence as a percentage.', example: 52 },
      risk_level: enumOf(RISK_LEVELS, 'Assessed risk for the zone.', 'MEDIUM'),
      dominant_categories: { type: 'array', items: { type: 'string' }, example: ['THEFT', 'ASSAULT'] },
      peak_hours: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 23 }, example: [18, 19, 22] },
      peak_days: { type: 'array', items: { type: 'string' }, example: ['Fri', 'Sat'] },
      trend_direction: { type: 'string', enum: ['INCREASING', 'STABLE', 'DECREASING'], example: 'INCREASING' },
      incident_count_90d: { type: 'integer', example: 24 },
      incident_count_30d: { type: 'integer', example: 9 },
      incident_count_7d: { type: 'integer', example: 3 },
      severity_score: { type: 'number', format: 'float', example: 6.4 },
      explanation: { type: 'string', description: 'Model narrative for why this zone is flagged.', example: 'Clustered night-time thefts around the transport hub.' },
      patrol_recommendation: { type: 'string', nullable: true, example: 'Two-officer foot patrol 18:00–23:00 Fri–Sat.' },
      preventive_actions: { type: 'array', items: { type: 'string' }, example: ['Increase lighting near the taxi park'] },
      data_points_used: { type: 'integer', example: 24 },
      institution: enumOf(INSTITUTIONS, 'Institution the prediction is for.', 'RIB'),
      valid_until: ts('Predictions are valid for 24 hours from the run.'),
      created_at: ts('When the prediction was written.'),
    },
  },

  AIInsight: {
    type: 'object',
    description: 'A narrative insight attached to an analysis run.',
    properties: {
      id: uuid('Insight id.'),
      run_id: uuid('Run that produced it.'),
      institution: enumOf(INSTITUTIONS, 'Institution the insight covers.', 'RIB'),
      insight_type: {
        type: 'string',
        enum: [
          'TREND_SUMMARY', 'ANOMALY_ALERT', 'SEASONAL_PATTERN', 'PATROL_STRATEGY', 'RISK_OVERVIEW',
          'WHO_ANALYSIS', 'WHEN_ANALYSIS', 'WHERE_ANALYSIS', 'HOW_ANALYSIS', 'CRIME_PREDICTIONS',
        ],
        description:
          'The first five are operational insights; the last five make up the ' +
          'WHO/WHEN/WHERE/HOW crime-analysis breakdown.',
        example: 'TREND_SUMMARY',
      },
      title: { type: 'string', example: 'Night-time theft trending up in Nyarugenge' },
      content: { type: 'string', example: 'Theft reports between 18:00 and 23:00 rose 34% over the last 30 days.' },
      priority: enumOf(RISK_LEVELS, 'Insight priority.', 'HIGH'),
      created_at: ts('When it was generated.'),
      expires_at: ts('Insights are cached for 48 hours.'),
    },
  },

  // -- Field reports --------------------------------------------------------
  FieldReport: {
    type: 'object',
    description: 'An incident report filed by an officer in the field.',
    properties: {
      id: uuid('Report id.'),
      agent_id: uuid('Officer who filed it.'),
      agent_name: { type: 'string', nullable: true, example: 'Officer Jean Bosco' },
      agent_badge: { type: 'string', nullable: true, example: 'RNP-PAT-014' },
      agent_institution: enumOf(INSTITUTIONS, 'Filing institution.', 'RNP'),
      title: { type: 'string', example: 'Armed robbery — Kimironko market' },
      category: { type: 'string', example: 'ROBBERY' },
      description: { type: 'string', example: 'Two suspects fled on a motorcycle after threatening a vendor.' },
      priority: enumOf(RISK_LEVELS, 'Incident priority.', 'HIGH'),
      status: { type: 'string', enum: ['OPEN', 'ASSIGNED', 'INVESTIGATING', 'CLOSED', 'PAUSED'], example: 'OPEN' },
      incident_date: ts('When the incident happened.'),
      location_lat: { type: 'number', format: 'double', nullable: true, example: -1.9441 },
      location_lng: { type: 'number', format: 'double', nullable: true, example: 30.0619 },
      location_description: { type: 'string', nullable: true, example: 'Kimironko market, Gasabo' },
      assigned_to: { type: 'array', items: { type: 'string', format: 'uuid' }, description: 'Officers assigned to follow up.' },
      media_urls: { type: 'array', items: { type: 'string', format: 'uri' }, description: 'Uploaded photo/video evidence.' },
      alert_id: uuid('Alert raised from this report, when one was.'),
      created_at: ts('When it was filed.'),
      updated_at: ts('Last modification.'),
    },
  },

  // -- Infrastructure / SIEM / audit ----------------------------------------
  CameraNode: {
    type: 'object',
    description: 'A Raspberry Pi edge camera node feeding the CCTV channel.',
    properties: {
      id: uuid('Node id.'),
      node_id: { type: 'string', description: 'Operator-facing node identifier.', example: 'GTN-BORDER-04' },
      name: { type: 'string', example: 'Gatuna Border — Lane 4' },
      location_name: { type: 'string', nullable: true, example: 'Gatuna Border Post' },
      location_lat: { type: 'number', format: 'double', example: -1.3456 },
      location_lng: { type: 'number', format: 'double', example: 30.1234 },
      institution: enumOf(INSTITUTIONS, 'Institution operating the node.', 'RDF'),
      active: { type: 'boolean', example: true },
      revoked: { type: 'boolean', description: 'True once the node certificate is revoked.', example: false },
      last_heartbeat: ts('Most recent heartbeat. Staleness drives the online/offline badge.'),
      firmware_version: { type: 'string', nullable: true, example: '2.4.1' },
      created_at: ts('When the node was enrolled.'),
    },
  },

  SiemEvent: {
    type: 'object',
    description: 'A security-monitoring event raised by a detection rule.',
    properties: {
      id: uuid('SIEM event id.'),
      rule_name: { type: 'string', example: 'IMPOSSIBLE_TRAVEL' },
      severity: enumOf(ALERT_SEVERITIES, 'Rule severity.', 'HIGH'),
      description: { type: 'string', example: 'Sign-in from Kigali 8 minutes after a sign-in from Nairobi.' },
      auto_action: { type: 'string', nullable: true, description: 'Action the system took automatically.', example: 'SESSION_REVOKED' },
      reviewed: { type: 'boolean', description: 'True once an analyst has triaged it.', example: false },
      created_at: ts('When the rule fired.'),
    },
  },

  AuditEntry: {
    type: 'object',
    description:
      'One append-only audit record. Audit rows are never updated or deleted — ' +
      'a refused access attempt is recorded just as a successful one is.',
    properties: {
      id: uuid('Audit entry id.'),
      event_type: { type: 'string', description: 'What happened.', example: 'CASE_READ_DENIED' },
      action: { type: 'string', enum: ['CREATE', 'READ', 'UPDATE', 'DELETE', 'SUBMIT'], example: 'READ' },
      actor_id: uuid('Officer who acted.'),
      actor_name: { type: 'string', nullable: true, example: 'Investigateur Pascal Habimana' },
      actor_badge: { type: 'string', nullable: true, example: 'RIB-INV-001' },
      actor_role: enumOf(USER_ROLES, 'Role at the time of the action.', 'RIB_INVESTIGATOR'),
      actor_institution: enumOf(INSTITUTIONS, 'Institution at the time of the action.', 'RIB'),
      target_type: { type: 'string', description: 'Kind of record acted on.', example: 'case' },
      target_id: { type: 'string', description: 'Id of the record acted on.', example: 'd0000000-0000-0000-0000-000000000002' },
      justification: { type: 'string', nullable: true, description: 'Required when opening TOP_SECRET material.', example: 'Cross-reference for case RWA-RIB-2026-00017' },
      ip_address: { type: 'string', nullable: true, example: '196.12.34.56' },
      event_timestamp: ts('When the action happened.'),
    },
  },
}

module.exports = {
  schemas,
  enums: {
    INSTITUTIONS, USER_ROLES, CLEARANCE_LEVELS, SOURCE_TAGS,
    SUSPECT_STATUSES, CASE_STATUSES, CUSTODY_STATUSES, ALERT_SEVERITIES, RISK_LEVELS,
  },
}
