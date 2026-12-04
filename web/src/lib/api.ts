import axios, { AxiosInstance, AxiosError } from 'axios'
import {
  setSessionCookies, clearSessionCookies, getAccessToken, getRefreshToken,
} from '@/lib/session'
import type {
  TokenResponse, Suspect, IntelligenceEvent,
  Alert, Case, SiemEvent, LocationRecord,
  CustodyStats, CustodyEvent,
  PersonMedia, PersonMediaType, MediaCaptureSource,
  ServiceDesertion, TransitRecord, ConvocationRecord,
  CommunityThreatRecord, VillageRegisterEntry,
  ClearanceCheckResult, ClearanceMethod,
} from '@/types'
import type { RwLevel } from '@/lib/rw-locations'

const BASE_URL = process.env.NEXT_PUBLIC_API_URL || '/api/v1'

/**
 * Turn a rejected request into something worth showing an operator.
 *
 * Axios's own `err.message` is only ever "Request failed with status code 403",
 * so the server's actual explanation — which lives at `response.data.error` —
 * has to be dug out. A 403 is called out by name because the RNP menu offers
 * pages (Cases, Intel Events) that some RNP roles genuinely cannot read, and
 * "no permission" must not look like "no records".
 */
export function apiErrorMessage(e: unknown, fallback: string): string {
  const err = e as {
    response?: { status?: number; data?: { error?: string } }
    code?: string
  }
  const serverMsg = err?.response?.data?.error
  if (serverMsg) return serverMsg
  if (err?.response?.status === 403) return 'You do not have permission to view this.'
  if (err?.code === 'ECONNABORTED') return 'The request timed out. Please try again.'
  return fallback
}

// Lives in its own import-free module so a verify script can run the real function.
export { classifyFailure, type FailureKind } from '@/lib/api-failure'

/**
 * Endpoints whose own 401 is an answer, not an expired session.
 *
 * A 401 from `/auth/login` means the credentials are wrong. Routing it through
 * the refresh path below swallowed that verdict: when a stale refresh cookie was
 * lying around from an earlier session, a mistyped password sent the browser
 * through a refresh attempt and then a hard navigation to `/login` — the page
 * reloaded and replayed its intro before the operator could read the error, so
 * signing in looked like it simply did nothing.
 *
 * `/auth/verify-otp` rejects a wrong code the same way. `/auth/refresh` is
 * excluded because retrying it is what the retry *is*, and `/auth/logout`
 * because a rejected sign-out should just resolve.
 */
function isAuthEndpoint(url: string | undefined): boolean {
  return !!url && /(^|\/)auth\/(login|refresh|logout|verify-otp)\/?$/.test(url.split('?')[0])
}

/**
 * `/auth/refresh` revokes the token it is given before issuing the next one, so
 * two rotations started from the same token cannot both succeed. Screens here
 * mount several panels that all query at once, and on a stale access token they
 * all 401 in the same tick — each refreshing separately meant the second call
 * presented a token the first had already spent, ending a perfectly good session.
 * Every caller waits on the one in-flight rotation instead.
 */
let refreshInFlight: Promise<string> | null = null

function rotateSession(refreshToken: string): Promise<string> {
  if (refreshInFlight) return refreshInFlight

  const pending = axios
    .post<TokenResponse>(`${BASE_URL}/auth/refresh`, { refresh_token: refreshToken })
    .then(({ data }) => {
      setSessionCookies(data.access_token, data.refresh_token)
      return data.access_token
    })

  refreshInFlight = pending
  // Swallowed separately so clearing the latch never surfaces as an unhandled
  // rejection; the real rejection is still delivered to the awaiting callers.
  pending.catch(() => {}).then(() => {
    if (refreshInFlight === pending) refreshInFlight = null
  })

  return pending
}

function createClient(): AxiosInstance {
  const client = axios.create({ baseURL: BASE_URL, timeout: 15000 })

  client.interceptors.request.use(cfg => {
    const token = getAccessToken()
    if (token) cfg.headers.Authorization = `Bearer ${token}`
    return cfg
  })

  client.interceptors.response.use(
    r => r,
    async (err: AxiosError) => {
      const original = err.config as (typeof err.config & { _retry?: boolean }) | undefined

      if (
        err.response?.status !== 401 ||
        !original ||
        original._retry ||
        isAuthEndpoint(original.url)
      ) {
        return Promise.reject(err)
      }

      const refresh = getRefreshToken()
      if (!refresh) return Promise.reject(err)

      original._retry = true
      try {
        const accessToken = await rotateSession(refresh)
        if (original.headers) original.headers.Authorization = `Bearer ${accessToken}`
        return client(original)
      } catch {
        clearSessionCookies()
        // A full navigation rather than a router push: the dead session may still
        // be held by several mounted screens, and only a reload guarantees none of
        // them keeps querying with it. Skipped when already on the login page so a
        // reload cannot wipe the error the operator is reading.
        if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
          window.location.href = '/login'
        }
        return Promise.reject(err)
      }
    }
  )
  return client
}

export const api = createClient()

// ─── Auth ────────────────────────────────────────────────────────────────────

/**
 * Sign-in gets a longer timeout than everything else, because rejecting a bad password
 * is the slowest thing this API does.
 *
 * A rejection is not one round trip. It bcrypts, increments `mfa_failures`, writes a
 * `login_attempts` row and an `AUTH_FAILED` audit entry, then runs the credential-
 * stuffing check — each a separate call to a Postgres pooler in another region.
 * Measured against the live stack: **4.6s, 4.8s, 7.1s** for a wrong password, against a
 * 15s client timeout. That margin is thin enough that a cold JVM or a slow pooler turns
 * an ordinary "wrong password" into a client-side timeout, and the operator is then told
 * the server did not respond — technically true, actively misleading, and the same class
 * of wrong answer as the "invalid credentials" bug this file's classifyFailure() exists
 * to prevent. Observed doing exactly that during an end-to-end run.
 *
 * 45s is not a fix for the latency; it is headroom so the slow path reports its real
 * verdict. The latency itself is worth attacking separately — those writes could be one
 * round trip, or happen after the response.
 */
const AUTH_TIMEOUT_MS = 45_000

/**
 * Backup, restore and backup download get their own, much longer ceiling.
 *
 * These read or write every table in the estate in one request. A full export
 * measured at roughly 5–8s against the live database at ~7,000 rows and 4 MB,
 * and it grows with the register — a restore does the same work plus a safety
 * snapshot, so it is slower still.
 *
 * The 15s default was not merely tight, it was actively wrong: the export
 * completed on the server and wrote its file, then the client gave up and the
 * administrator was shown "Error: timeout of 15000ms exceeded" for a backup that
 * had in fact succeeded. Caught end-to-end, not by reading this file. A
 * long-running action reporting failure on success is the worst possible
 * feedback, because the natural response is to run it again.
 */
const BACKUP_TIMEOUT_MS = 300_000

/**
 * Opening an account and resetting credentials get the same headroom as sign-in,
 * and for the same reason: they are the slowest ordinary writes in the system.
 *
 * Each one bcrypts at cost factor 12, makes several separate round trips to a
 * Postgres pooler in another region, and then hands a letter to the mail service.
 * The default 15s was measured failing: with the welcome e-mail sent inline and a
 * rejected Gmail app password, creation took **15.2s** and the administrator was
 * shown "timeout of 15000ms exceeded" for an account that had been created — then
 * met "badge already issued" when they tried again. The server side is fixed (the
 * send is now bounded and off the request thread, so this measures ~6s), but the
 * ceiling stays generous: a client timeout on a write that succeeded is the worst
 * kind of wrong answer, because the natural response is to repeat it.
 */
const ACCOUNT_TIMEOUT_MS = 45_000

export const authApi = {
  login: (badge_number: string, password: string) =>
    api.post<TokenResponse>('/auth/login', { badge_number, password },
      { timeout: AUTH_TIMEOUT_MS }),

  logout: () => api.post('/auth/logout'),

  refresh: (refresh_token: string) =>
    api.post<TokenResponse>('/auth/refresh', { refresh_token }),

  /**
   * Replace your own password.
   *
   * The counterpart to accounts being opened with a shared temporary password:
   * the holder can make it private without going through an administrator, who
   * would otherwise know the new one too.
   *
   * `sessions_revoked` counts this account's OTHER sessions. The caller's own is
   * deliberately kept, so the tokens in this browser stay valid and doing the
   * right thing does not sign you out.
   *
   * It carries the account ceiling, not the default, because it is the heaviest
   * write in the system: **three** bcrypt operations at cost factor 12 where
   * signing in does one — verify the current password, verify the new one differs,
   * then hash it — around a user load, a save, a revoke-and-evict per other
   * session, and an audit row, each its own round trip to the pooler. On the
   * default 15s that arithmetic was measured failing as "timeout of 15000ms
   * exceeded" on the forced first-password screen, which is the worst place in the
   * product to get a false failure: the change had in fact gone through, but the
   * temporary password it replaced is single-use, so retrying with it could only
   * fail and the holder had no way to know they were already through.
   */
  changePassword: (current_password: string, new_password: string) =>
    api.post<{ changed: boolean; sessions_revoked: number; changed_at: string }>(
      '/auth/change-password', { current_password, new_password },
      { timeout: ACCOUNT_TIMEOUT_MS }),

  /**
   * Ask an administrator to reset a forgotten password.
   *
   * Files a request for a human. It resets nothing, returns no link and issues no
   * token — there is no follow-up call that turns one of these into a credential
   * change, by design. A locked-out operator is verified by telephone and then
   * reset through the ordinary administrative path.
   *
   * **The reply is the same in every case** — known badge, unknown badge,
   * duplicate press, or dropped for flooding — so do not branch on it or try to
   * report anything more specific to the user. Any variation visible here would
   * be a badge-number oracle reachable by anyone with a browser. Show
   * `data.message` and nothing else.
   *
   * No auth header is needed and none is sent that matters: the caller is by
   * definition unable to sign in.
   */
  requestPasswordReset: (data: {
    full_name: string; institution: string; badge_number: string
    email: string; phone: string
  }) => api.post<{ received: boolean; message: string }>(
    '/auth/password-reset-request', data, { timeout: ACCOUNT_TIMEOUT_MS }),
}

/** One row of the forgotten-password queue, as the administration console shows it. */
export interface PasswordResetRequestRow {
  id: string
  /** Self-reported. Typed by somebody the system could not identify. */
  full_name: string
  institution: string
  badge_number: string
  email: string
  phone: string
  ip_address: string | null
  requested_at: string
  status: 'PENDING' | 'HANDLED' | 'DISMISSED'
  /** The server's finding: does any account hold this badge? */
  badge_on_record: boolean
  /** The server's finding: is the stated address the one on that account? */
  email_matches_file: boolean
  /** The name on the matched account, for comparison against `full_name`. */
  account_name: string | null
  matched_user_id: string | null
  reviewed_by_name: string | null
  reviewed_at: string | null
  review_note: string | null
}

// ─── Dashboard stats (institution-scoped via RLS) ────────────────────────────

export const statsApi = {
  getRecentAlerts: (limit = 10) =>
    api.get<{ alerts: Alert[]; total: number }>(`/alerts?limit=${limit}&is_read=false`)
      .then(r => ({ ...r, data: r.data?.alerts ?? [] as Alert[] })),
  getRecentEvents: (limit = 20) =>
    api.get<{ events: IntelligenceEvent[]; total: number }>(`/intelligence/events?limit=${limit}`)
      .then(r => ({ ...r, data: r.data?.events ?? [] as IntelligenceEvent[] })),
}

// ─── Account dashboard ───────────────────────────────────────────────────────

export interface AccountDashboard {
  account: {
    full_name: string; badge_number: string; role: string; institution: string
    clearance_level: string; member_since?: string | null; last_login_at?: string | null
  }
  /** What this account has personally contributed. */
  mine: Record<string, number>
  /** The whole system, with person counters scoped to the caller's clearance. */
  system: Record<string, number>
  activity_trend: { date: string; mine: number; institution: number }[]
  case_status: { name: string; value: number }[]
  suspect_status: { name: string; value: number }[]
  alert_severity: { name: string; value: number }[]
  institution_split: { name: string; value: number }[]
  recent_actions: { at: string; action: string; target_type: string | null; reference: string | null }[]
}

export const accountApi = {
  dashboard: () => api.get<AccountDashboard>('/dashboard/account'),
}

// ─── Suspect amendments (supervised edits) ───────────────────────────────────

export interface AmendmentChange { from: string | null; to: string | null }

export interface Amendment {
  id: string
  suspect_id: string
  suspect_name: string | null
  suspect_reference: string | null
  owning_institution: string | null
  requested_by: string
  requested_by_name: string | null
  requested_by_badge: string | null
  requested_at: string
  reason: string
  changes: Record<string, AmendmentChange>
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN'
  decided_by_name: string | null
  decided_at: string | null
  decision_note: string | null
  applied: boolean
}

export interface AmendmentRights {
  editable: boolean
  can_approve: boolean
  pending_request_id: string | null
  reason: string | null
}

export const amendmentsApi = {
  rights:  (suspectId: string) =>
    api.get<AmendmentRights>(`/suspects/${suspectId}/amendments/rights`),
  history: (suspectId: string) =>
    api.get<Amendment[]>(`/suspects/${suspectId}/amendments`),
  propose: (suspectId: string, changes: Record<string, unknown>, reason: string) =>
    api.post<Amendment>(`/suspects/${suspectId}/amendments`, { changes, reason }),
  queue:   () => api.get<Amendment[]>('/suspects/amendments/queue'),
  mine:    () => api.get<Amendment[]>('/suspects/amendments/mine'),
  approve: (id: string, note?: string) =>
    api.post<Amendment>(`/suspects/amendments/${id}/approve`, { note }),
  reject:  (id: string, note?: string) =>
    api.post<Amendment>(`/suspects/amendments/${id}/reject`, { note }),
  withdraw: (id: string) =>
    api.post<Amendment>(`/suspects/amendments/${id}/withdraw`, {}),
}

// ─── Suspects ────────────────────────────────────────────────────────────────

export const suspectsApi = {
  list: (params?: {
    status?: string; limit?: number; offset?: number; name?: string
    clearance_level?: string; institution?: string
    page?: number; page_size?: number
  }) =>
    api.get<{ suspects: Suspect[]; total: number; page: number; page_size: number }>(
      '/suspects', { params }
    ),
  get: (id: string) => api.get<Suspect>(`/suspects/${id}`),

  /**
   * Photographs and scanned identity documents for one person.
   *
   * `signed_url` is minted per request and expires in five minutes — the
   * `person-media` bucket is private, so there is no durable URL to cache. Do
   * not persist one anywhere; re-fetch when it goes stale.
   */
  media: (id: string) =>
    api.get<PersonMedia[]>(`/suspects/${id}/media`),

  uploadMedia: (
    id: string,
    file: File,
    opts?: { media_type?: PersonMediaType; capture_source?: MediaCaptureSource; is_primary?: boolean },
  ) => {
    const form = new FormData()
    form.append('file', file)
    const params = new URLSearchParams()
    if (opts?.media_type) params.set('media_type', opts.media_type)
    if (opts?.capture_source) params.set('capture_source', opts.capture_source)
    if (opts?.is_primary) params.set('is_primary', 'true')
    const qs = params.toString()
    // Content-Type is deliberately unset: the browser must add the multipart
    // boundary, and setting it by hand produces a body the server cannot parse.
    return api.post<PersonMedia>(`/suspects/${id}/media${qs ? `?${qs}` : ''}`, form)
  },
  getWanted: () =>
    api.get<{ suspects: Suspect[]; total: number }>('/suspects?status=WANTED&limit=50')
      .then(r => ({ ...r, data: r.data?.suspects ?? [] as Suspect[] })),
  create: (data: {
    first_name: string
    last_name: string
    owning_institution: string
    status?: string
    threat_level?: number
    nationality?: string
    clearance_level?: string
    date_of_birth?: string
    gender?: string
    notes?: string
    known_associates?: string[]
    distinguishing_marks?: string
    /**
     * National ID or passport as typed. Hashed server-side and discarded — the
     * digits are never stored, logged or returned. Supplying it is what lets the
     * register recognise a person another institution already recorded, instead
     * of creating a second file for them.
     */
    national_id_or_passport?: string
    /**
     * The shared intake form's 20-field civil profile, persisted to
     * `person_profiles`. Keys are the ones in lib/person-form-schema.ts.
     */
    person_profile?: Record<string, string>
    /**
     * Structured administrative chains. Persisted folded into `notes`, but sent
     * separately so the server can validate them against the official dataset.
     */
    birthplace?: Partial<Record<RwLevel, string>>
    residence?: Partial<Record<RwLevel, string>>
    domicile?: Partial<Record<RwLevel, string>>
    /**
     * Files this as a foreign-origin record through the INTERPOL channel.
     *
     * The server then skips the Rwandan location dataset — a subject resident in
     * Kampala has no Rwandan district — and reads the three chains above as
     * `{ country, province, district, city, street }` free text instead.
     */
    international?: boolean
    country_of_residence?: string
    interpol_file_no?: string
    interpol_notice?: string
  }) => api.post<Suspect>('/suspects', data),
}

// ─── Desertions ──────────────────────────────────────────────────────────────

/**
 * The national desertion register (mandate 2a-2e).
 *
 * Reading follows the case rule — NISS and RNP see every institution's records,
 * everyone else sees their own. That scope is applied server-side in SQL; passing
 * `institution` narrows within it and can never widen it.
 */
export const desertionsApi = {
  list: (params?: {
    institution?: string
    status?: string
    weapon_only?: boolean
    district?: string
    q?: string
    sort?: string
    order?: 'asc' | 'desc'
    page?: number
    page_size?: number
  }) =>
    api.get<{
      desertions: ServiceDesertion[]
      total: number
      page: number
      page_size: number
    }>('/desertions', { params }),

  stats: () =>
    api.get<{
      open_count: number
      armed_count: number
      total_count: number
      longest_days_outstanding: number
    }>('/desertions/stats'),

  get: (id: string) => api.get<ServiceDesertion>(`/desertions/${id}`),

  create: (data: {
    full_name: string
    institution: string
    national_id_or_passport?: string
    date_of_birth?: string
    sex?: string
    nationality?: string
    service_number?: string
    service_rank?: string
    unit?: string
    duty_station?: string
    province?: string
    district?: string
    sector?: string
    last_seen_on_duty?: string
    declared_deserted_at?: string
    weapon_taken?: boolean
    weapon_description?: string
    equipment_taken?: unknown[]
    circumstances?: string
    clearance_level?: string
    mark_wanted?: boolean
    person_profile?: Record<string, string>
  }) => api.post<ServiceDesertion>('/desertions', data),

  update: (id: string, updates: Record<string, unknown>) =>
    api.patch<ServiceDesertion>(`/desertions/${id}`, updates),

  /** Closing requires a reason — the server rejects a blank one. */
  resolve: (id: string, data: {
    status: 'RETURNED' | 'APPREHENDED' | 'DECEASED' | 'CLEARED'
    resolution_notes: string
    clear_wanted?: boolean
  }) => api.post<ServiceDesertion>(`/desertions/${id}/resolve`, data),

  /** This person's service record, for the 360° profile. */
  forSuspect: (suspectId: string) =>
    api.get<ServiceDesertion[]>(`/suspects/${suspectId}/desertions`),
}

// ─── Community threat register ───────────────────────────────────────────────

/**
 * Village leader insecurity reports as first-class register records (mandate 2f).
 *
 * Two audiences on one set of paths. RNP, RIB and NISS hold `community_threat:read`
 * and see the national channel; a village leader holds only `intel:report` and is
 * narrowed IN SQL to the reports they filed, with the escalation flags and review
 * notes elided from their copy. `own_reports_only` on the response says which of the
 * two listings came back — do not infer it from the role.
 *
 * Filing a report is NOT here: it stays on `patrolApi.report`, the form village
 * leaders already use and the one place identity resolution happens.
 */
export const communityApi = {
  list: (params?: {
    status?: string
    insecurity_type?: string
    escalated_only?: boolean
    district?: string
    village?: string
    from?: string
    to?: string
    q?: string
    sort?: string
    order?: 'asc' | 'desc'
    page?: number
    page_size?: number
  }) =>
    api.get<{
      reports: CommunityThreatRecord[]
      total: number
      page: number
      page_size: number
      own_reports_only: boolean
    }>('/community-reports', { params }),

  stats: (village?: string) =>
    api.get<{
      total_count: number
      open_count: number
      escalated_count: number
      known_subject_count: number
      person_count: number
      last_30_days: number
    }>('/community-reports/stats', { params: village ? { village } : undefined }),

  /** Derived from the data — the category vocabulary is free text by design. */
  types: () =>
    api.get<{ insecurity_types: string[] }>('/community-reports/types'),

  get: (id: string) => api.get<CommunityThreatRecord>(`/community-reports/${id}`),

  /**
   * The village leader's own-area register: status only, and bounded to people the
   * community channel itself recorded. `area_source` says whether the area came from
   * the leader's assignment, from where they have filed, or from nothing at all.
   */
  villageRegister: () =>
    api.get<{
      entries: VillageRegisterEntry[]
      total: number
      areas: string[]
      area_source: 'ASSIGNED' | 'REPORTED' | 'NONE'
    }>('/community-reports/village-register'),

  /**
   * The structured community reports naming one person, for the 360° profile.
   *
   * Additive. `suspectsApi.get()` still returns the legacy `community_reports`
   * array off the event notes, and that array is what SuspectDetailModal renders
   * today — P07 migrates writers and readers in separate steps.
   */
  forSuspect: (suspectId: string) =>
    api.get<CommunityThreatRecord[]>(`/suspects/${suspectId}/community-reports`),

  /** Triage. DISMISSED needs review_notes; ESCALATED_TO_CASE needs case_id. */
  review: (id: string, data: {
    status: 'UNDER_REVIEW' | 'ACTIONED' | 'DISMISSED' | 'ESCALATED_TO_CASE'
    review_notes?: string
    case_id?: string
  }) => api.patch<CommunityThreatRecord>(`/community-reports/${id}`, data),
}

// ─── Transit ─────────────────────────────────────────────────────────────────

/**
 * The movement register (mandate 2a) — who is going where, and when.
 *
 * `create` returns an `adverse_check` when the register holds something against
 * the subject. Callers MUST surface it: recording a wanted person as an ordinary
 * traveller and moving on is the failure this register exists to prevent.
 */
export const transitApi = {
  list: (params?: {
    status?: string
    adverse_only?: boolean
    origin_district?: string
    destination_district?: string
    since?: string
    q?: string
    sort?: string
    order?: 'asc' | 'desc'
    page?: number
    page_size?: number
  }) =>
    api.get<{
      transits: TransitRecord[]
      total: number
      page: number
      page_size: number
    }>('/transit', { params }),

  stats: () =>
    api.get<{
      today_count: number
      high_risk_count: number
      in_transit_count: number
      top_destinations: { district: string; journeys: number }[]
    }>('/transit/stats'),

  get: (id: string) => api.get<TransitRecord>(`/transit/${id}`),

  create: (data: {
    full_name: string
    national_id_or_passport?: string
    date_of_birth?: string
    sex?: string
    nationality?: string
    origin?: Partial<Record<RwLevel, string>>
    destination?: Partial<Record<RwLevel, string>>
    origin_description?: string
    destination_description?: string
    origin_lat?: number
    origin_lng?: number
    destination_lat?: number
    destination_lng?: number
    mode_of_travel?: string
    carrier_name?: string
    vehicle_plate?: string
    departure_at?: string
    expected_arrival_at?: string
    purpose?: string
    risk_assessment?: number
    risk_notes?: string
    clearance_level?: string
    person_profile?: Record<string, string>
  }) => api.post<TransitRecord>('/transit', data),

  update: (id: string, updates: Record<string, unknown>) =>
    api.patch<TransitRecord>(`/transit/${id}`, updates),

  /** This person's movement timeline, for the 360° profile. */
  forSuspect: (suspectId: string) =>
    api.get<TransitRecord[]>(`/suspects/${suspectId}/transits`),
}

// ─── Convocations ────────────────────────────────────────────────────────────

/**
 * The convocation register (mandate 2c).
 *
 * `clear` ERASES — the convocation row, and the registry person with it when this
 * summons was the only reason they were recorded. The response deliberately does
 * not name the person; do not log or display anything from it beyond the summons
 * reference, or the identity ends up in the places the erasure removed it from.
 */
export const convocationsApi = {
  list: (params?: {
    status?: string
    overdue_only?: boolean
    issuing_office?: string
    q?: string
    sort?: string
    order?: 'asc' | 'desc'
    page?: number
    page_size?: number
  }) =>
    api.get<{
      convocations: ConvocationRecord[]
      total: number
      page: number
      page_size: number
    }>('/convocations', { params }),

  stats: () =>
    api.get<{
      issued_count: number
      outstanding_count: number
      complied_count: number
      escalated_count: number
      longest_overdue_days: number
    }>('/convocations/stats'),

  get: (id: string) => api.get<ConvocationRecord>(`/convocations/${id}`),

  issue: (data: {
    full_name: string
    issuing_office: string
    convocation_reference: string
    report_by: string
    national_id_or_passport?: string
    date_of_birth?: string
    sex?: string
    nationality?: string
    delivery_method?: string
    service_proof?: string
    subject_matter?: string
    province?: string
    district?: string
    sector?: string
    clearance_level?: string
    person_profile?: Record<string, string>
  }) => api.post<ConvocationRecord>('/convocations', data),

  /** They presented themselves. They stop reading as adverse from this moment. */
  recordAppearance: (id: string, data: { appeared_at?: string; notes?: string }) =>
    api.patch<ConvocationRecord>(`/convocations/${id}`, data),

  /** Found not guilty — erases. Irreversible. */
  clear: (id: string, data: { reason: string }) =>
    api.post<{
      erased: boolean
      convocation_reference: string
      registry_record_deleted: boolean
      note: string
    }>(`/convocations/${id}/clear`, data),

  escalate: (id: string, data: {
    reason: string
    case_id?: string
    case_title?: string
    category?: string
    clearance_level?: string
  }) => api.post<ConvocationRecord>(`/convocations/${id}/escalate`, data),
}

// ─── Intelligence events ─────────────────────────────────────────────────────

export const intelligenceApi = {
  listEvents: (params?: {
    source_tag?: string; limit?: number; officer_id?: string; suspect_id?: string
    criminal_record_found?: boolean; alert_generated?: boolean; has_location?: boolean
    institution?: string; since?: string
    q?: string; sort?: string; order?: 'asc' | 'desc'
    page?: number; page_size?: number
  }) =>
    api.get<{ events: IntelligenceEvent[]; total: number; page: number; page_size: number }>(
      '/intelligence/events', { params }
    ),
  getEvent: (id: string) => api.get<IntelligenceEvent>(`/intelligence/events/${id}`),
  acknowledgeAlert: (alertId: string) => api.patch(`/alerts/${alertId}/read`),
  getVillageEvents: (limit = 30) =>
    api.get<{ events: IntelligenceEvent[]; total: number }>(
      `/intelligence/events?institution=VILLAGE_LEADER&criminal_record_found=true&limit=${limit}`
    ).then(r => ({ ...r, data: r.data?.events ?? [] as IntelligenceEvent[] })),

  getAlertEvents: (windowHours = 24, limit = 100) => {
    const since = new Date(Date.now() - windowHours * 60 * 60 * 1000).toISOString()
    return api.get<{ events: IntelligenceEvent[]; total: number }>(
      `/intelligence/events?alert_generated=true&has_location=true&since=${encodeURIComponent(since)}&limit=${limit}`
    ).then(r => ({ ...r, data: r.data?.events ?? [] as IntelligenceEvent[] }))
  },
}

// ─── Clearance check (P10, mandate clause 7) ─────────────────────────────────

/**
 * "Is this person clear?" — the one question every role in the country asks, of
 * one endpoint.
 *
 * Exactly one identifier per call. Sending two is refused server-side rather
 * than silently preferring one, so the audit row is never ambiguous about which
 * space was probed.
 *
 * There is no tier parameter and there must never be one: the server chooses
 * the disclosure level from the caller's permissions and clearance. A tier the
 * client can ask for is a tier an attacker can ask for.
 */
export const clearanceApi = {
  check: (
    identifier: Partial<Record<ClearanceMethod, string>>,
    location?: { lat?: number | null; lng?: number | null; description?: string },
  ) =>
    api.post<ClearanceCheckResult>('/clearance-check', {
      ...identifier,
      location_lat: location?.lat ?? null,
      location_lng: location?.lng ?? null,
      location_description: location?.description ?? null,
    }),
}

// ─── Patrol (Village Leader) ──────────────────────────────────────────────────

export const patrolApi = {
  checkNid: (nid: string, location?: { lat: number; lng: number; description?: string }) =>
    api.post<{
      found: boolean
      classification?: { status: string; threat_level: number; owning_institution: string }
    }>('/patrol/check', {
      nid,
      location_lat: location?.lat ?? null,
      location_lng: location?.lng ?? null,
      location_description: location?.description ?? null,
    }),

  screen: (query: string, location?: { lat: number; lng: number; description?: string }) =>
    api.post<{
      found: boolean
      matches?: { status: string; threat_level: number | null; owning_institution: string }[]
    }>('/patrol/screen', {
      query,
      location_lat: location?.lat ?? null,
      location_lng: location?.lng ?? null,
      location_description: location?.description ?? null,
    }),

  myReports: (limit = 50) =>
    api.get<{ events: IntelligenceEvent[]; total: number }>('/patrol/report', { params: { limit } }),

  submitReport: (data: {
    person_name?: string
    person?: Record<string, string>
    description: string
    insecurity_type: string
    location_lat?: number | null
    location_lng?: number | null
    /** Structured administrative chain of where the activity happens. */
    location?: Partial<Record<RwLevel, string>>
    location_description?: string
    file_urls?: string[]
  }) => api.post<{ suspect_id?: string | null; matched_existing_record?: boolean } & Record<string, unknown>>('/patrol/report', data),
}

// ─── Location (TOP SECRET — role-gated by RLS on server) ─────────────────────

export const locationApi = {
  getSuspectMovement: (suspectId: string, justification: string) =>
    api.get<LocationRecord[]>(`/location/suspect/${suspectId}?justification=${encodeURIComponent(justification)}`),
  getRecentLocations: () =>
    api.get<{ records: LocationRecord[]; total: number }>('/location/recent')
      .then(r => ({ ...r, data: r.data?.records ?? [] as LocationRecord[] })),
}


// ─── Cases ───────────────────────────────────────────────────────────────────

export const casesApi = {
  list: (params?: {
    status?: string; category?: string; institution?: string; clearance_level?: string
    /** `'me'` resolves server-side to the authenticated officer. */
    lead_officer_id?: string
    q?: string; sort?: string; order?: 'asc' | 'desc'
    limit?: number; page?: number; page_size?: number
  }) =>
    api.get<{ cases: Case[]; total: number; page: number; page_size: number }>(
      '/cases', { params }
    ),
  get: (id: string) =>
    api.get<Case & {
      category?: string
      summary?: string
      incident_date?: string
      location_name?: string
      suspects?: Array<{
        id: string
        full_name: string
        ims_reference: string
        status: string
        threat_level?: string
        role?: string
        added_at?: string
      }>
    }>(`/cases/${id}`),
  create: (data: {
    title: string
    lead_institution: string
    category?: string
    status?: string
    clearance_level?: string
    summary?: string
    incident_date?: string
    location_name?: string
  }) => api.post<Case>('/cases', data),
}

// ─── SIEM (NISS/SIEM_ANALYST only — blocked by RLS otherwise) ────────────────

export const siemApi = {
  getEvents: (limit = 50) =>
    api.get<{ events: SiemEvent[]; total: number }>(`/siem/events?limit=${limit}`)
      .then(r => ({ ...r, data: r.data?.events ?? [] as SiemEvent[] })),
  review: (eventId: string, notes: string) =>
    api.patch(`/siem/events/${eventId}/review`, { notes }),
}

// ─── Alerts ───────────────────────────────────────────────────────────────────

export const alertsApi = {
  list: (params?: { severity?: string; is_read?: boolean; requires_action?: boolean; limit?: number }) =>
    api.get<{ alerts: Alert[]; total: number }>('/alerts', { params }),
  markRead: (alertId: string) => api.patch(`/alerts/${alertId}/read`),
  share: (alertId: string, body: { target_institution: string; instructions: string }) =>
    api.post<{ shared_alert_id: string; target: string }>(`/alerts/${alertId}/share`, body),
}

// ─── Warrants ─────────────────────────────────────────────────────────────────

export const warrantsApi = {
  list: (params?: { active?: boolean; priority?: string; limit?: number }) =>
    api.get<{ warrants: Record<string, unknown>[]; total: number }>('/warrants', { params }),
  create: (data: {
    suspect_id: string
    charges: string
    warrant_type?: string
    issued_by_court?: string
    case_reference?: string
    expires_at?: string
    priority?: string
    notes?: string
  }) => api.post<Record<string, unknown>>('/warrants', data),
}

// ─── Corrections ──────────────────────────────────────────────────────────────

export const correctionsApi = {
  list: (params?: {
    custody_status?: string; facility_name?: string; threat_level?: number
    q?: string; sort?: string; order?: 'asc' | 'desc'
    page?: number; page_size?: number; limit?: number
  }) =>
    api.get<{
      records: Record<string, unknown>[]
      total: number; page: number; page_size: number
    }>('/corrections', { params }),
  get: (id: string) =>
    api.get<Record<string, unknown>>(`/corrections/${id}`),
  create: (data: Record<string, unknown>) =>
    api.post<Record<string, unknown>>('/corrections', data),
  update: (id: string, data: Record<string, unknown>) =>
    api.patch<Record<string, unknown>>(`/corrections/${id}`, data),
  release: (id: string) =>
    api.delete<{ released: boolean; id: string }>(`/corrections/${id}`),
  stats: () => api.get<CustodyStats>('/corrections/stats'),
  events: (params?: {
    event_type?: string; facility?: string; q?: string
    order?: 'asc' | 'desc'; page?: number; page_size?: number
  }) =>
    api.get<{
      events: CustodyEvent[]; total: number; page: number; page_size: number
      counts: Record<string, number>; facilities: string[]
    }>('/corrections/events', { params }),
}


// ─── Audit log ───────────────────────────────────────────────────────────────

export const auditApi = {
  list: (params?: {
    page?: number; limit?: number
    actor_id?: string; actor_name?: string; actor_badge?: string
    action?: string; event_type?: string
    target_type?: string; target_id?: string
    institution?: string; from?: string; to?: string
  }) =>
    api.get<{ entries: Record<string, unknown>[]; total: number; action_counts: Record<string, number> }>(
      '/audit', { params }
    ),
}

// ─── Team roster ──────────────────────────────────────────────────────────────

export interface TeamMember {
  id: string
  badge_number: string
  full_name: string
  role: string
  institution: string
  clearance_level: string
  active: boolean
  last_login_at: string | null
  active_cases: number
}

export const teamApi = {
  list: (institution?: string) =>
    api.get<{ institution: string; members: TeamMember[]; total_open_cases: number }>(
      '/team', { params: institution ? { institution } : undefined }
    ),
}

// ─── Admin Portal ─────────────────────────────────────────────────────────────

export interface AdminUser {
  id: string
  badge_number: string
  full_name: string
  /** Where this account's credentials were sent, and where a reset would go. */
  email: string
  role: string
  clearance_level: string
  institution: string
  active: boolean
  locked: boolean
  mfa_failures: number
  last_login_at: string | null
  created_at: string
  /** Who opened the account. Null for accounts created before this was recorded. */
  created_by_name?: string | null
  created_by_badge?: string | null
  /**
   * Whether the viewing administrator may act on this account. False for an account
   * cleared above them, or outside their institution. The server enforces the same
   * rule on every mutating call — this only tells the UI what to grey out.
   */
  manageable?: boolean
  unmanageable_reason?: string
}

/** One institution's account-delegation grant, as the admin panel shows it. */
export interface InstitutionDelegation {
  institution: string
  enabled: boolean
  /** Ceiling for this institution. A leader is still capped by their own clearance. */
  max_clearance: string
  granted_by_name: string | null
  granted_by_badge: string | null
  granted_at: string | null
  note: string | null
  updated_at: string
}

/**
 * The caller's own administrative reach.
 *
 * Asked for before drawing any account form, so the menus cannot offer a role or a
 * clearance the server would refuse.
 */
export interface AdminScope {
  estate_wide: boolean
  /** The one institution a delegate may touch; null when estate-wide. */
  institution: string | null
  actor_clearance: string
  /** Lower of the caller's own clearance and their institution's ceiling. */
  max_grantable_clearance: string
  grantable_clearances: string[]
  assignable_roles: string[]
}

/** One `{name, value}` row of a grouped count, ordered largest first by SQL. */
export interface StatSlice { name: string; value: number }

export interface EstateStatistics {
  summary: {
    users_total: number; users_active: number; users_disabled: number; users_locked: number
    institutions: number
    cases_total: number; cases_open: number; cases_closed: number
    suspects_total: number; suspects_wanted: number; suspects_in_custody: number
    warrants_active: number; alerts_unread: number; alerts_critical: number
    records_total: number; registers_present: number
    audit_events_total: number; audit_events_24h: number; audit_events_7d: number
  }
  registers: Array<{ name: string; table: string; count: number; present: boolean }>
  users_by_institution: StatSlice[]
  users_by_role: StatSlice[]
  users_by_clearance: StatSlice[]
  cases_by_status: StatSlice[]
  cases_by_category: StatSlice[]
  cases_by_institution: StatSlice[]
  suspects_by_status: StatSlice[]
  suspects_by_institution: StatSlice[]
  alerts_by_severity: StatSlice[]
  records_by_institution: Array<{
    name: string; suspects: number; cases: number; warrants: number; total: number
  }>
  usage_daily: Array<{ day: string; label: string; events: number; actors: number }>
  /**
   * Ordinary least squares of daily action count on day index: `y = a + b·x`.
   *
   * The dispersion fields are not optional decoration. A slope quoted without its
   * standard error, t, p and confidence interval cannot be judged — a rising line
   * through pure noise looks identical to a real trend until you see whether the
   * interval excludes zero.
   */
  usage_trend: {
    available: boolean
    reason?: string
    /** Human-readable model and axis meanings, so the chart can label itself. */
    model?: string; x_meaning?: string; y_meaning?: string
    intercept?: number; slope?: number
    r?: number; r2?: number
    slope_se?: number; t_statistic?: number; df?: number
    /** Two-tailed, floored at 0.0001 — see `p_below_threshold`. */
    p_value?: number; p_below_threshold?: boolean; significant_at_05?: boolean
    residual_se?: number; slope_ci_low?: number; slope_ci_high?: number
    mean_per_day?: number; min_per_day?: number; max_per_day?: number
    total_events?: number
    days?: number; direction?: 'RISING' | 'FALLING' | 'STEADY'
    start?: number; end?: number
  }
}

export interface BackupFile {
  id: string
  filename: string
  size_bytes: number
  created_at: string
  table_count: number
  row_count: number
  checksum: string
  note: string | null
}

export interface RestorePlan {
  dry_run: boolean
  backup_id: string
  created_at: string
  tables: Array<{ table: string; rows_in_backup: number; rows_now: number }>
  /** Parent-first write order, derived from the foreign-key graph. */
  order: string[]
  warnings: string[]
  rows_to_insert: number
  rows_to_delete: number
}

export interface AdminSession {
  id: string
  user_id: string
  full_name: string | null
  badge_number: string | null
  institution: string | null
  role: string | null
  ip_address: string | null
  device_type: string | null
  browser: string | null
  os: string | null
  country_name: string | null
  country_code: string | null
  city: string | null
  is_vpn: boolean
  is_proxy: boolean
  current_page: string | null
  created_at: string
  last_active_at: string | null
  expires_at: string
  revoked: boolean
}

export interface SecurityIncident {
  id: string
  incident_type: string
  severity: 'MEDIUM' | 'HIGH' | 'CRITICAL'
  badge_number: string | null
  full_name: string | null
  institution: string | null
  ip_address: string | null
  country_code: string | null
  country_name: string | null
  city: string | null
  description: string
  auto_blocked: boolean
  resolved: boolean
  resolved_at: string | null
  resolution_notes: string | null
  created_at: string
  alert_id: string | null
}

export interface SystemControl {
  key: string
  value: string
  description: string | null
  set_at: string
}

export interface AdminAnalytics {
  summary: {
    /** Distinct active user accounts — not sessions. */
    total_active_users: number
    /** Live sessions; one user may hold several. */
    active_sessions: number
    /** Successful sign-ins only. */
    total_logins_24h: number
    failed_logins_24h: number
    unresolved_incidents: number
  }
  /** True when a chart dataset hit `chart_row_limit` and is missing history. */
  charts_truncated: boolean
  chart_row_limit: number
  daily_logins: Array<{ date: string; success: number; failed: number }>
  by_institution: Array<{ name: string; value: number }>
  by_role: Array<{ name: string; value: number }>
  by_incident_type: Array<{ name: string; value: number }>
  top_pages: Array<{ path: string; visits: number }>
  daily_incidents: Array<{ date: string; count: number }>
  sessions_by_institution: Array<{ name: string; value: number }>
  hourly_heatmap: Array<{ day: string; hour: number; value: number }>
}

export const adminPortalApi = {
  // Users
  listUsers: () =>
    api.get<{ users: AdminUser[] }>('/admin/users'),
  getUser: (id: string) =>
    api.get<{
      user: AdminUser
      sessions: AdminSession[]
      login_attempts: Array<{ id: string; success: boolean; ip_address: string | null; device_type: string | null; browser: string | null; os: string | null; country_name: string | null; city: string | null; failure_reason: string | null; attempted_at: string }>
      page_visits: Array<{ id: string; page_path: string; page_title: string | null; entered_at: string; left_at: string | null; duration_seconds: number | null }>
    }>(`/admin/users/${id}`),
  /** Disabling or locking also revokes the user's live sessions. */
  updateUser: (id: string, data: { active?: boolean; locked?: boolean }) =>
    api.patch<{ updated: boolean; sessions_revoked: number }>(`/admin/users/${id}`, data),
  /**
   * Open a new account.
   *
   * `institution` is optional — the role decides it. Send it only to have the
   * pairing checked; a mismatch is a 400 rather than a silent refiling.
   *
   * `password` is optional too. Omit it and the account is opened with the
   * system's standard temporary password, which the new operator receives by
   * e-mail together with their badge number — so `email` is how they are let in,
   * not just a contact detail.
   *
   * Check `email_sent` on the reply. False does not mean the account failed; it
   * means the letter did not go out and the administrator has to pass the
   * credentials on themselves.
   */
  createUser: (data: {
    full_name: string; badge_number: string; email: string; phone?: string
    role: string; clearance_level: string; institution?: string; password?: string
  }) => api.post<{
    created: boolean; user: AdminUser
    email: string; email_sent: boolean
    /**
     * Which password the account was opened with — never what it is, and never
     * the word either: no endpoint
     * echoes a password back, and `verify-admin-console.js` asserts the response
     * does not so much as contain the word.
     */
    credential_source: 'SYSTEM_DEFAULT' | 'SET_BY_ADMINISTRATOR'
  }>('/admin/users', data, { timeout: ACCOUNT_TIMEOUT_MS }),
  /**
   * Change role, clearance, or both — one endpoint because they are one decision,
   * and both ride inside the token. Either change revokes live sessions so it
   * applies at once rather than whenever the token happens to expire.
   */
  changeAccess: (id: string, data: { role?: string; clearance_level?: string }) =>
    api.patch<{
      updated: boolean; role: string; clearance_level: string; institution?: string
      previous_role?: string; previous_clearance_level?: string
      sessions_revoked: number; unchanged?: boolean
    }>(`/admin/users/${id}/permissions`, data),
  /**
   * Set a new password on someone else's account.
   *
   * `new_password` may be omitted to fall back to the standard temporary one.
   * Either way the holder is e-mailed what their password now is, so it no
   * longer has to be conveyed by hand.
   */
  resetCredentials: (id: string, new_password?: string) =>
    api.post<{
      reset: boolean; sessions_revoked: number; email_sent: boolean; email: string
      credential_source: 'SYSTEM_DEFAULT' | 'SET_BY_ADMINISTRATOR'
    }>(`/admin/users/${id}/reset`, { new_password }, { timeout: ACCOUNT_TIMEOUT_MS }),

  // Forgotten-password requests — the queue behind the sign-in screen's link.
  /**
   * The queue. `include_reviewed` adds the closed ones, which are kept as evidence:
   * a dismissed request is a record that somebody asked about an account.
   */
  listPasswordResetRequests: (includeReviewed = false) =>
    api.get<{ requests: PasswordResetRequestRow[]; pending: number; total: number }>(
      `/admin/password-reset-requests?include_reviewed=${includeReviewed}`),
  /**
   * Close one.
   *
   * **Neither status changes a password.** `HANDLED` records that an administrator
   * dealt with the person; the credential is reset separately via
   * `resetCredentials`, so that "I rang them and it was not them" can be recorded
   * as what it is rather than as a success.
   */
  reviewPasswordResetRequest: (id: string, status: 'HANDLED' | 'DISMISSED', note?: string) =>
    api.patch<{ id: string; status: string; message: string }>(
      `/admin/password-reset-requests/${id}`, { status, note }),

  // Account delegation — letting an institution's leaders open their own accounts.
  /** Every institution's grant. SYSTEM_ADMIN only (`admin:users`). */
  listDelegations: () =>
    api.get<{
      delegations: InstitutionDelegation[]
      clearance_levels: string[]
      leader_roles: string[]
    }>('/admin/delegations'),
  /**
   * Grant, revoke, or re-ceiling one institution. Send any subset of the three
   * fields. A ceiling above the administrator's own clearance is refused.
   */
  updateDelegation: (institution: string,
                     data: { enabled?: boolean; max_clearance?: string; note?: string }) =>
    api.patch<{ updated: boolean; delegation: InstitutionDelegation }>(
      `/admin/delegations/${institution}`, data),
  /** What the signed-in administrator may hand out. Both kinds of admin may call it. */
  myScope: () => api.get<AdminScope>('/admin/delegations/me'),

  /**
   * Estate-wide statistics for the dashboard. Every figure is a live count taken
   * at request time — nothing here is cached or estimated.
   */
  getStatistics: () => api.get<EstateStatistics>('/admin/statistics'),

  // Backup and recovery — SYSTEM_ADMIN only (`admin:backup`).
  listBackups: () =>
    api.get<{ backups: BackupFile[]; confirmation_phrase: string }>('/admin/backups'),
  createBackup: (note?: string) =>
    api.post<BackupFile>('/admin/backups', { note }, { timeout: BACKUP_TIMEOUT_MS }),
  deleteBackup: (id: string) =>
    api.delete<{ deleted: boolean; id: string }>(`/admin/backups/${id}`),
  downloadBackup: (id: string) =>
    api.get<Blob>(`/admin/backups/${id}/download`,
      { responseType: 'blob', timeout: BACKUP_TIMEOUT_MS }),
  /**
   * With `dry_run` the checksum, schema comparison and lockout guard all run and
   * the plan comes back, but nothing is written. Always offer this first.
   */
  restoreBackup: (id: string, opts: { dry_run: boolean; confirm?: string }) =>
    api.post<RestorePlan>(`/admin/backups/${id}/restore`, opts,
      { timeout: BACKUP_TIMEOUT_MS }),

  // Sessions
  /** `count` is the true number of live sessions; `sessions` is capped by `limit`. */
  getSessions: (params?: { institution?: string; limit?: number }) =>
    api.get<{ sessions: AdminSession[]; count: number; returned: number; truncated: boolean }>(
      '/admin/sessions', { params },
    ),

  // Security incidents
  /** `count` is the true number of incidents in this state; the list is capped by `limit`. */
  getIncidents: (resolved = false, limit = 50) =>
    api.get<{ incidents: SecurityIncident[]; count: number; returned: number; truncated: boolean }>(
      `/admin/security?resolved=${resolved}&limit=${limit}`,
    ),
  resolveIncident: (id: string, resolution_notes?: string) =>
    api.post<{ resolved: boolean }>(`/admin/security/${id}/resolve`, { resolution_notes }),

  // System controls
  getControls: () =>
    api.get<{ controls: SystemControl[]; state: Record<string, unknown> }>('/admin/controls'),
  applyControl: (action: string, target?: string, value?: unknown) =>
    api.post<{ applied: boolean; action: string; target?: string }>('/admin/controls', { action, target, value }),

  // Analytics
  getAnalytics: () =>
    api.get<AdminAnalytics>('/admin/analytics'),

  // System health
  getHealth: () =>
    api.get<{
      status: 'OPERATIONAL' | 'DEGRADED' | 'LOCKED' | 'ALERT'
      db_healthy: boolean
      db_latency_ms: number
      system_locked: boolean
      active_sessions: number
      total_active_users: number
      total_locked_users: number
      logins_24h: number
      failed_24h: number
      open_incidents: { CRITICAL: number; HIGH: number; MEDIUM: number; total: number }
      service_statuses: { key: string; label: string; enabled: boolean }[]
      locked_institutions: { inst: string; locked_at: string }[]
      last_login: { attempted_at: string; badge_number: string; full_name: string; institution: string } | null
      last_audit: { event_timestamp: string; event_type: string; actor_name: string; actor_institution: string } | null
      checked_at: string
      response_time_ms: number
    }>('/admin/health'),

  // Page visit tracking
  trackPageEnter: (page_path: string, page_title?: string) =>
    api.post<{ recorded: boolean; visit_id: string | null }>('/admin/page-visits', { event: 'enter', page_path, page_title }),
  trackPageLeave: (page_path: string, visit_id: string) =>
    api.post<{ recorded: boolean }>('/admin/page-visits', { event: 'leave', page_path, visit_id }),

  // Single-session termination (lighter than revoke-access which locks the account)
  revokeSession: (sessionId: string) =>
    api.delete<{ revoked: boolean; session_id: string }>(`/admin/sessions/${sessionId}`),
}

// Legacy stub kept for backward compat
export const adminApi = {
  /** Active NISS directors other than the caller, eligible to co-sign a lockdown. */
  getLockdownCosigners: () =>
    api.get<{
      directors: Array<{
        id: string
        full_name: string
        badge_number: string | null
        last_login_at: string | null
      }>
      total: number
    }>('/admin/emergency-lockdown'),
  emergencyLockdown: (secondDirectorId: string, reason: string) =>
    api.post('/admin/emergency-lockdown', { second_director_id: secondDirectorId, reason }),
  revokeAccess: (targetUserId: string, reason: string) =>
    api.post('/admin/revoke-access', { target_user_id: targetUserId, reason }),
}

// ─── Field Reports ────────────────────────────────────────────────────────────

export interface WebFieldReport {
  id: string
  agent_id: string
  agent_name?: string
  agent_badge?: string
  agent_institution?: string
  agent_role?: string
  title: string
  category: string
  description: string
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
  incident_date: string
  notes?: string
  location_lat?: number | null
  location_lng?: number | null
  location_description?: string
  assigned_to?: string[]
  status: string
  alert_id?: string
  intelligence_event_id?: string
  media_urls?: string[]
  created_at: string
  // `tracking_session_id` and the nested `tracking_session` were removed in P08.
  // The server no longer emits either; a report is an incident, not a leash.
}

export const fieldReportsApi = {
  list: (params?: { status?: string; priority?: string; limit?: number }) =>
    api.get<{ reports: WebFieldReport[]; total: number }>('/field-reports', { params }),
  get: (id: string) =>
    api.get<WebFieldReport>(`/field-reports/${id}`),
  assign: (id: string, assigned_to: string[], status?: string) =>
    api.patch<{ id: string; status: string; assigned_to: string[] }>(
      `/field-reports/${id}/assign`,
      { assigned_to, status }
    ),
}

// ─── Officer rescue / agent tracking — REMOVED (P08) ─────────────────────────
//
// `sosApi`, `agentTrackingApi`, `heartbeatApi` and the `ActiveAgent` type lived
// here. The subsystem protected officers rather than the public and sat outside
// the prevention-and-tracking mandate, so it is gone from every layer: client,
// routes, both stacks, mobile and the permission matrix.
//
// `alertsApi` is untouched — CRITICAL alerts are still raised, listed and
// acknowledged. What went is the duress channel and the live GPS following of
// the officer who triggered it.

// ─── Border Identity Verification ────────────────────────────────────────────

export interface BorderVerifyPayload {
  doc_type: 'NATIONAL_ID' | 'PASSPORT' | 'REFUGEE_CARD' | 'DRIVERS_LICENSE' | 'OTHER'
  doc_number?: string | null
  full_name?: string | null
  first_name?: string | null
  last_name?: string | null
  date_of_birth?: string | null
  nationality?: string | null
  gender?: string | null
  expiry_date?: string | null
  issuing_country?: string | null
  issuing_authority?: string | null
  mrz_line1?: string | null
  mrz_line2?: string | null
  raw_ocr_text?: string | null
  scan_method?: 'OCR_AUTO' | 'OCR_ASSISTED' | 'MANUAL' | 'QR_CODE'
  ocr_confidence?: number | null
  scan_failed?: boolean
  scan_failure_reason?: string | null
  border_post?: string | null
  location_lat?: number | null
  location_lng?: number | null
  device_type?: string | null
  device_info?: string | null
  notes?: string | null
}

export interface BorderVerifyResult {
  verification_id: string
  verification_status: 'CLEAN' | 'FLAGGED' | 'EXPIRED_DOC' | 'SCAN_FAILED' | 'MANUAL_REVIEW'
  risk_level: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
  doc_expired: boolean
  suspect_match: boolean
  warrant_match: boolean
  watchlist_match: boolean
  interpol_match: boolean
  alert_id: string | null
  suspect: {
    id: string; ims_reference: string; first_name: string; last_name: string
    status: string; threat_level: number; date_of_birth: string | null
    nationality: string | null; passport_number: string | null
    active_warrants: { id: string; warrant_type: string; charges: string; issued_at: string }[]
  } | null
  verified_at: string
}

export interface BorderVerification {
  id: string
  doc_type: string
  doc_number: string | null
  full_name: string | null
  nationality: string | null
  expiry_date: string | null
  scan_method: string
  scan_failed: boolean
  verification_status: string
  risk_level: string
  suspect_match: boolean
  warrant_match: boolean
  watchlist_match: boolean
  interpol_match: boolean
  border_post: string | null
  badge_number: string
  device_type: string | null
  verified_at: string
}

export const borderVerifyApi = {
  verify: (payload: BorderVerifyPayload) =>
    api.post<BorderVerifyResult>('/border/verify', payload),

  listVerifications: (params?: {
    page?: number; limit?: number; status?: string
    doc_type?: string; mine?: boolean; from?: string; to?: string
  }) => api.get<{
    verifications: BorderVerification[]
    total: number; page: number; limit: number; pages: number
  }>('/border/verifications', { params }),
}

// ─── Policy Agreement ─────────────────────────────────────────────────────────

export interface PolicyDocument {
  id: string
  policy_type: 'TERMS_OF_SERVICE' | 'PRIVACY_POLICY' | 'SECURITY_POLICY' | 'LOCATION_SHARING_POLICY'
  version: number
  title: string
  summary: string
  content: string
  is_active: boolean
  effective_date: string
  created_by: string | null
  created_by_name: string | null
  created_at: string
  acceptance_count?: number
}

export interface PolicyAcceptance {
  id: string
  full_name: string | null
  badge_number: string | null
  institution: string | null
  role: string | null
  accepted_at: string
  ip_address: string | null
  device_info: string | null
  gps_lat: number | null
  gps_lng: number | null
}

export const policyApi = {
  getPending: () =>
    api.get<{
      pending: PolicyDocument[]
      all_accepted: boolean
      total_policies: number
      accepted_count: number
    }>('/policies/pending'),

  accept: (policy_ids: string[]) =>
    api.post<{ accepted: number; policy_types: string[] }>('/policies/accept', { policy_ids }),
}

export const adminPolicyApi = {
  list: () =>
    api.get<{ policies: PolicyDocument[]; total: number }>('/admin/policies'),

  create: (data: {
    policy_type: string
    title: string
    summary: string
    content: string
    effective_date?: string
  }) => api.post<{ policy: PolicyDocument }>('/admin/policies', data),

  update: (id: string, data: {
    title?: string
    summary?: string
    content?: string
    effective_date?: string
  }) => api.patch<{ policy: PolicyDocument }>(`/admin/policies/${id}`, data),

  get: (id: string) =>
    api.get<{ policy: PolicyDocument; acceptances: PolicyAcceptance[]; acceptance_count: number }>(
      `/admin/policies/${id}`
    ),
}

// ─── User preferences (theme) ────────────────────────────────────────────────

export interface UserPreferences {
  /** 'light' | 'dark' | 'system', or null when the account has never chosen. */
  theme: string | null
  settings?: Record<string, unknown>
  updated_at?: string | null
  /**
   * False when database/user_preferences_migration.sql has not been applied.
   * The caller keeps working off localStorage; only cross-device sync is lost.
   */
  persisted: boolean
}

export const preferencesApi = {
  get: () => api.get<UserPreferences>('/me/preferences'),

  update: (data: { theme: string }) =>
    api.patch<{ theme: string; persisted: boolean }>('/me/preferences', data),
}
