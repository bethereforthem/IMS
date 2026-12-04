/**
 * openapi-operations.js â€” per-endpoint documentation for the IMS API.
 *
 * The generator discovers endpoints, permissions, query parameters and status
 * codes by reading `src/app/api/v1/**\/route.ts`. What it cannot read is intent:
 * what an endpoint is *for*, which body fields matter, what a caller gets back.
 * That is what this file supplies.
 *
 * Every entry was written against the handler it documents. Keys are
 * `METHOD /path` exactly as the generator derives them, so a typo or a deleted
 * route shows up as drift when `generate-openapi.js` runs â€” it fails on docs
 * that describe an endpoint that no longer exists.
 *
 * Per operation you may set:
 *   summary       one line, action-first ("Get Case By ID", not "Get Data")
 *   description   markdown: what it does, who may call it, how it behaves
 *   params        { name: 'description' | { description, schema, example } }
 *   body          { description?, required: [], properties: {}, example: {} }
 *   responses     { '200': { description, schema?, example? }, â€¦ }
 *   deprecated    true
 */
const { schemas } = require('./openapi-components')

const ref = name => ({ $ref: `#/components/schemas/${name}` })
const arrayOf = name => ({ type: 'array', items: ref(name) })

/** A list response: `{ <key>: [...], total, page, page_size }`. */
function listOf(key, schemaName, extra = {}) {
  return {
    allOf: [
      { $ref: '#/components/schemas/PaginationMeta' },
      {
        type: 'object',
        properties: {
          [key]: arrayOf(schemaName),
          ...extra,
        },
      },
    ],
  }
}

// Descriptions reused across the many list endpoints that share them.
const PAGING = {
  page: { description: 'Page number, 1-based.', schema: { type: 'integer', minimum: 1, default: 1 }, example: 1 },
  page_size: { description: 'Rows per page. Capped at 200.', schema: { type: 'integer', minimum: 1, maximum: 200, default: 20 }, example: 25 },
  limit: { description: 'Alias of `page_size`, accepted for backwards compatibility.', schema: { type: 'integer', minimum: 1, maximum: 200 }, example: 50 },
  offset: { description: 'Explicit row offset. Overrides the offset derived from `page`.', schema: { type: 'integer', minimum: 0 }, example: 0 },
}

const CLEARANCE_NOTE =
  '\n\n**Clearance scoping.** Records classified above your own clearance are ' +
  'excluded from the result and are not counted in `total`. Requesting one ' +
  'directly by id returns `403`, and the refusal is written to the audit log.'

const operations = {
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // Authentication
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  'POST /auth/login': {
    summary: 'Sign In With Badge Number And Password',
    description:
      'Authenticates an officer and issues an access/refresh token pair.\n\n' +
      '**Public** â€” this is the only way to obtain a token, so it requires none.\n\n' +
      'On success the response carries the officer\'s role, institution and ' +
      'clearance; the client should store `access_token` and send it as ' +
      '`Authorization: Bearer <token>` on every other endpoint.\n\n' +
      'Every attempt, successful or not, is recorded in `login_attempts` with the ' +
      'source IP, user agent and geo lookup, and failures increment a counter that ' +
      'locks the account. A locked account returns `403` and must be released by a ' +
      'security officer.',
    body: {
      description: 'Officer credentials.',
      required: ['badge_number', 'password'],
      properties: {
        badge_number: {
          type: 'string',
          description: 'Service badge number. This is the login identifier â€” not an email address.',
          example: 'RIB-INV-001',
        },
        password: {
          type: 'string',
          format: 'password',
          description: 'Account password.',
          example: 'SecurePassword123',
        },
      },
      example: { badge_number: 'RIB-INV-001', password: 'SecurePassword123' },
    },
    responses: {
      200: { description: 'Authenticated. Token pair issued.', schema: ref('TokenResponse') },
      400: { description: '`badge_number` or `password` missing, or the body is not valid JSON.' },
      401: { description: 'Unknown badge number or wrong password. Deliberately indistinguishable.' },
      403: { description: 'Account is locked or an administrator has locked the institution or the whole system.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /auth/verify-otp': {
    summary: 'Exchange A One-Time Password For Tokens',
    description:
      'Second factor for flows that issue a short-lived session token instead of ' +
      'signing in outright. Exchanges that token plus the emailed OTP for a full ' +
      'access/refresh pair.\n\n**Public** â€” the session token is the credential.\n\n' +
      'The OTP is single-use and expires; a wrong or stale code returns `401`.',
    body: {
      description: 'Session token from the first step, plus the emailed code.',
      required: ['session_token', 'otp'],
      properties: {
        session_token: {
          type: 'string',
          description: 'Short-lived step token issued by the first authentication stage.',
          example: 'eyJhbGciOiJIUzI1NiJ9.eyJzdGVwIjoib3RwX3BlbmRpbmciLCJ1c2VyX2lkIjoiâ€¦',
        },
        otp: {
          type: 'string',
          description: 'One-time password delivered by email.',
          pattern: '^[0-9]{6}$',
          minLength: 6,
          maxLength: 6,
          example: '482913',
        },
      },
      example: { session_token: 'eyJhbGciOiJIUzI1NiJ9â€¦', otp: '482913' },
    },
    responses: {
      200: { description: 'OTP accepted. Token pair issued.', schema: ref('TokenResponse') },
      400: { description: '`session_token` or `otp` missing, or the body is not valid JSON.' },
      401: { description: 'Session token invalid or expired, OTP wrong or already used, or the user no longer exists.' },
      403: { description: 'Account is inactive or locked.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /auth/refresh': {
    summary: 'Refresh Authentication Token',
    description:
      'Exchanges a valid refresh token for a new access/refresh pair, so a client ' +
      'can stay signed in without asking for the password again.\n\n' +
      '**Public** â€” the refresh token is the credential.\n\n' +
      '**Single use.** Refreshing rotates the pair; the old refresh token is ' +
      'consumed. Replaying it returns `401`, which is how token theft is detected. ' +
      'Revoking the session, resetting the password, or an administrator lockdown ' +
      'all invalidate refresh immediately rather than at token expiry.',
    body: {
      description: 'The refresh token issued alongside the current access token.',
      required: ['refresh_token'],
      properties: {
        refresh_token: {
          type: 'string',
          description: 'Refresh token from the most recent sign-in or refresh.',
          example: 'eyJhbGciOiJIUzI1NiJ9.eyJ0eXBlIjoicmVmcmVzaCIsInVzZXJfaWQiOiâ€¦',
        },
      },
      example: { refresh_token: 'eyJhbGciOiJIUzI1NiJ9â€¦' },
    },
    responses: {
      200: { description: 'New token pair issued. The old refresh token is now spent.', schema: ref('TokenResponse') },
      400: { description: '`refresh_token` missing or the body is not valid JSON.' },
      401: { description: 'Token invalid, expired, already used, or the session was revoked.' },
      403: { description: 'Account is inactive, locked, or under an administrator lockdown.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /auth/logout': {
    summary: 'Sign Out And Revoke The Current Session',
    description:
      'Revokes the session behind the caller\'s token so neither it nor its refresh ' +
      'token can be used again.\n\n**Requires authentication**, no specific permission.\n\n' +
      'Revocation takes effect within seconds on every endpoint, not at token ' +
      'expiry â€” `withAuth` re-checks session state on each request.',
    responses: {
      200: {
        description: 'Session revoked.',
        schema: { type: 'object', properties: { message: { type: 'string', example: 'Logged out' } } },
      },
      401: { description: 'Missing, invalid or expired token.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // Suspects
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  'GET /suspects': {
    summary: 'Search And List Suspects',
    description:
      'Returns a paged list of suspects, filtered and searched in the database.\n\n' +
      '`name` searches full name, IMS reference and aliases at once, so one box ' +
      'covers all three.' + CLEARANCE_NOTE,
    params: {
      name: { description: 'Free-text search across full name, IMS reference and aliases. Case-insensitive, partial match.', example: 'Deo' },
      status: { description: 'Filter by legal status.', schema: { type: 'string', enum: schemas.Suspect.properties.status.enum }, example: 'WANTED' },
      clearance_level: { description: 'Filter to one classification. Cannot widen access beyond your own clearance.', schema: { type: 'string', enum: schemas.Suspect.properties.clearance_required.enum }, example: 'CONFIDENTIAL' },
      institution: { description: 'Filter by owning institution.', schema: { type: 'string', enum: schemas.Suspect.properties.institution_classification.enum }, example: 'RIB' },
      ...PAGING,
    },
    responses: {
      200: { description: 'Matching suspects.', schema: listOf('suspects', 'Suspect') },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `suspects:read`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /suspects': {
    summary: 'Create New Suspect Record',
    description:
      'Registers a new person of interest and returns the stored record, including ' +
      'the generated `ims_reference`.\n\n' +
      'Address chains (`birthplace`, `residence`, `domicile`) are re-validated ' +
      'server-side against the official Rwandan administrative dataset â€” sector, ' +
      'cell and village names repeat across the country, so a chain is only ' +
      'trustworthy once each level has been checked against its parent. A mismatch ' +
      'returns `400` naming the offending level.',
    body: {
      description: 'The new suspect. Only names and owning institution are mandatory.',
      required: ['first_name', 'last_name', 'owning_institution'],
      properties: {
        first_name: { type: 'string', minLength: 1, description: 'Given name.', example: 'Deo' },
        last_name: { type: 'string', minLength: 1, description: 'Family name.', example: 'Sibomana' },
        owning_institution: { type: 'string', enum: schemas.Suspect.properties.institution_classification.enum, description: 'Institution that owns and is accountable for this record.', example: 'RIB' },
        status: { type: 'string', enum: schemas.Suspect.properties.status.enum, default: 'ACTIVE', description: 'Initial legal status.', example: 'WANTED' },
        threat_level: { type: 'integer', minimum: 1, maximum: 5, description: 'Assessed threat, 1 (minimal) to 5 (critical).', example: 4 },
        clearance_level: { type: 'string', enum: schemas.Suspect.properties.clearance_required.enum, default: 'CONFIDENTIAL', description: 'Classification required to read the record.', example: 'CONFIDENTIAL' },
        nationality: { type: 'string', description: 'ISO 3166 alpha-3 code or country name.', example: 'RWA' },
        date_of_birth: { type: 'string', format: 'date', example: '1988-04-12' },
        distinguishing_marks: { type: 'string', description: 'Scars, tattoos, other identifying features.', example: 'Tattoo, right shoulder' },
        known_associates: { type: 'array', items: { type: 'string' }, description: 'Names of known associates.', example: ['Jean Bosco'] },
        notes: { type: 'string', description: 'Free-text intelligence notes.', example: 'Linked to SACCO fraud network.' },
        birthplace: { type: 'object', description: 'Administrative chain of the birthplace.', additionalProperties: { type: 'string' }, example: { province: 'Northern Province', district: 'Musanze', sector: 'Muhoza' } },
        residence: { type: 'object', description: 'Current residence chain.', additionalProperties: { type: 'string' }, example: { province: 'Kigali City', district: 'Nyarugenge', sector: 'Nyamirambo' } },
        domicile: { type: 'object', description: 'Permanent/family home chain.', additionalProperties: { type: 'string' }, example: { province: 'Northern Province', district: 'Musanze', sector: 'Muhoza' } },
      },
      example: {
        first_name: 'Deo', last_name: 'Sibomana', owning_institution: 'RIB',
        status: 'WANTED', threat_level: 4, clearance_level: 'CONFIDENTIAL', nationality: 'RWA',
        date_of_birth: '1988-04-12',
        residence: { province: 'Kigali City', district: 'Nyarugenge', sector: 'Nyamirambo' },
      },
    },
    responses: {
      201: { description: 'Suspect created.', schema: ref('Suspect') },
      400: { description: 'Required field missing, or an address chain failed dataset validation.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `suspects:write`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /suspects/{id}': {
    summary: 'Get Suspect By ID With Full Relationship View',
    description:
      'Returns one suspect together with everything linked to them: cases, ' +
      'warrants, custody history and community reports. This is the 360Â° view.\n\n' +
      '**Clearance gate.** A record classified above your clearance returns `403` ' +
      'and the refusal is audited as `SUSPECT_READ_DENIED`.\n\n' +
      '**TOP_SECRET records** additionally require a `justification` of at least ' +
      '10 characters unless your role holds `suspects:classify`. The justification ' +
      'is written to the audit trail alongside the read.\n\n' +
      'Every successful read is logged as `SUSPECT_READ`.',
    params: {
      justification: { description: 'Why you are opening this record. Required (min. 10 characters) for TOP_SECRET records unless you hold `suspects:classify`.', example: 'Cross-reference for case RWA-RIB-2026-00017' },
    },
    responses: {
      200: { description: 'The suspect with linked cases, warrants, custody records and community reports.', schema: ref('SuspectDetail') },
      400: { description: 'Suspect id missing from the path.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Record is classified above your clearance, or a justification is required and was not supplied.' },
      404: { description: 'No suspect with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'PATCH /suspects/{id}': {
    summary: 'Update Suspect Record',
    description:
      'Updates an existing suspect. Send only the fields you are changing â€” ' +
      'omitted fields are left untouched.\n\nThe change is written to the audit ' +
      'trail with both the before and after state.',
    body: {
      description: 'Fields to change. All optional.',
      properties: {
        status: { type: 'string', enum: schemas.Suspect.properties.status.enum, example: 'IN_CUSTODY' },
        threat_level: { type: 'integer', minimum: 1, maximum: 5, example: 5 },
        clearance_level: { type: 'string', enum: schemas.Suspect.properties.clearance_required.enum, example: 'SECRET' },
        nationality: { type: 'string', example: 'RWA' },
        physical_description: { type: 'string', example: 'Approx. 178cm, scar on left forearm' },
        distinguishing_marks: { type: 'string', example: 'Tattoo, right shoulder' },
        known_associates: { type: 'array', items: { type: 'string' }, example: ['Jean Bosco'] },
        notes: { type: 'string', example: 'Reclassified after custody intake.' },
      },
      example: { status: 'IN_CUSTODY', threat_level: 5, notes: 'Detained at Mageragere Prison.' },
    },
    responses: {
      200: { description: 'Updated suspect.', schema: ref('Suspect') },
      400: { description: 'Suspect id missing, or no updatable fields in the body.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `suspects:write`, or the record is above your clearance.' },
      404: { description: 'No suspect with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'DELETE /suspects/{id}': {
    summary: 'Archive Suspect Record',
    description:
      'Soft-deletes a suspect. The row is retained for the audit trail and for ' +
      'referential integrity with cases, warrants and custody records â€” nothing is ' +
      'physically removed.',
    responses: {
      200: {
        description: 'Suspect archived.',
        schema: { type: 'object', properties: { archived: { type: 'boolean', example: true }, id: { type: 'string', format: 'uuid' } } },
      },
      400: { description: 'Suspect id missing from the path.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `suspects:write`, or the record is above your clearance.' },
      404: { description: 'No suspect with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /suspects/{id}/warrants': {
    summary: 'List Warrants Issued Against A Suspect',
    description: 'Returns every warrant recorded against this suspect, active and historical.',
    responses: {
      200: { description: 'Warrants for the suspect.', schema: listOf('warrants', 'Warrant') },
      400: { description: 'Suspect id missing from the path.' },
      401: { description: 'Missing, invalid or expired token.' },
      404: { description: 'No suspect with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /suspects/{id}/warrants': {
    summary: 'Issue A Warrant Against A Suspect',
    description:
      'Records a new judicial warrant for this suspect. The suspect must exist; ' +
      'the warrant is created active and can be withdrawn later via the warrants ' +
      'endpoints.',
    body: {
      description: 'Warrant details.',
      required: ['charges'],
      properties: {
        charges: { type: 'string', minLength: 1, description: 'Charges the warrant covers.', example: 'Aggravated fraud, criminal conspiracy' },
        warrant_type: { type: 'string', description: 'Kind of warrant.', example: 'ARREST' },
        issued_by_court: { type: 'string', example: 'Kigali High Court' },
        case_reference: { type: 'string', description: 'Case this warrant belongs to.', example: 'RWA-RIB-2026-00017' },
        priority: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'], description: 'Execution priority.', example: 'HIGH' },
        expires_at: { type: 'string', format: 'date-time', description: 'When the warrant lapses. Omit for open-ended.', example: '2027-01-31T00:00:00.000Z' },
        notes: { type: 'string', example: 'Subject believed to be in Musanze.' },
      },
      example: { charges: 'Aggravated fraud, criminal conspiracy', warrant_type: 'ARREST', issued_by_court: 'Kigali High Court', priority: 'HIGH' },
    },
    responses: {
      201: { description: 'Warrant issued.', schema: ref('Warrant') },
      400: { description: '`charges` missing, or the suspect id is absent from the path.' },
      401: { description: 'Missing, invalid or expired token.' },
      404: { description: 'No suspect with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // Cases
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  'GET /cases': {
    summary: 'Search And List Investigation Cases',
    description:
      'Returns a paged list of cases.\n\n' +
      '**Two scoping rules apply on top of your filters.** Cases classified above ' +
      'your clearance are excluded. And unless you belong to NISS or RNP â€” which ' +
      'have cross-institution visibility â€” you only see cases led by your own ' +
      'institution.\n\n' +
      '**"My Cases".** Pass `lead_officer_id=me` to get only the cases you lead. ' +
      'The literal string `me` resolves to your user id from the token, so the ' +
      'filter cannot be pointed at another officer\'s caseload from the client.',
    params: {
      q: { description: 'Free-text search across title, case reference and summary.', example: 'SACCO' },
      status: { description: 'Case status. Accepts a comma-separated set, e.g. `OPEN,UNDER_INVESTIGATION`.', example: 'OPEN,UNDER_INVESTIGATION' },
      category: { description: 'Filter by case category.', example: 'FINANCIAL_CRIME' },
      clearance_level: { description: 'Filter to one classification. Cannot widen access beyond your own clearance.', schema: { type: 'string', enum: schemas.Case.properties.clearance_level.enum }, example: 'SECRET' },
      institution: { description: 'Filter by leading institution. Only meaningful for NISS and RNP callers.', schema: { type: 'string', enum: schemas.Case.properties.lead_institution.enum }, example: 'RIB' },
      lead_officer_id: { description: 'Officer leading the case. Pass `me` for your own caseload â€” it is resolved from your token.', example: 'me' },
      sort: { description: 'Sort column. Anything unrecognised falls back to `created_at`.', schema: { type: 'string', enum: ['created_at', 'updated_at', 'incident_date', 'title', 'status', 'case_reference'], default: 'created_at' }, example: 'created_at' },
      order: { description: 'Sort direction.', schema: { type: 'string', enum: ['asc', 'desc'], default: 'desc' }, example: 'desc' },
      ...PAGING,
    },
    responses: {
      200: { description: 'Matching cases.', schema: listOf('cases', 'Case') },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `cases:read`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /cases': {
    summary: 'Open A New Investigation Case',
    description:
      'Opens a case and returns it, including the generated `case_reference` in ' +
      'the form `RWA-<INSTITUTION>-<YEAR>-<SEQ>`.\n\n' +
      'The reference is allocated in application code rather than by a database ' +
      'trigger; on the rare collision the server retries with a timestamp suffix, ' +
      'so a duplicate reference is never returned.',
    body: {
      description: 'The new case.',
      required: ['title', 'lead_institution'],
      properties: {
        title: { type: 'string', minLength: 1, description: 'Short case title.', example: 'SACCO fraud â€” Musanze' },
        lead_institution: { type: 'string', enum: schemas.Case.properties.lead_institution.enum, description: 'Institution taking the lead.', example: 'RIB' },
        category: { type: 'string', default: 'OTHER', description: 'Case category.', example: 'FINANCIAL_CRIME' },
        status: { type: 'string', enum: schemas.Case.properties.status.enum, default: 'OPEN', description: 'Initial status.', example: 'OPEN' },
        clearance_level: { type: 'string', enum: schemas.Case.properties.clearance_level.enum, default: 'CONFIDENTIAL', description: 'Classification of the case file.', example: 'SECRET' },
        summary: { type: 'string', description: 'Longer description of the case.', example: 'Misappropriation of SACCO funds across three districts.' },
        incident_date: { type: 'string', format: 'date', description: 'When the incident occurred.', example: '2026-06-14' },
        location_name: { type: 'string', example: 'Musanze District' },
      },
      example: {
        title: 'SACCO fraud â€” Musanze', lead_institution: 'RIB', category: 'FINANCIAL_CRIME',
        status: 'OPEN', clearance_level: 'SECRET',
        summary: 'Misappropriation of SACCO funds across three districts.',
        incident_date: '2026-06-14', location_name: 'Musanze District',
      },
    },
    responses: {
      201: { description: 'Case opened.', schema: ref('Case') },
      400: { description: '`title` or `lead_institution` missing.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `cases:write`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /cases/{id}': {
    summary: 'Get Case By ID With Linked Suspects',
    description:
      'Returns one case together with the suspects linked to it.\n\n' +
      '**Access gate.** The case must be at or below your clearance, and â€” unless ' +
      'you are NISS or RNP â€” led by your own institution. A refusal returns `403` ' +
      'and is audited as `CASE_READ_DENIED`. Every successful read is audited as ' +
      '`CASE_READ`.',
    responses: {
      200: { description: 'The case with its suspect roster.', schema: ref('CaseDetail') },
      400: { description: 'Case id missing from the path.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Case is above your clearance or belongs to another institution.' },
      404: { description: 'No case with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'PATCH /cases/{id}': {
    summary: 'Update Case Details',
    description:
      'Updates a case. Send only the fields you are changing.\n\n' +
      '**Reclassification is constrained.** You cannot raise `clearance_level` ' +
      'above your own clearance (unless you hold `suspects:classify`), because ' +
      'that would hide the case from you; and you cannot lower it to widen who can ' +
      'read a sensitive file. You cannot reassign `lead_institution` away from your ' +
      'own institution unless you are NISS or RNP.\n\n' +
      'Before and after state are both written to the audit trail.',
    body: {
      description: 'Fields to change. All optional.',
      properties: {
        title: { type: 'string', example: 'SACCO fraud â€” Musanze and Burera' },
        category: { type: 'string', example: 'FINANCIAL_CRIME' },
        status: { type: 'string', enum: schemas.Case.properties.status.enum, example: 'UNDER_INVESTIGATION' },
        clearance_level: { type: 'string', enum: schemas.Case.properties.clearance_level.enum, description: 'Cannot exceed your own clearance.', example: 'SECRET' },
        lead_institution: { type: 'string', enum: schemas.Case.properties.lead_institution.enum, description: 'Only NISS and RNP may move a case to another institution.', example: 'RIB' },
        lead_officer_id: { type: 'string', format: 'uuid', description: 'Officer who leads the case â€” drives "My Cases".', example: 'a0000003-0000-0000-0000-000000000001' },
        summary: { type: 'string', example: 'Widened to a second district after new evidence.' },
        incident_date: { type: 'string', format: 'date', example: '2026-06-14' },
        location_name: { type: 'string', example: 'Musanze District' },
      },
      example: { status: 'UNDER_INVESTIGATION', summary: 'Widened to a second district after new evidence.' },
    },
    responses: {
      200: { description: 'Updated case.', schema: ref('Case') },
      400: { description: 'Case id missing, or `clearance_level` is not one of the four valid values.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Case is above your clearance or another institution\'s; or you tried to classify above your clearance or reassign the institution.' },
      404: { description: 'No case with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'DELETE /cases/{id}': {
    summary: 'Archive Case',
    description:
      'Soft-deletes a case by setting its status to `ARCHIVED`. Nothing is removed ' +
      'from the database â€” the case, its report and its suspect links all remain ' +
      'for the audit trail.',
    responses: {
      200: {
        description: 'Case archived.',
        schema: { type: 'object', properties: { archived: { type: 'boolean', example: true }, id: { type: 'string', format: 'uuid' } } },
      },
      400: { description: 'Case id missing from the path.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Case is above your clearance or belongs to another institution.' },
      404: { description: 'No case with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /cases/{id}/report': {
    summary: 'Get Investigation Report For A Case',
    description:
      'Returns the detailed investigation report attached to a case â€” victims, ' +
      'suspects, witnesses, crime scene and their home addresses.\n\n' +
      '**This is the most sensitive payload in the system.** It is gated by the ' +
      'same clearance and institution rules as the parent case, and a refusal is ' +
      'audited as `REPORT_READ_DENIED`.\n\n' +
      'Returns `null` (with status `200`) when the case has no report yet â€” that is ' +
      'a normal state, not an error.',
    responses: {
      200: { description: 'The report, or `null` if none has been started.', schema: { oneOf: [ref('InvestigationReport'), { type: 'null' }] } },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Parent case is above your clearance or belongs to another institution.' },
      404: { description: 'No case with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'PUT /cases/{id}/report': {
    summary: 'Save Or Submit Investigation Report',
    description:
      'Creates or replaces the investigation report for a case. Same access gate ' +
      'as the parent case; a refusal is audited as `REPORT_WRITE_DENIED`.\n\n' +
      '**Draft vs submission.** Omit `status` (or send `DRAFT`) to save a draft. ' +
      'Send `status: "SUBMITTED"` to file it, which records who submitted it and ' +
      'when.\n\n' +
      '**Address validation.** Administrative chains are checked against the ' +
      'official Rwandan dataset. On a draft save only the chains you actually ' +
      'changed are validated, so an existing report can always be edited; on ' +
      'submission the whole payload is validated, so a report cannot be filed with ' +
      'a bad chain. A failure returns `400` listing every offending address.',
    body: {
      description: 'The report body, and optionally the status to move it to.',
      required: ['report_data'],
      properties: {
        report_data: {
          type: 'object',
          description: 'Full report content. Recognised keys carry administrative chains that are validated server-side.',
          additionalProperties: true,
          example: {
            crime_info: { province: 'Northern Province', district: 'Musanze', sector: 'Muhoza', cell: 'Amahoro', village: 'Umurava', exact_scene: 'Musanze District SACCO offices', date_of_crime: '2026-06-14', time_of_crime: '07:07' },
            victims: [{ full_name: 'Marie Uwase', province: 'Northern Province', district: 'Musanze', sector: 'Muhoza' }],
            suspects: [{ full_name: 'Deo Sibomana', province: 'Kigali City', district: 'Nyarugenge', sector: 'Nyamirambo' }],
            witnesses: [],
          },
        },
        status: {
          type: 'string',
          enum: ['DRAFT', 'SUBMITTED'],
          description: 'Omit to leave the status unchanged. `SUBMITTED` files the report and triggers full address validation.',
          example: 'DRAFT',
        },
      },
      example: {
        report_data: {
          crime_info: { province: 'Northern Province', district: 'Musanze', sector: 'Muhoza', exact_scene: 'Musanze District SACCO offices' },
          victims: [], suspects: [], witnesses: [],
        },
        status: 'DRAFT',
      },
    },
    responses: {
      200: { description: 'Report saved or submitted.', schema: ref('InvestigationReport') },
      400: { description: '`report_data` missing, or an address chain you changed failed dataset validation.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `cases:write`, or the parent case is above your clearance or another institution\'s.' },
      404: { description: 'No case with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /cases/{id}/suspects': {
    summary: 'Link A Suspect To A Case',
    description:
      'Attaches an existing suspect to a case, optionally recording their role in ' +
      'it. Same access gate as the case itself.\n\n' +
      '**Idempotent.** Linking a suspect who is already attached returns `200` with ' +
      'a message rather than an error, so a retry is safe.',
    body: {
      description: 'The suspect to attach.',
      required: ['suspect_id'],
      properties: {
        suspect_id: { type: 'string', format: 'uuid', description: 'Suspect to link. Must already exist.', example: 'b0000000-0000-0000-0000-000000000002' },
        role: { type: 'string', description: 'This suspect\'s role in the case.', example: 'PRINCIPAL' },
      },
      example: { suspect_id: 'b0000000-0000-0000-0000-000000000002', role: 'PRINCIPAL' },
    },
    responses: {
      201: { description: 'Suspect linked.', schema: { type: 'object', properties: { message: { type: 'string', example: 'Suspect linked to case' } } } },
      200: { description: 'Suspect was already linked â€” nothing changed.', schema: { type: 'object', properties: { message: { type: 'string', example: 'Suspect already linked to case' } } } },
      400: { description: 'Case id or `suspect_id` missing.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `cases:write`, or the case is above your clearance or another institution\'s.' },
      404: { description: 'No case, or no suspect, with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'DELETE /cases/{id}/suspects': {
    summary: 'Unlink A Suspect From A Case',
    description:
      'Detaches a suspect from a case. The suspect record itself is untouched â€” ' +
      'only the link is removed. Same access gate as the case.',
    body: {
      description: 'The suspect to detach.',
      required: ['suspect_id'],
      properties: {
        suspect_id: { type: 'string', format: 'uuid', description: 'Suspect to unlink.', example: 'b0000000-0000-0000-0000-000000000002' },
      },
      example: { suspect_id: 'b0000000-0000-0000-0000-000000000002' },
    },
    responses: {
      200: { description: 'Suspect unlinked.', schema: { type: 'object', properties: { message: { type: 'string', example: 'Suspect removed from case' } } } },
      400: { description: 'Case id or `suspect_id` missing.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `cases:write`, or the case is above your clearance or another institution\'s.' },
      404: { description: 'No case with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // Intelligence
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  'GET /intelligence/events': {
    summary: 'Search And List Intelligence Events',
    description:
      'The central intelligence feed â€” every observation from the eight source ' +
      'channels (CCTV, face scan, NID scan, Interpol feed, officer report and so ' +
      'on), newest first.\n\n' +
      'Ordered by `event_timestamp`, which the API also exposes as `created_at`.' +
      CLEARANCE_NOTE,
    params: {
      q: { description: 'Search by subject name or IMS reference. Only matches events that have a linked suspect.', example: 'Alexis' },
      source_tag: { description: 'Filter to one intelligence channel.', schema: { type: 'string', enum: schemas.IntelligenceEvent.properties.source_tag.enum }, example: 'NID_SCAN' },
      criminal_record_found: { description: 'Only events that did (`true`) or did not (`false`) match a criminal record.', schema: { type: 'boolean' }, example: true },
      alert_generated: { description: 'Only events that raised (`true`) or did not raise (`false`) an alert.', schema: { type: 'boolean' }, example: true },
      has_location: { description: 'Set `true` to return only events carrying GPS coordinates.', schema: { type: 'boolean' }, example: true },
      since: { description: 'Only events at or after this timestamp (ISO 8601).', schema: { type: 'string', format: 'date-time' }, example: '2026-08-01T00:00:00.000Z' },
      officer_id: { description: 'Filter to events recorded by one officer.', schema: { type: 'string', format: 'uuid' } },
      suspect_id: { description: 'Filter to events about one suspect.', schema: { type: 'string', format: 'uuid' } },
      institution: { description: 'Filter by recording institution.', schema: { type: 'string', enum: schemas.IntelligenceEvent.properties.institution.enum }, example: 'RNP' },
      sort: { description: 'Sort column. Anything unrecognised falls back to `event_timestamp`.', schema: { type: 'string', enum: ['event_timestamp', 'created_at', 'confidence'], default: 'event_timestamp' } },
      order: { description: 'Sort direction.', schema: { type: 'string', enum: ['asc', 'desc'], default: 'desc' }, example: 'desc' },
      ...PAGING,
    },
    responses: {
      200: { description: 'Matching events, newest first by default.', schema: listOf('events', 'IntelligenceEvent') },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `source_attribution:read`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /intelligence/events': {
    summary: 'Record A New Intelligence Event',
    description:
      'Writes an observation into the central intelligence feed.\n\n' +
      '**Requires `intel:events:write`** â€” a write permission, held by ' +
      'investigative and command roles. Read-only analyst roles can see the feed ' +
      'but cannot add to it.\n\n' +
      '**Automatic alerting.** If `criminal_record_found` is true and the source is ' +
      '`NID_SCAN` or `FACE_SCAN`, the server raises a CRITICAL broadcast alert and ' +
      'flips `alert_generated` on the event.',
    body: {
      description: 'The observation. Only `source_tag` is mandatory.',
      required: ['source_tag'],
      properties: {
        source_tag: { type: 'string', enum: schemas.IntelligenceEvent.properties.source_tag.enum, description: 'Channel the observation came from.', example: 'NID_SCAN' },
        suspect_id: { type: 'string', format: 'uuid', description: 'Suspect identified, when one was.', example: 'b0000000-0000-0000-0000-000000000001' },
        criminal_record_found: { type: 'boolean', default: false, description: 'True when the check matched a criminal record. With NID_SCAN or FACE_SCAN this raises a CRITICAL alert.', example: true },
        confidence: { type: 'number', format: 'float', minimum: 0, maximum: 1, description: 'Match confidence, 0â€“1.', example: 0.94 },
        location_lat: { type: 'number', format: 'double', minimum: -90, maximum: 90, example: -1.9441 },
        location_lng: { type: 'number', format: 'double', minimum: -180, maximum: 180, example: 30.0619 },
        location_description: { type: 'string', example: 'Nyabugogo Checkpoint' },
        camera_node_id: { type: 'string', description: 'Edge node that produced a CCTV observation.', example: 'GTN-BORDER-04' },
        source_device_id: { type: 'string', description: 'Device fingerprint of the reporting handset or reader.', example: 'PI-4B-0231' },
        notes: { type: 'string', example: 'Officer GPS captured at scan time.' },
      },
      example: {
        source_tag: 'NID_SCAN', suspect_id: 'b0000000-0000-0000-0000-000000000001',
        criminal_record_found: true, confidence: 0.94,
        location_lat: -1.9441, location_lng: 30.0619, location_description: 'Nyabugogo Checkpoint',
      },
    },
    responses: {
      201: { description: 'Event recorded. An alert may have been raised as a side effect.', schema: ref('IntelligenceEvent') },
      400: { description: '`source_tag` missing.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `intel:events:write`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /intelligence/events/{id}': {
    summary: 'Get Intelligence Event By ID',
    description: 'Returns one intelligence event with its joined suspect details.',
    responses: {
      200: { description: 'The event.', schema: ref('IntelligenceEvent') },
      400: { description: 'Event id missing from the path.' },
      401: { description: 'Missing, invalid or expired token.' },
      404: { description: 'No event with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'PATCH /intelligence/events/{id}': {
    summary: 'Update Intelligence Event',
    description: 'Amends a recorded observation â€” typically to correct a classification or add notes after review.',
    body: {
      description: 'Fields to change. All optional.',
      properties: {
        criminal_record_found: { type: 'boolean', example: true },
        confidence: { type: 'number', format: 'float', minimum: 0, maximum: 1, example: 0.88 },
        location_description: { type: 'string', example: 'Nyabugogo Checkpoint, lane 2' },
        notes: { type: 'string', example: 'Confirmed by supervising officer.' },
      },
      example: { notes: 'Confirmed by supervising officer.', confidence: 0.88 },
    },
    responses: {
      200: { description: 'Updated event.', schema: ref('IntelligenceEvent') },
      400: { description: 'Event id missing, or no updatable fields supplied.' },
      401: { description: 'Missing, invalid or expired token.' },
      404: { description: 'No event with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'DELETE /intelligence/events/{id}': {
    summary: 'Delete Intelligence Event',
    description:
      'Removes an intelligence event. Use sparingly â€” the audit trail retains the ' +
      'deletion, and downstream alerts already raised from the event are not ' +
      'withdrawn automatically.',
    responses: {
      200: { description: 'Event deleted.', schema: { type: 'object', properties: { deleted: { type: 'boolean', example: true }, id: { type: 'string', format: 'uuid' } } } },
      400: { description: 'Event id missing from the path.' },
      401: { description: 'Missing, invalid or expired token.' },
      404: { description: 'No event with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // Alerts
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  'GET /alerts': {
    summary: 'List Alerts For Your Institution',
    description:
      'Returns dispatched alerts, newest first.\n\n' +
      '**Institution scoping.** Unless you are NISS â€” which sees everything â€” you ' +
      'receive alerts targeted at your own institution plus broadcasts (those with ' +
      '`target_institutions: null`).',
    params: {
      severity: { description: 'Filter to one severity.', schema: { type: 'string', enum: schemas.Alert.properties.severity.enum }, example: 'CRITICAL' },
      is_read: { description: 'Only acknowledged (`true`) or unacknowledged (`false`) alerts.', schema: { type: 'boolean' }, example: false },
      requires_action: { description: 'Only alerts that do (`true`) or do not (`false`) demand a response.', schema: { type: 'boolean' }, example: true },
      ...PAGING,
    },
    responses: {
      200: {
        // This endpoint predates the shared paging envelope and returns only
        // `alerts` and `total` â€” it honours `limit`/`offset` but does not echo
        // `page`/`page_size` the way the newer list endpoints do. Documented as
        // it actually behaves rather than as the others do.
        description: 'Matching alerts. Note this endpoint returns only `alerts` and `total` â€” it does not echo `page`/`page_size`.',
        schema: {
          type: 'object',
          properties: {
            alerts: { type: 'array', items: { $ref: '#/components/schemas/Alert' } },
            total: { type: 'integer', description: 'Alerts matching the filters, after institution scoping.', example: 48 },
          },
        },
      },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `alerts:read`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'PATCH /alerts/{id}/read': {
    summary: 'Acknowledge An Alert',
    description:
      'Marks an alert as read, recording **who** acknowledged it and **when**, and ' +
      'writing an `ALERT_ACKNOWLEDGED` entry to the audit trail.\n\n' +
      '**One-way.** There is no "mark unread" â€” acknowledgement is a fact about ' +
      'who saw the alert, not a display preference.',
    responses: {
      200: { description: 'Alert acknowledged.', schema: { type: 'object', properties: { message: { type: 'string', example: 'Alert marked as read' } } } },
      400: { description: 'Alert id missing from the path.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `alerts:read`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /alerts/{id}/share': {
    summary: 'Forward An Alert To Another Institution',
    description:
      'Copies an alert to another institution with added handling instructions. ' +
      'The forwarded copy keeps the original severity, source and subject, and its ' +
      'title is prefixed `[FWD:<your institution>]`.\n\n' +
      'Forwarding moves intelligence across an institutional boundary, so it is ' +
      'recorded in the audit trail.',
    body: {
      description: 'Where to send it and why.',
      required: ['target_institution', 'instructions'],
      properties: {
        target_institution: { type: 'string', enum: schemas.Alert.properties.target_institutions.items.enum, description: 'Institution to forward to.', example: 'RNP' },
        instructions: { type: 'string', minLength: 1, description: 'Handling instructions appended to the forwarded message.', example: 'Please deploy a patrol to the last known location and confirm sighting.' },
      },
      example: { target_institution: 'RNP', instructions: 'Please deploy a patrol to the last known location and confirm sighting.' },
    },
    responses: {
      200: {
        description: 'Alert forwarded.',
        schema: { type: 'object', properties: { shared_alert_id: { type: 'string', format: 'uuid' }, target: { type: 'string', example: 'RNP' } } },
      },
      400: { description: '`target_institution` or `instructions` missing.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'You may not forward this alert.' },
      404: { description: 'No alert with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // Corrections (RCS)
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  'GET /corrections': {
    summary: 'Search And List Custody Records',
    description:
      'Returns custody records held by the Rwanda Correctional Service, joined with ' +
      'the suspect\'s name and IMS reference.\n\n' +
      'Pass a comma-separated `custody_status` such as `PRE_TRIAL,SENTENCED` to get ' +
      'everyone currently inside in a single request.',
    params: {
      q: { description: 'Search by inmate name or IMS reference.', example: 'Deo' },
      custody_status: { description: 'One status, or a comma-separated set (e.g. `PRE_TRIAL,SENTENCED` for the live population).', example: 'PRE_TRIAL,SENTENCED' },
      facility_name: { description: 'Partial, case-insensitive facility match.', example: 'Mageragere' },
      threat_level: { description: 'Exact threat level, 1â€“5.', schema: { type: 'integer', minimum: 1, maximum: 5 }, example: 4 },
      sort: { description: 'Sort column. Anything unrecognised falls back to `created_at`.', schema: { type: 'string', enum: ['created_at', 'intake_date', 'next_review', 'threat_level', 'facility_name', 'custody_status', 'sentence_years', 'release_date'], default: 'created_at' }, example: 'intake_date' },
      order: { description: 'Sort direction.', schema: { type: 'string', enum: ['asc', 'desc'], default: 'desc' }, example: 'desc' },
      ...PAGING,
    },
    responses: {
      200: { description: 'Matching custody records.', schema: listOf('records', 'CorrectionsRecord') },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `corrections:read`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /corrections': {
    summary: 'Record An Inmate Intake',
    description:
      'Creates a custody record for an existing suspect.\n\n' +
      '**Schema tolerance.** Personal-information and court-conclusion columns are ' +
      'added by a migration that may not have been applied yet. The server writes ' +
      'the fields the database actually has and returns the rest in ' +
      '`unsupported_fields`, so nothing is silently dropped. If that array is ' +
      'present, run the outstanding migration.',
    body: {
      description: 'The intake. `suspect_id` and `facility_name` are mandatory.',
      required: ['suspect_id', 'facility_name'],
      properties: {
        suspect_id: { type: 'string', format: 'uuid', description: 'Person being taken into custody. Must already exist.', example: 'b0000000-0000-0000-0000-000000000002' },
        facility_name: { type: 'string', minLength: 1, description: 'Holding facility. Free text â€” see `GET /corrections/stats` for names already in use.', example: 'Mageragere Prison' },
        cell_block: { type: 'string', example: 'B-3' },
        custody_status: { type: 'string', enum: schemas.CorrectionsRecord.properties.custody_status.enum, default: 'PRE_TRIAL', example: 'PRE_TRIAL' },
        intake_date: { type: 'string', format: 'date-time', description: 'Defaults to now if omitted.', example: '2026-08-07T08:30:00.000Z' },
        sentence_years: { type: 'integer', minimum: 0, description: 'Used with `intake_date` to compute `sentence_end`.', example: 5 },
        court_name: { type: 'string', example: 'Tribunal de Grande Instance de Musanze' },
        offense_description: { type: 'string', example: 'Financial fraud â€” misappropriation of SACCO funds.' },
        next_review: { type: 'string', format: 'date', example: '2026-09-15' },
        threat_level: { type: 'integer', minimum: 1, maximum: 5, example: 3 },
        residence: { type: 'object', description: 'Residential administrative chain, re-validated server-side.', additionalProperties: { type: 'string' } },
        domicile: { type: 'object', description: 'Domicile administrative chain, re-validated server-side.', additionalProperties: { type: 'string' } },
      },
      example: {
        suspect_id: 'b0000000-0000-0000-0000-000000000002',
        facility_name: 'Mageragere Prison', cell_block: 'B-3',
        custody_status: 'PRE_TRIAL', intake_date: '2026-08-07T08:30:00.000Z',
        threat_level: 3, next_review: '2026-09-15',
        offense_description: 'Financial fraud â€” misappropriation of SACCO funds.',
      },
    },
    responses: {
      201: {
        description: 'Custody record created. `unsupported_fields` appears only when a migration is outstanding.',
        schema: {
          allOf: [
            ref('CorrectionsRecord'),
            { type: 'object', properties: {
              unsupported_fields: { type: 'array', items: { type: 'string' }, description: 'Fields this database cannot store yet.', example: ['father_name'] },
              warning: { type: 'string', description: 'Which migration to run.' },
            } },
          ],
        },
      },
      400: { description: '`suspect_id` or `facility_name` missing, or an address chain failed dataset validation.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `corrections:write`.' },
      404: { description: 'No suspect with that `suspect_id`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /corrections/{id}': {
    summary: 'Get Custody Record By ID',
    description: 'Returns one custody record with the linked suspect\'s identity fields.',
    responses: {
      200: { description: 'The custody record.', schema: ref('CorrectionsRecord') },
      400: { description: 'Record id missing from the path.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `corrections:read`.' },
      404: { description: 'No custody record with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'PATCH /corrections/{id}': {
    summary: 'Update Custody Record',
    description:
      'Updates a custody record. Send only the fields you are changing.\n\n' +
      '**Status changes have side effects.** Moving to `ESCAPED` stamps the escape ' +
      'time and raises a CRITICAL alert to RCS, RNP, NISS and RDF, returning its id ' +
      'as `escape_alert_id`. Moving to `RELEASED` or `TRANSFERRED` stamps ' +
      '`actual_release_at`. Returning from `ESCAPED` to custody stamps the ' +
      'recapture time.\n\n' +
      'As with intake, fields the database cannot store yet come back in ' +
      '`unsupported_fields` rather than being dropped.',
    body: {
      description: 'Fields to change. All optional, but at least one recognised field is required.',
      properties: {
        custody_status: { type: 'string', enum: schemas.CorrectionsRecord.properties.custody_status.enum, description: 'Setting `ESCAPED` raises a CRITICAL cross-institutional alert.', example: 'SENTENCED' },
        facility_name: { type: 'string', example: 'Mageragere Prison' },
        cell_block: { type: 'string', example: 'B-4' },
        threat_level: { type: 'integer', minimum: 1, maximum: 5, description: 'Must be an integer 1â€“5.', example: 4 },
        next_review: { type: 'string', format: 'date', example: '2026-12-01' },
        release_date: { type: 'string', format: 'date', example: '2031-06-01' },
        sentence_years: { type: 'integer', minimum: 0, example: 5 },
        court_name: { type: 'string', example: 'Kigali High Court' },
        offense_description: { type: 'string' },
        notes: { type: 'string', example: 'Transferred to B-wing after review.' },
      },
      example: { custody_status: 'SENTENCED', sentence_years: 5, next_review: '2026-12-01' },
    },
    responses: {
      200: {
        description: 'Updated record. `escape_alert_id` appears only when the status moved to ESCAPED.',
        schema: {
          allOf: [
            ref('CorrectionsRecord'),
            { type: 'object', properties: {
              escape_alert_id: { type: 'string', format: 'uuid', description: 'The CRITICAL alert raised by an escape.' },
              unsupported_fields: { type: 'array', items: { type: 'string' } },
              warning: { type: 'string' },
            } },
          ],
        },
      },
      400: { description: 'No updatable fields, an invalid `custody_status`, or a `threat_level` outside 1â€“5.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `corrections:write`.' },
      404: { description: 'No custody record with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'DELETE /corrections/{id}': {
    summary: 'Release An Inmate From Custody',
    description:
      'Marks the record `RELEASED` and stamps `actual_release_at`. The record is ' +
      'kept as custody history â€” this is a release, not a deletion.',
    responses: {
      200: { description: 'Inmate released.', schema: { type: 'object', properties: { released: { type: 'boolean', example: true }, id: { type: 'string', format: 'uuid' } } } },
      400: { description: 'Record id missing from the path.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `corrections:write`.' },
      404: { description: 'No custody record with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /corrections/stats': {
    summary: 'Get Custody Population Statistics',
    description:
      'Aggregates computed across the whole custody table â€” population by status ' +
      'and threat level, per-facility breakdown, review backlog, recent admissions ' +
      'and releases, and six months of intake/release history.\n\n' +
      'Use this rather than counting a page of `GET /corrections`: these figures ' +
      'cover every record, not the page you happened to fetch. `by_facility` is ' +
      'also the authoritative list of facility names in use.',
    responses: {
      200: { description: 'Custody statistics.', schema: ref('CustodyStats') },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `corrections:read`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /corrections/events': {
    summary: 'List Custody Activity Events',
    description:
      'The custody activity feed: intakes, releases, reviews, transfers, escapes ' +
      'and record actions.\n\n' +
      'There is no `custody_events` table â€” the feed is assembled server-side from ' +
      'the date columns on custody records joined with the corrections audit trail, ' +
      'which is what supplies `officer_name` on record actions.',
    params: {
      q: { description: 'Search by inmate name, IMS reference, officer name or description.', example: 'Deo' },
      event_type: { description: 'Filter to one kind of activity.', schema: { type: 'string', enum: schemas.CustodyEvent.properties.event_type.enum }, example: 'INTAKE' },
      facility: { description: 'Exact facility name. The response `facilities` array lists the valid values.', example: 'Mageragere Prison' },
      order: { description: 'Chronological direction.', schema: { type: 'string', enum: ['asc', 'desc'], default: 'desc' }, example: 'desc' },
      ...PAGING,
    },
    responses: {
      200: {
        description: 'Matching custody events, newest first by default.',
        schema: listOf('events', 'CustodyEvent', {
          counts: { type: 'object', additionalProperties: { type: 'integer' }, description: 'Event counts by type, for the current filters.', example: { INTAKE: 36, RELEASE: 12, REVIEW: 27 } },
          facilities: { type: 'array', items: { type: 'string' }, description: 'Every facility present in the feed â€” use to populate a filter.', example: ['Mageragere Prison', 'Nyarugenge Prison'] },
        }),
      },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `corrections:read`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // Dashboard / team / search
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

  'GET /team': {
    summary: 'List Officers In Your Institution',
    description:
      'Returns every active officer of your institution with their live caseload â€” ' +
      'the number of open cases each one leads.\n\n' +
      '**Institution scoping.** You always get your own institution. NISS callers ' +
      'may pass `?institution=` to view another roster; for everyone else that ' +
      'parameter is ignored rather than honoured.',
    params: {
      institution: { description: 'View another institution\'s roster. Honoured only for NISS callers; ignored otherwise.', schema: { type: 'string', enum: schemas.TeamMember.properties.institution.enum }, example: 'RIB' },
    },
    responses: {
      200: {
        description: 'The roster.',
        schema: {
          type: 'object',
          properties: {
            institution: { type: 'string', description: 'Institution the roster covers.', example: 'RIB' },
            members: { type: 'array', items: { $ref: '#/components/schemas/TeamMember' } },
            total_open_cases: { type: 'integer', description: 'Open cases across the whole institution.', example: 39 },
          },
        },
      },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `cases:read`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /search': {
    summary: 'Search Across Suspects, Cases And Events',
    description:
      'Federated search over the record types your role and clearance allow. ' +
      'Results are grouped by type; anything above your clearance is omitted.',
    params: {
      q: { description: 'Search term. Matched against names, references and titles.', example: 'Sibomana' },
      type: { description: 'Restrict to one record type.', schema: { type: 'string', enum: ['suspects', 'cases', 'events'] }, example: 'suspects' },
      ...PAGING,
    },
    responses: {
      200: { description: 'Grouped search results.', schema: { type: 'object', additionalProperties: true } },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role may not run federated search.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // AI intelligence
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•



  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // Warrants
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  'GET /warrants': {
    summary: 'List Warrants',
    description: 'Returns judicial warrants across all suspects, filterable by state and priority.',
    params: {
      active: { description: 'Only active (`true`) or closed (`false`) warrants.', schema: { type: 'boolean' }, example: true },
      priority: { description: 'Filter by execution priority.', schema: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] }, example: 'HIGH' },
      ...PAGING,
    },
    responses: {
      200: { description: 'Matching warrants.', schema: listOf('warrants', 'Warrant') },
      401: { description: 'Missing, invalid or expired token.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /warrants': {
    summary: 'Issue A New Warrant',
    description: 'Records a judicial warrant against an existing suspect.',
    body: {
      description: 'Warrant details.',
      required: ['suspect_id', 'charges'],
      properties: {
        suspect_id: { type: 'string', format: 'uuid', description: 'Subject of the warrant.', example: 'b0000000-0000-0000-0000-000000000002' },
        charges: { type: 'string', minLength: 1, example: 'Aggravated fraud, criminal conspiracy' },
        warrant_type: { type: 'string', example: 'ARREST' },
        issued_by_court: { type: 'string', example: 'Kigali High Court' },
        case_reference: { type: 'string', example: 'RWA-RIB-2026-00017' },
        priority: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'], example: 'HIGH' },
        expires_at: { type: 'string', format: 'date-time', example: '2027-01-31T00:00:00.000Z' },
        notes: { type: 'string' },
      },
      example: { suspect_id: 'b0000000-0000-0000-0000-000000000002', charges: 'Aggravated fraud', warrant_type: 'ARREST', priority: 'HIGH' },
    },
    responses: {
      201: { description: 'Warrant issued.', schema: ref('Warrant') },
      400: { description: '`suspect_id` or `charges` missing.' },
      401: { description: 'Missing, invalid or expired token.' },
      404: { description: 'No suspect with that `suspect_id`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /warrants/{id}': {
    summary: 'Get Warrant By ID',
    description: 'Returns one warrant with its subject and issuing court.',
    responses: {
      200: { description: 'The warrant.', schema: ref('Warrant') },
      400: { description: 'Warrant id missing from the path.' },
      401: { description: 'Missing, invalid or expired token.' },
      404: { description: 'No warrant with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'PATCH /warrants/{id}': {
    summary: 'Update Warrant',
    description: 'Amends a warrant â€” typically to change priority or extend its expiry.',
    body: {
      description: 'Fields to change. All optional.',
      properties: {
        charges: { type: 'string', example: 'Aggravated fraud, money laundering' },
        priority: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'], example: 'CRITICAL' },
        active: { type: 'boolean', description: 'Set false to close the warrant.', example: false },
        expires_at: { type: 'string', format: 'date-time', example: '2027-06-30T00:00:00.000Z' },
        notes: { type: 'string' },
      },
      example: { priority: 'CRITICAL', notes: 'Escalated after a confirmed sighting.' },
    },
    responses: {
      200: { description: 'Updated warrant.', schema: ref('Warrant') },
      400: { description: 'Warrant id missing, or no updatable fields supplied.' },
      401: { description: 'Missing, invalid or expired token.' },
      404: { description: 'No warrant with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'DELETE /warrants/{id}': {
    summary: 'Withdraw Warrant',
    description: 'Withdraws a warrant by marking it inactive. The record is kept for the audit trail.',
    responses: {
      200: { description: 'Warrant withdrawn.', schema: { type: 'object', properties: { withdrawn: { type: 'boolean', example: true }, id: { type: 'string', format: 'uuid' } } } },
      400: { description: 'Warrant id missing from the path.' },
      401: { description: 'Missing, invalid or expired token.' },
      404: { description: 'No warrant with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // Field reports
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  'GET /field-reports': {
    summary: 'List Field Incident Reports',
    description: 'Returns incident reports filed by officers in the field, newest first.',
    params: {
      status: { description: 'Filter by workflow status.', schema: { type: 'string', enum: schemas.FieldReport.properties.status.enum }, example: 'OPEN' },
      priority: { description: 'Filter by priority.', schema: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] }, example: 'HIGH' },
      category: { description: 'Filter by incident category.', example: 'ROBBERY' },
      ...PAGING,
    },
    responses: {
      200: { description: 'Matching field reports.', schema: listOf('reports', 'FieldReport') },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `field_reports:read`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /field-reports': {
    summary: 'File A Field Incident Report',
    description:
      'Files an incident report from the field. High-priority reports can raise an ' +
      'alert so commanders see them on the incident map immediately.',
    body: {
      description: 'The incident.',
      required: ['title', 'description'],
      properties: {
        title: { type: 'string', minLength: 1, example: 'Armed robbery â€” Kimironko market' },
        description: { type: 'string', minLength: 1, example: 'Two suspects fled on a motorcycle after threatening a vendor.' },
        category: { type: 'string', example: 'ROBBERY' },
        priority: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'], default: 'MEDIUM', example: 'HIGH' },
        incident_date: { type: 'string', format: 'date-time', description: 'Defaults to now.', example: '2026-08-07T14:20:00.000Z' },
        location_lat: { type: 'number', format: 'double', minimum: -90, maximum: 90, example: -1.9441 },
        location_lng: { type: 'number', format: 'double', minimum: -180, maximum: 180, example: 30.0619 },
        location_description: { type: 'string', example: 'Kimironko market, Gasabo' },
        media_urls: { type: 'array', items: { type: 'string', format: 'uri' }, description: 'URLs returned by `POST /field-reports/upload`.' },
        notes: { type: 'string' },
      },
      example: {
        title: 'Armed robbery â€” Kimironko market', category: 'ROBBERY', priority: 'HIGH',
        description: 'Two suspects fled on a motorcycle after threatening a vendor.',
        location_lat: -1.9441, location_lng: 30.0619, location_description: 'Kimironko market, Gasabo',
      },
    },
    responses: {
      201: { description: 'Report filed.', schema: ref('FieldReport') },
      400: { description: '`title` or `description` missing.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `field_reports:write`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /field-reports/{id}': {
    summary: 'Get Field Report By ID',
    description: 'Returns one field report with its reporting officer, media and any linked tracking session.',
    responses: {
      200: { description: 'The field report.', schema: ref('FieldReport') },
      400: { description: 'Report id missing from the path.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'You may not view this report.' },
      404: { description: 'No field report with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'PATCH /field-reports/{id}': {
    summary: 'Update Field Report',
    description: 'Updates a field report â€” typically to advance its status or add follow-up notes.',
    body: {
      description: 'Fields to change. All optional.',
      properties: {
        status: { type: 'string', enum: schemas.FieldReport.properties.status.enum, example: 'INVESTIGATING' },
        priority: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'], example: 'CRITICAL' },
        description: { type: 'string' },
        notes: { type: 'string', example: 'CCTV footage requested from the market operator.' },
      },
      example: { status: 'INVESTIGATING', notes: 'CCTV footage requested from the market operator.' },
    },
    responses: {
      200: { description: 'Updated report.', schema: ref('FieldReport') },
      400: { description: 'Report id missing, or no updatable fields supplied.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'You may not modify this report.' },
      404: { description: 'No field report with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'DELETE /field-reports/{id}': {
    summary: 'Delete Field Report',
    description: 'Removes a field report. Restricted to the filing officer or a commander; the deletion is audited.',
    responses: {
      200: { description: 'Report deleted.', schema: { type: 'object', properties: { deleted: { type: 'boolean', example: true }, id: { type: 'string', format: 'uuid' } } } },
      400: { description: 'Report id missing from the path.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'You may not delete this report.' },
      404: { description: 'No field report with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'PATCH /field-reports/{id}/assign': {
    summary: 'Assign Officers To A Field Report',
    description:
      'Assigns one or more officers to follow up an incident and moves the report ' +
      'to `ASSIGNED`. Requires `field_reports:assign`.',
    body: {
      description: 'Officers to assign.',
      required: ['assigned_to'],
      properties: {
        assigned_to: { type: 'array', items: { type: 'string', format: 'uuid' }, minItems: 1, description: 'User ids to assign. Replaces the current assignment list.', example: ['a0000002-0000-0000-0000-000000000003'] },
        notes: { type: 'string', description: 'Tasking instructions.', example: 'Attend the scene and secure CCTV footage.' },
      },
      example: { assigned_to: ['a0000002-0000-0000-0000-000000000003'], notes: 'Attend the scene and secure CCTV footage.' },
    },
    responses: {
      200: { description: 'Officers assigned.', schema: ref('FieldReport') },
      400: { description: 'Report id or `assigned_to` missing.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `field_reports:assign`.' },
      404: { description: 'No field report with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /field-reports/upload': {
    summary: 'Upload Field Report Media',
    description:
      'Uploads a photo or video as evidence and returns its stored URL, which you ' +
      'then pass in `media_urls` when filing or updating a report.\n\n' +
      'Send `multipart/form-data`. Unsupported media types are rejected with `415` ' +
      'and oversized files with `413`.',
    body: {
      contentType: 'multipart/form-data',
      description: 'The file to upload.',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary', description: 'Image or video evidence.' },
      },
    },
    responses: {
      201: {
        description: 'File stored.',
        schema: { type: 'object', properties: { url: { type: 'string', format: 'uri', example: 'https://storage.example/field-reports/9f2aâ€¦.jpg' }, content_type: { type: 'string', example: 'image/jpeg' }, size: { type: 'integer', example: 482913 } } },
      },
      400: { description: 'No file supplied in the form data.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `field_reports:write`.' },
      413: { description: 'File exceeds the maximum upload size.' },
      415: { description: 'Unsupported media type â€” only images and video are accepted.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // Audit / SIEM / policies / partners / infrastructure
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  'GET /audit': {
    summary: 'Search The Audit Trail',
    description:
      'Queries the append-only audit log â€” every read, write and refused access ' +
      'across the system, with the acting officer, target record and timestamp.\n\n' +
      'Audit rows are never updated or deleted. Roles holding only ' +
      '`audit:read:own_institution` see their own institution\'s entries.',
    params: {
      actor_id: { description: 'Filter to one officer by user id.', schema: { type: 'string', format: 'uuid' } },
      actor_name: { description: 'Partial match on the acting officer\'s name.', example: 'Habimana' },
      actor_badge: { description: 'Exact badge number.', example: 'RIB-INV-001' },
      action: { description: 'Filter by action verb.', schema: { type: 'string', enum: ['CREATE', 'READ', 'UPDATE', 'DELETE', 'SUBMIT'] }, example: 'READ' },
      event_type: { description: 'Filter by event type, e.g. `CASE_READ_DENIED`.', example: 'CASE_READ_DENIED' },
      target_type: { description: 'Kind of record acted on.', example: 'case' },
      target_id: { description: 'Id of the record acted on.', example: 'd0000000-0000-0000-0000-000000000002' },
      institution: { description: 'Filter by the acting officer\'s institution.', schema: { type: 'string', enum: schemas.AuditEntry.properties.actor_institution.enum }, example: 'RIB' },
      from: { description: 'Earliest timestamp (ISO 8601).', schema: { type: 'string', format: 'date-time' }, example: '2026-08-01T00:00:00.000Z' },
      to: { description: 'Latest timestamp (ISO 8601).', schema: { type: 'string', format: 'date-time' }, example: '2026-08-31T23:59:59.000Z' },
      ...PAGING,
    },
    responses: {
      200: {
        description: 'Matching audit entries.',
        schema: listOf('entries', 'AuditEntry', {
          action_counts: { type: 'object', additionalProperties: { type: 'integer' }, description: 'Entry counts by action, for the current filters.', example: { READ: 812, UPDATE: 96 } },
        }),
      },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `audit:read`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /siem/events': {
    summary: 'List Security Monitoring Events',
    description:
      'Returns SIEM events raised by detection rules â€” impossible travel, brute ' +
      'force, anomalous access patterns â€” newest first.',
    params: {
      severity: { description: 'Filter by rule severity.', schema: { type: 'string', enum: schemas.SiemEvent.properties.severity.enum }, example: 'HIGH' },
      reviewed: { description: 'Only triaged (`true`) or untriaged (`false`) events.', schema: { type: 'boolean' }, example: false },
      ...PAGING,
    },
    responses: {
      200: { description: 'Matching SIEM events.', schema: listOf('events', 'SiemEvent') },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `siem:read`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /siem/events': {
    summary: 'Record A Security Monitoring Event',
    description: 'Writes a SIEM event. Normally called by detection jobs rather than by an operator.',
    body: {
      description: 'The detection.',
      required: ['rule_name', 'severity', 'description'],
      properties: {
        rule_name: { type: 'string', description: 'Detection rule that fired.', example: 'IMPOSSIBLE_TRAVEL' },
        severity: { type: 'string', enum: schemas.SiemEvent.properties.severity.enum, example: 'HIGH' },
        description: { type: 'string', example: 'Sign-in from Kigali 8 minutes after a sign-in from Nairobi.' },
        auto_action: { type: 'string', description: 'Action taken automatically in response.', example: 'SESSION_REVOKED' },
      },
      example: { rule_name: 'IMPOSSIBLE_TRAVEL', severity: 'HIGH', description: 'Sign-in from Kigali 8 minutes after a sign-in from Nairobi.', auto_action: 'SESSION_REVOKED' },
    },
    responses: {
      201: { description: 'SIEM event recorded.', schema: ref('SiemEvent') },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `siem:manage`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'PATCH /siem/events/{id}/review': {
    summary: 'Mark A Security Event As Reviewed',
    description: 'Records that an analyst has triaged a SIEM event, optionally with a disposition note.',
    body: {
      description: 'Triage outcome.',
      properties: {
        notes: { type: 'string', description: 'What the analyst concluded.', example: 'False positive â€” officer was travelling with authorisation.' },
      },
      example: { notes: 'False positive â€” officer was travelling with authorisation.' },
    },
    responses: {
      200: { description: 'Event marked reviewed.', schema: ref('SiemEvent') },
      400: { description: 'Event id missing from the path.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `siem:manage`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /policies/pending': {
    summary: 'List Policies You Must Still Accept',
    description:
      'Returns the mandatory policies the signed-in officer has not yet accepted. ' +
      'An empty list means nothing is outstanding; `has_accepted_policies` on the ' +
      'token reflects the same state.',
    responses: {
      200: { description: 'Outstanding policies.', schema: { type: 'object', properties: { policies: { type: 'array', items: { type: 'object', additionalProperties: true } } } } },
      401: { description: 'Missing, invalid or expired token.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /policies/accept': {
    summary: 'Accept A Policy',
    description:
      'Records the signed-in officer\'s acceptance of a policy. Once every ' +
      'mandatory policy is accepted, `has_accepted_policies` becomes true on the ' +
      'next issued token.',
    body: {
      description: 'The policy being accepted.',
      required: ['policy_id'],
      properties: {
        policy_id: { type: 'string', format: 'uuid', description: 'Policy to accept.', example: 'c1000000-0000-0000-0000-000000000004' },
      },
      example: { policy_id: 'c1000000-0000-0000-0000-000000000004' },
    },
    responses: {
      200: { description: 'Acceptance recorded.', schema: { type: 'object', properties: { accepted: { type: 'boolean', example: true } } } },
      400: { description: '`policy_id` missing.' },
      401: { description: 'Missing, invalid or expired token.' },
      500: { description: 'Unexpected server error.' },
    },
  },







  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // Location / geo / patrol / border
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  'GET /location/recent': {
    summary: 'List Recent Suspect Location Sightings',
    description:
      'Returns recent geolocated sightings drawn from intelligence events that ' +
      'carry coordinates. Location data is among the most sensitive material in the ' +
      'system and is gated by a dedicated `location:read:*` permission tier.',
    params: {
      hours: { description: 'How far back to look, in hours.', schema: { type: 'integer', minimum: 1, default: 24 }, example: 24 },
      ...PAGING,
    },
    responses: {
      200: { description: 'Recent sightings.', schema: { type: 'object', properties: { locations: { type: 'array', items: { type: 'object', additionalProperties: true } }, total: { type: 'integer' } } } },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks a `location:read` permission.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /location/suspect/{id}': {
    summary: 'Get Location History For A Suspect',
    description:
      'Returns the recorded movement history of one suspect. Restricted by the ' +
      '`location:read:*` tier, and every read is audited.',
    responses: {
      200: { description: 'Location history for the suspect.', schema: { type: 'object', properties: { locations: { type: 'array', items: { type: 'object', additionalProperties: true } }, total: { type: 'integer' } } } },
      400: { description: 'Suspect id missing from the path.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks a `location:read` permission.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /geo/search': {
    summary: 'Geocode A Place Name',
    description:
      'Resolves a place name to coordinates via the upstream geocoding provider. ' +
      'A `502` means the provider is unreachable, not that the place does not exist.',
    params: {
      q: { description: 'Place name to resolve.', example: 'Nyabugogo, Kigali' },
    },
    responses: {
      200: { description: 'Matching places.', schema: { type: 'object', properties: { results: { type: 'array', items: { type: 'object', additionalProperties: true } } } } },
      401: { description: 'Missing, invalid or expired token.' },
      502: { description: 'The upstream geocoding provider failed or timed out.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /geo/route': {
    summary: 'Calculate A Route Between Two Points',
    description:
      'Returns a driving route between two coordinate pairs, used for patrol ' +
      'dispatch and response-time estimates.',
    params: {
      from: { description: 'Start coordinate as `lat,lng`.', example: '-1.9441,30.0619' },
      to: { description: 'Destination coordinate as `lat,lng`.', example: '-1.9536,30.0606' },
    },
    responses: {
      200: { description: 'The route with distance and duration.', schema: { type: 'object', additionalProperties: true } },
      400: { description: '`from` or `to` missing or not a valid `lat,lng` pair.' },
      401: { description: 'Missing, invalid or expired token.' },
      502: { description: 'The upstream routing provider failed or timed out.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /patrol/check': {
    summary: 'Check A National ID Against The Watchlist',
    description:
      'Screens a national ID number and records an intelligence event for the ' +
      'check.\n\n**Result shaping by role.** Roles holding only ' +
      '`nid:scan:result_only` â€” village leaders â€” receive a bare found/not-found ' +
      'classification, never the suspect\'s identity.',
    body: {
      description: 'The ID to screen, and where the check happened.',
      required: ['nid'],
      properties: {
        nid: { type: 'string', description: 'National ID number.', example: '1198870123456789' },
        location_lat: { type: 'number', format: 'double', minimum: -90, maximum: 90, example: -1.9441 },
        location_lng: { type: 'number', format: 'double', minimum: -180, maximum: 180, example: 30.0619 },
        location_description: { type: 'string', example: 'Nyabugogo Checkpoint' },
      },
      example: { nid: '1198870123456789', location_lat: -1.9441, location_lng: 30.0619, location_description: 'Nyabugogo Checkpoint' },
    },
    responses: {
      200: {
        description: 'Screening result. Detail depends on your permission tier.',
        schema: {
          type: 'object',
          properties: {
            found: { type: 'boolean', description: 'True when the ID matches a watchlisted person.', example: true },
            classification: {
              type: 'object', nullable: true,
              description: 'Present only for roles above `nid:scan:result_only`.',
              properties: {
                status: { type: 'string', example: 'WANTED' },
                threat_level: { type: 'integer', minimum: 1, maximum: 5, example: 5 },
                owning_institution: { type: 'string', example: 'RIB' },
              },
            },
          },
        },
      },
      400: { description: '`nid` missing.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `nid:scan`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /patrol/screen': {
    summary: 'Screen A Person By Name Or Identifier',
    description:
      'Broader alternative to the NID check â€” screens a free-text query (name, ' +
      'alias or reference) and returns any matches, subject to the same ' +
      'result-shaping rules by role.',
    body: {
      description: 'The query, and where the screening happened.',
      required: ['query'],
      properties: {
        query: { type: 'string', minLength: 1, description: 'Name, alias or identifier to screen.', example: 'Deo Sibomana' },
        location_lat: { type: 'number', format: 'double', example: -1.9441 },
        location_lng: { type: 'number', format: 'double', example: 30.0619 },
        location_description: { type: 'string', example: 'Nyabugogo Checkpoint' },
      },
      example: { query: 'Deo Sibomana', location_lat: -1.9441, location_lng: 30.0619 },
    },
    responses: {
      200: {
        description: 'Screening result.',
        schema: {
          type: 'object',
          properties: {
            found: { type: 'boolean', example: true },
            matches: { type: 'array', items: { type: 'object', properties: { status: { type: 'string' }, threat_level: { type: 'integer', nullable: true }, owning_institution: { type: 'string' } } } },
          },
        },
      },
      400: { description: '`query` missing.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `nid:scan`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /patrol/officer-check': {
    summary: 'Verify Another Officer\'s Identity',
    description:
      'Confirms that a badge number belongs to a serving officer â€” used when ' +
      'officers from different institutions meet in the field and need to verify ' +
      'each other.',
    body: {
      description: 'The badge to verify.',
      required: ['badge_number'],
      properties: {
        badge_number: { type: 'string', description: 'Badge number being presented.', example: 'RNP-PAT-014' },
        location_lat: { type: 'number', format: 'double', example: -1.9441 },
        location_lng: { type: 'number', format: 'double', example: 30.0619 },
      },
      example: { badge_number: 'RNP-PAT-014' },
    },
    responses: {
      200: {
        description: 'Verification result.',
        schema: { type: 'object', properties: { verified: { type: 'boolean', example: true }, full_name: { type: 'string', nullable: true, example: 'Officer Jean Bosco' }, role: { type: 'string', nullable: true }, institution: { type: 'string', nullable: true } } },
      },
      400: { description: '`badge_number` missing.' },
      401: { description: 'Missing, invalid or expired token.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /patrol/report': {
    summary: 'List Your Own Community Reports',
    description:
      'Returns the reports filed by the signed-in officer. Scoped to the caller by ' +
      'design â€” village leaders see their own submissions and nothing else, which ' +
      'is why this exists separately from the intelligence feed.',
    params: { ...PAGING },
    responses: {
      200: { description: 'Your reports.', schema: listOf('events', 'IntelligenceEvent') },
      401: { description: 'Missing, invalid or expired token.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /patrol/report': {
    summary: 'Submit A Community Intelligence Report',
    description:
      'Files a community report â€” the village-leader channel into the intelligence ' +
      'system. Stored as an `OFFICER_REPORT` intelligence event; the person profile ' +
      'and attachments are held in the event notes and surface on the linked ' +
      'suspect\'s 360Â° view.\n\nRequires `intel:report`.',
    body: {
      description: 'What was observed.',
      required: ['description'],
      properties: {
        description: { type: 'string', minLength: 1, description: 'What happened.', example: 'Two men seen loading goods from a closed shop after midnight.' },
        insecurity_type: { type: 'string', description: 'Category of the concern.', example: 'THEFT' },
        person_name: { type: 'string', description: 'Name of the person concerned, if known.', example: 'Deo Sibomana' },
        person: { type: 'object', additionalProperties: { type: 'string' }, description: 'Structured profile of the person concerned.' },
        location_lat: { type: 'number', format: 'double', example: -1.9441 },
        location_lng: { type: 'number', format: 'double', example: 30.0619 },
        location_description: { type: 'string', example: 'Kimisagara, Nyarugenge' },
        file_urls: { type: 'array', items: { type: 'string', format: 'uri' }, description: 'Photo or document evidence.' },
      },
      example: {
        insecurity_type: 'THEFT',
        description: 'Two men seen loading goods from a closed shop after midnight.',
        location_description: 'Kimisagara, Nyarugenge', location_lat: -1.9441, location_lng: 30.0619,
      },
    },
    responses: {
      201: { description: 'Report submitted.', schema: ref('IntelligenceEvent') },
      400: { description: '`description` missing.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `intel:report`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /border/verify': {
    summary: 'Verify A Traveller At A Border Post',
    description:
      'Screens a traveller\'s document at a border crossing against the watchlist ' +
      'and Interpol notices, and records the verification for the border log.',
    body: {
      description: 'The traveller document being presented.',
      required: ['document_number'],
      properties: {
        document_number: { type: 'string', description: 'Passport or national ID number.', example: 'PC1234567' },
        document_type: { type: 'string', enum: ['PASSPORT', 'NATIONAL_ID'], example: 'PASSPORT' },
        nationality: { type: 'string', description: 'ISO 3166 alpha-3 code.', example: 'RWA' },
        full_name: { type: 'string', example: 'Deo Sibomana' },
        border_post: { type: 'string', description: 'Where the check happened.', example: 'Gatuna' },
        direction: { type: 'string', enum: ['ENTRY', 'EXIT'], example: 'ENTRY' },
      },
      example: { document_number: 'PC1234567', document_type: 'PASSPORT', nationality: 'RWA', border_post: 'Gatuna', direction: 'ENTRY' },
    },
    responses: {
      200: {
        description: 'Verification result. A match raises an alert as a side effect.',
        schema: { type: 'object', properties: { cleared: { type: 'boolean', description: 'False when the traveller matched a watchlist or notice.', example: true }, match: { type: 'object', nullable: true, additionalProperties: true }, verification_id: { type: 'string', format: 'uuid' } } },
      },
      400: { description: '`document_number` missing.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `border:verify`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /border/verifications': {
    summary: 'List Border Verification Log',
    description: 'Returns the border crossing verification log, newest first.',
    params: {
      border_post: { description: 'Filter to one border post.', example: 'Gatuna' },
      cleared: { description: 'Only cleared (`true`) or flagged (`false`) crossings.', schema: { type: 'boolean' }, example: false },
      ...PAGING,
    },
    responses: {
      200: { description: 'Verification log entries.', schema: { type: 'object', properties: { verifications: { type: 'array', items: { type: 'object', additionalProperties: true } }, total: { type: 'integer' } } } },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `border:verify:logs`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // Admin portal
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  'GET /admin/users': {
    summary: 'List All System Users',
    description: 'Returns every user account with role, clearance, lock state and last sign-in. **Administrator only.**',
    params: {
      role: { description: 'Filter by role.', schema: { type: 'string', enum: schemas.AuthUser.properties.role.enum }, example: 'RIB_INVESTIGATOR' },
      institution: { description: 'Filter by institution.', schema: { type: 'string', enum: schemas.AuthUser.properties.institution.enum }, example: 'RIB' },
      active: { description: 'Only enabled (`true`) or disabled (`false`) accounts.', schema: { type: 'boolean' }, example: true },
      ...PAGING,
    },
    responses: {
      200: { description: 'User accounts.', schema: { type: 'object', properties: { users: { type: 'array', items: { type: 'object', additionalProperties: true } }, total: { type: 'integer' } } } },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `admin:users`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /admin/users/{id}': {
    summary: 'Get User Account By ID',
    description: 'Returns one account with its permissions, sessions and recent sign-in history. **Administrator only.**',
    responses: {
      200: { description: 'The user account.', schema: { type: 'object', additionalProperties: true } },
      400: { description: 'User id missing from the path.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `admin:users`.' },
      404: { description: 'No user with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'PATCH /admin/users/{id}': {
    summary: 'Update User Account',
    description:
      'Changes an account\'s role, clearance, or enabled/locked state. ' +
      '**Administrator only.** Every change is audited with before and after state.',
    body: {
      description: 'Fields to change. All optional.',
      properties: {
        role: { type: 'string', enum: schemas.AuthUser.properties.role.enum, description: 'Changing the role replaces the whole permission set.', example: 'RIB_INVESTIGATOR' },
        clearance_level: { type: 'string', enum: schemas.AuthUser.properties.clearance_level.enum, description: 'Determines which classified records the officer may read.', example: 'SECRET' },
        active: { type: 'boolean', description: 'Set false to disable the account.', example: true },
        locked: { type: 'boolean', description: 'Set false to release a lockout after failed sign-ins.', example: false },
        full_name: { type: 'string', example: 'Investigateur Pascal Habimana' },
        email: { type: 'string', format: 'email', example: 'p.habimana@rib.gov.rw' },
        phone: { type: 'string', example: '+250788123456' },
      },
      example: { clearance_level: 'SECRET', locked: false },
    },
    responses: {
      200: { description: 'Account updated.', schema: { type: 'object', additionalProperties: true } },
      400: { description: 'User id missing, or no updatable fields supplied.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `admin:users`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'PATCH /admin/users/{id}/permissions': {
    summary: 'Override A User\'s Permissions',
    description:
      'Grants or revokes individual permissions on top of the role\'s default set. ' +
      '**Administrator only.** Use sparingly â€” role-based grants are easier to reason about.',
    body: {
      description: 'Permission overrides.',
      required: ['permissions'],
      properties: {
        permissions: { type: 'array', items: { type: 'string' }, description: 'Complete override list. Replaces any previous overrides.', example: ['cases:read', 'alerts:read'] },
      },
      example: { permissions: ['cases:read', 'alerts:read'] },
    },
    responses: {
      200: { description: 'Permissions updated.', schema: { type: 'object', additionalProperties: true } },
      400: { description: 'User id or `permissions` missing.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `admin:users`.' },
      404: { description: 'No user with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /admin/users/{id}/reset': {
    summary: 'Reset A User\'s Password',
    description:
      'Sets a new password on an account and revokes all its active sessions, so ' +
      'existing tokens stop working immediately rather than at expiry. Also clears ' +
      'the lock flag and the failed-attempt counter, which is how a locked-out ' +
      'officer is released. **Administrator only.**',
    body: {
      description: 'The replacement password.',
      required: ['new_password'],
      properties: {
        new_password: {
          type: 'string',
          format: 'password',
          minLength: 8,
          description: 'New password for the account. Must be at least 8 characters.',
          example: 'TemporaryPass2026!',
        },
      },
      example: { new_password: 'TemporaryPass2026!' },
    },
    responses: {
      200: { description: 'Password reset and sessions revoked.', schema: { type: 'object', additionalProperties: true } },
      400: { description: 'Body is not valid JSON, or `new_password` is missing or shorter than 8 characters.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `admin:users`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /admin/sessions': {
    summary: 'List Active User Sessions',
    description: 'Returns live sessions across the estate with device, IP and geo, for the live-activity console. **Administrator only.**',
    params: { ...PAGING },
    responses: {
      200: { description: 'Active sessions.', schema: { type: 'object', properties: { sessions: { type: 'array', items: { type: 'object', additionalProperties: true } }, total: { type: 'integer' } } } },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `admin:security`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'DELETE /admin/sessions/{id}': {
    summary: 'Terminate A User Session',
    description:
      'Revokes one session. The holder\'s token stops working within seconds â€” the ' +
      'revocation is re-checked on every authenticated request, not just at expiry. ' +
      '**Administrator only.**',
    responses: {
      200: { description: 'Session terminated.', schema: { type: 'object', properties: { revoked: { type: 'boolean', example: true }, id: { type: 'string', format: 'uuid' } } } },
      400: { description: 'Session id missing from the path.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `admin:security`.' },
      404: { description: 'No session with that id.' },
      409: { description: 'The session is already revoked or expired.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /admin/health': {
    summary: 'Get System Health Status',
    description:
      'Reports database reachability, service switch state and component health. ' +
      'Intended for monitoring â€” it is the cheapest endpoint to poll.',
    responses: {
      200: { description: 'Health report.', schema: { type: 'object', additionalProperties: true } },
      401: { description: 'Missing, invalid or expired token.' },
    },
  },

  'GET /admin/analytics': {
    summary: 'Get Platform Usage Analytics',
    description: 'Aggregated usage figures â€” sign-ins, page visits, endpoint traffic and per-institution activity. **Administrator only.**',
    params: {
      days: { description: 'Window in days.', schema: { type: 'integer', minimum: 1, default: 30 }, example: 30 },
    },
    responses: {
      200: { description: 'Usage analytics.', schema: { type: 'object', additionalProperties: true } },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `admin:analytics`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /admin/page-visits': {
    summary: 'Record A Page Visit',
    description: 'Records a UI page view for the analytics console. Called by the dashboard shell, not by operators.',
    body: {
      description: 'The page that was viewed.',
      required: ['path'],
      properties: {
        path: { type: 'string', description: 'Route path visited.', example: '/rib/cases' },
      },
      example: { path: '/rib/cases' },
    },
    responses: {
      200: { description: 'Visit recorded.', schema: { type: 'object', properties: { recorded: { type: 'boolean', example: true } } } },
      400: { description: '`path` missing.' },
      401: { description: 'Missing, invalid or expired token.' },
    },
  },

  'GET /admin/security': {
    summary: 'Get Security Posture Overview',
    description: 'Returns open security findings, failed sign-in trends and lockout state. **Administrator only.**',
    responses: {
      200: { description: 'Security overview.', schema: { type: 'object', additionalProperties: true } },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `admin:security`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /admin/security/{id}/resolve': {
    summary: 'Resolve A Security Finding',
    description: 'Marks a security finding as handled, with a disposition note. **Administrator only.**',
    body: {
      description: 'How it was resolved.',
      properties: {
        notes: { type: 'string', description: 'Disposition.', example: 'Account released after identity confirmed by line manager.' },
      },
      example: { notes: 'Account released after identity confirmed by line manager.' },
    },
    responses: {
      200: { description: 'Finding resolved.', schema: { type: 'object', additionalProperties: true } },
      400: { description: 'Finding id missing from the path.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `admin:security`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /admin/controls': {
    summary: 'Get System Control Switches',
    description:
      'Returns the state of the system control switches â€” whole-system lock, ' +
      'per-institution locks and per-service disables. These are enforced on every ' +
      'authenticated request, not merely displayed. **Administrator only.**',
    responses: {
      200: { description: 'Control switch state.', schema: { type: 'object', additionalProperties: true } },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `admin:controls`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /admin/controls': {
    summary: 'Set A System Control Switch',
    description:
      'Locks or unlocks the system, an institution, or a named service. Takes ' +
      'effect within seconds on every endpoint. Administrator routes are never ' +
      'gated by these switches, so a bad setting can always be undone. ' +
      '**Administrator only.**',
    body: {
      description: 'The switch to set.',
      required: ['key', 'value'],
      properties: {
        key: { type: 'string', description: 'Switch name, e.g. `system_locked`, `institution_lockdowns`, `disabled_services`.', example: 'system_locked' },
        value: { description: 'New value. Type depends on the switch â€” boolean, list, or map.', oneOf: [{ type: 'boolean' }, { type: 'string' }, { type: 'array', items: { type: 'string' } }, { type: 'object', additionalProperties: true }], example: false },
      },
      example: { key: 'system_locked', value: false },
    },
    responses: {
      200: { description: 'Switch set.', schema: { type: 'object', additionalProperties: true } },
      400: { description: '`key` or `value` missing, or the key is unknown.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `admin:controls`.' },
    },
  },



  'POST /admin/revoke-access': {
    summary: 'Revoke A User Or Institution\'s Access',
    description:
      'Immediately revokes access for a user, group, institution, service or edge ' +
      'node. Sessions stop working within seconds. **Administrator only.**',
    body: {
      description: 'What to revoke and why.',
      required: ['scope', 'target_id'],
      properties: {
        scope: { type: 'string', enum: ['USER', 'GROUP', 'INSTITUTION', 'SERVICE', 'CAMERA_NODE', 'INTERNATIONAL_PARTNER'], description: 'What kind of thing is being revoked.', example: 'USER' },
        target_id: { type: 'string', description: 'Id or name of the target, matching `scope`.', example: 'a0000003-0000-0000-0000-000000000001' },
        reason: { type: 'string', description: 'Justification, written to the audit trail.', example: 'Officer suspended pending investigation.' },
      },
      example: { scope: 'USER', target_id: 'a0000003-0000-0000-0000-000000000001', reason: 'Officer suspended pending investigation.' },
    },
    responses: {
      200: { description: 'Access revoked.', schema: { type: 'object', additionalProperties: true } },
      400: { description: '`scope` or `target_id` missing, or the scope is unknown.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks the revocation permission for this scope.' },
      404: { description: 'No target with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /admin/policies': {
    summary: 'List All Policies',
    description: 'Returns every policy document with its version and mandatory flag. **Administrator only.**',
    responses: {
      200: { description: 'Policies.', schema: { type: 'object', properties: { policies: { type: 'array', items: { type: 'object', additionalProperties: true } } } } },
      400: { description: 'Malformed request.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `admin:write`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'POST /admin/policies': {
    summary: 'Publish A New Policy',
    description:
      'Publishes a policy. Marking it mandatory forces every affected officer to ' +
      'accept it before continuing to use the system. **Administrator only.**',
    body: {
      description: 'The policy.',
      required: ['title', 'content'],
      properties: {
        title: { type: 'string', minLength: 1, example: 'Acceptable Use of Intelligence Systems' },
        content: { type: 'string', minLength: 1, description: 'Policy body â€” markdown is supported.', example: '## Purpose\nThis policy governsâ€¦' },
        version: { type: 'string', description: 'Policy version.', example: '2.1' },
        mandatory: { type: 'boolean', default: false, description: 'When true, officers must accept it before proceeding.', example: true },
        applies_to: { type: 'array', items: { type: 'string' }, description: 'Roles or institutions the policy binds. Empty means everyone.', example: ['RIB', 'RNP'] },
      },
      example: { title: 'Acceptable Use of Intelligence Systems', content: '## Purpose\nThis policy governsâ€¦', version: '2.1', mandatory: true },
    },
    responses: {
      201: { description: 'Policy published.', schema: { type: 'object', additionalProperties: true } },
      400: { description: '`title` or `content` missing.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `admin:write`.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  'GET /admin/policies/{id}': {
    summary: 'Get Policy By ID',
    description: 'Returns one policy with its full text and acceptance statistics. **Administrator only.**',
    responses: {
      200: { description: 'The policy.', schema: { type: 'object', additionalProperties: true } },
      400: { description: 'Policy id missing from the path.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `admin:write`.' },
      404: { description: 'No policy with that id.' },
    },
  },

  'PATCH /admin/policies/{id}': {
    summary: 'Update Policy',
    description:
      'Amends a policy. Raising the version re-triggers acceptance for everyone ' +
      'the policy binds. **Administrator only.**',
    body: {
      description: 'Fields to change. All optional.',
      properties: {
        title: { type: 'string', example: 'Acceptable Use of Intelligence Systems' },
        content: { type: 'string', example: '## Purpose\nThis policy governsâ€¦' },
        version: { type: 'string', description: 'Raising this re-triggers acceptance.', example: '2.2' },
        mandatory: { type: 'boolean', example: true },
        active: { type: 'boolean', description: 'Set false to retire the policy.', example: true },
      },
      example: { version: '2.2', content: '## Purpose\nUpdated for the 2026 reviewâ€¦' },
    },
    responses: {
      200: { description: 'Policy updated.', schema: { type: 'object', additionalProperties: true } },
      400: { description: 'Policy id missing, or no updatable fields supplied.' },
      401: { description: 'Missing, invalid or expired token.' },
      403: { description: 'Your role lacks `admin:write`.' },
      404: { description: 'No policy with that id.' },
      500: { description: 'Unexpected server error.' },
    },
  },

  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // Meta
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  'GET /openapi': {
    summary: 'Get The OpenAPI Specification',
    description:
      'Returns this document â€” the OpenAPI 3.0.3 specification generated from the ' +
      'route handlers.\n\n' +
      '**Authenticated.** The spec exposes the full endpoint and permission map, ' +
      'which is RESTRICTED material, so it is not served anonymously.',
    responses: {
      200: { description: 'The OpenAPI 3.0.3 document.', schema: { type: 'object', additionalProperties: true } },
      401: { description: 'Missing, invalid or expired token.' },
    },
  },
}

module.exports = { operations }
