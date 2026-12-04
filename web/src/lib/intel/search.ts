import type { SearchHit, SearchFilters, GraphNode, QueryKind, Provenance } from './types'
import { nodeId } from './types'
import {
  classifyQuery, normalizePhone, normalizeEmail, normalizeNid, hashNid, maskNid,
  normalizePassport, normalizePlate, formatPhone, nameKey, nameSimilarity,
  placeKey, FUZZY_MIN,
} from './identity'
import { canRead, redactNode } from './access'
import type { IntelContext } from './graph'
import type { RosterEntry } from './registry'

// ---------------------------------------------------------------------------
// Unified intelligence search — spec §1.
//
// One query string is classified into every identifier kind it could plausibly
// be, and each kind runs its own lookup. Results are merged onto graph nodes
// and scored, so a single search box handles a name, an NID, a phone number, a
// plate, a case reference and a district without the user choosing a mode.
//
// Scoping: the search deliberately does NOT restrict to the caller's own
// institution (spec §1). It restricts to what the caller's *permissions* allow,
// which is enforced per-record by access.ts. Records the caller may not read
// still appear as restricted stubs so a cross-institution lead is never
// silently invisible.
// ---------------------------------------------------------------------------

const DEFAULT_LIMIT = 40
const PER_KIND_LIMIT = 25

/** PostgREST `or()` treats these as syntax — strip before interpolating. */
function safeTerm(q: string): string {
  return q.replace(/[%,()*]/g, ' ').trim()
}

function prov(
  source_table: string, source_id: string, record_type: string, extra: Partial<Provenance> = {},
): Provenance {
  return {
    source_table, source_id, record_type,
    source_institution: extra.source_institution ?? null,
    reference: extra.reference ?? null,
    recorded_at: extra.recorded_at ?? null,
    occurred_at: extra.occurred_at ?? null,
    updated_at: extra.updated_at ?? null,
    classification: extra.classification ?? null,
  }
}

function str(v: unknown): string {
  return v === null || v === undefined ? '' : String(v)
}

interface HitAccumulator {
  hits: Map<string, SearchHit>
}

function record(acc: HitAccumulator, hit: SearchHit): void {
  const existing = acc.hits.get(hit.node.id)
  if (!existing) { acc.hits.set(hit.node.id, hit); return }
  // The same entity can match several ways (name AND phone). Keep the strongest
  // evidence, and name both reasons so the investigator sees why it surfaced.
  if (hit.score > existing.score) {
    acc.hits.set(hit.node.id, {
      ...hit,
      matched_on: existing.matched_on === hit.matched_on
        ? hit.matched_on
        : `${hit.matched_on}; ${existing.matched_on}`,
    })
  } else if (existing.matched_on !== hit.matched_on) {
    existing.matched_on = `${existing.matched_on}; ${hit.matched_on}`
  }
}

/** Build the person node for a roster entry, redacting when access is denied. */
function personHitNode(ctx: IntelContext, entry: RosterEntry): GraphNode {
  const p = prov('suspects', entry.id, 'Suspect Registry Record', {
    source_institution: entry.owning_institution,
    reference: entry.ims_reference,
    classification: entry.clearance_level,
  })
  const node: GraphNode = {
    id: nodeId('person', entry.id),
    type: 'person',
    label: entry.full_name || 'Unnamed person',
    sublabel: entry.ims_reference,
    institutions: entry.owning_institution ? [entry.owning_institution] : [],
    classification: entry.clearance_level,
    properties: {
      full_name: entry.full_name,
      ims_reference: entry.ims_reference,
      status: entry.status,
      owning_institution: entry.owning_institution,
      clearance_level: entry.clearance_level,
    },
    provenance: [p],
    degree: 0,
  }
  const d = canRead(ctx.access, 'suspect', {
    classification: entry.clearance_level, institution: entry.owning_institution,
  })
  return d.allowed ? node : redactNode(node, d.reason)
}

function caseHitNode(ctx: IntelContext, c: Record<string, unknown>): GraphNode {
  const p = prov('cases', str(c.id), 'Case File', {
    source_institution: str(c.lead_institution) || null,
    reference: str(c.case_reference) || null,
    occurred_at: str(c.incident_date) || null,
    classification: str(c.clearance_level) || null,
  })
  const node: GraphNode = {
    id: nodeId('case', str(c.id)),
    type: 'case',
    label: str(c.title) || str(c.case_reference) || 'Case file',
    sublabel: str(c.case_reference) || null,
    institutions: str(c.lead_institution) ? [str(c.lead_institution)] : [],
    classification: str(c.clearance_level) || null,
    properties: {
      case_reference: str(c.case_reference) || null,
      title: str(c.title) || null,
      category: str(c.category) || null,
      status: str(c.status) || null,
      lead_institution: str(c.lead_institution) || null,
      incident_date: str(c.incident_date) || null,
      location_name: str(c.location_name) || null,
    },
    provenance: [p],
    first_seen: str(c.incident_date) || null,
    degree: 0,
  }
  const d = canRead(ctx.access, 'case', {
    classification: str(c.clearance_level) || null,
    institution: str(c.lead_institution) || null,
  })
  return d.allowed ? node : redactNode(node, d.reason)
}

/** Filters that can be applied to a hit without another query. */
function hitPassesFilters(f: SearchFilters, node: GraphNode): boolean {
  if (f.entity_types?.length && !f.entity_types.includes(node.type)) return false
  if (f.institution && node.institutions.length && !node.institutions.includes(f.institution)) return false
  if (f.case_status && node.type === 'case' && node.properties.status && node.properties.status !== f.case_status) return false
  if (f.crime_type && node.type === 'case' && node.properties.category && node.properties.category !== f.crime_type) return false

  const date = str(node.properties.incident_date) || node.first_seen || ''
  if (f.date_from && date && date < f.date_from) return false
  if (f.date_to && date && date.slice(0, 10) > f.date_to) return false

  const geo: [string | null | undefined, unknown][] = [
    [f.province, node.properties.province], [f.district, node.properties.district],
    [f.sector, node.properties.sector], [f.cell, node.properties.cell],
    [f.village, node.properties.village],
  ]
  for (const [want, got] of geo) {
    if (want && got && str(got).toUpperCase() !== want.toUpperCase()) return false
  }
  return true
}

export interface SearchResult {
  hits: SearchHit[]
  kinds: QueryKind[]
  total: number
  restricted_count: number
}

export async function intelSearch(
  ctx: IntelContext,
  rawQuery: string,
  filters: SearchFilters = {},
  limit = DEFAULT_LIMIT,
): Promise<SearchResult> {
  const q = rawQuery.trim()
  if (q.length < 2) return { hits: [], kinds: [], total: 0, restricted_count: 0 }

  const kinds = classifyQuery(q)
  const acc: HitAccumulator = { hits: new Map() }
  const term = safeTerm(q)
  const { supabase, access, roster, index } = ctx

  // ── National ID ─────────────────────────────────────────────────────────
  if (kinds.includes('nid')) {
    const digits = normalizeNid(q)
    if (digits && access.canSuspects) {
      const hash = hashNid(digits)
      for (const entry of roster.byNidHash.get(hash) ?? []) {
        record(acc, {
          node: personHitNode(ctx, entry),
          score: 1,
          matched_on: 'National ID exact match',
          match_kind: 'nid',
        })
      }
      // The NID itself is an entity — it may connect people the registry has
      // not merged.
      const postings = index.byNidHash.get(hash) ?? []
      if ((roster.byNidHash.get(hash)?.length ?? 0) > 0 || postings.length > 0) {
        record(acc, {
          node: {
            id: nodeId('nid', hash),
            type: 'nid',
            label: maskNid(digits),
            sublabel: 'National identity number',
            institutions: [],
            classification: null,
            properties: { masked: maskNid(digits), hash_prefix: hash.slice(0, 12) },
            provenance: [prov('suspects', '', 'National ID reference')],
            degree: 0,
          },
          score: 1,
          matched_on: 'National ID exact match',
          match_kind: 'nid',
        })
      }
      for (const posting of postings.slice(0, PER_KIND_LIMIT)) {
        if (!posting.person) continue
        const caseNode = await caseNodeById(ctx, posting.person.case_id)
        if (caseNode) {
          record(acc, {
            node: caseNode,
            score: 0.95,
            matched_on: `National ID appears in the investigation report for ${posting.person.case_reference ?? 'this case'}`,
            match_kind: 'nid',
          })
        }
      }
    }
  }

  // ── Passport ────────────────────────────────────────────────────────────
  if (kinds.includes('passport') && access.canSuspects) {
    const pp = normalizePassport(q)
    for (const entry of (pp ? roster.byPassport.get(pp) : null) ?? []) {
      record(acc, {
        node: personHitNode(ctx, entry),
        score: 1,
        matched_on: 'Passport number exact match',
        match_kind: 'passport',
      })
    }
  }

  // ── Telephone ───────────────────────────────────────────────────────────
  if (kinds.includes('phone')) {
    const phone = normalizePhone(q)
    if (phone) {
      const postings = index.byPhone.get(phone) ?? []
      const rosterHits = roster.byPhone.get(phone) ?? []
      if (postings.length || rosterHits.length) {
        record(acc, {
          node: {
            id: nodeId('phone', phone),
            type: 'phone',
            label: formatPhone(phone),
            sublabel: `Appears in ${postings.length + rosterHits.length} record(s)`,
            institutions: [],
            classification: null,
            properties: { number: formatPhone(phone), normalized: phone },
            provenance: [prov('intelligence_events', '', 'Telephone reference')],
            degree: 0,
          },
          score: 1,
          matched_on: 'Telephone number exact match',
          match_kind: 'phone',
        })
      }
      for (const entry of rosterHits.slice(0, PER_KIND_LIMIT)) {
        // A registry phone comes either from the civil profile (a recorded
        // contact number) or from prose in the notes (an unverified mention).
        const onProfile =
          normalizePhone(entry.profile?.telephone) === phone ||
          normalizePhone(entry.profile?.alternative_contact) === phone
        record(acc, {
          node: personHitNode(ctx, entry),
          score: onProfile ? 1 : 0.85,
          matched_on: onProfile
            ? 'Telephone recorded on this person\'s civil profile'
            : 'Telephone number appears in the registry record notes',
          match_kind: 'phone',
        })
      }
      for (const posting of postings.slice(0, PER_KIND_LIMIT)) {
        if (posting.person) {
          const entry = resolveToRoster(ctx, posting.person.entry.full_name, posting.person.entry.national_id)
          if (entry) {
            record(acc, {
              node: personHitNode(ctx, entry),
              score: 0.95,
              matched_on: `Telephone recorded for this person in ${posting.person.case_reference ?? 'an investigation report'}`,
              match_kind: 'phone',
            })
          }
          const caseNode = await caseNodeById(ctx, posting.person.case_id)
          if (caseNode) {
            record(acc, {
              node: caseNode,
              score: 0.9,
              matched_on: 'Telephone number appears in this case file',
              match_kind: 'phone',
            })
          }
        } else if (posting.profile?.suspect_id) {
          const entry = roster.byId.get(posting.profile.suspect_id)
          if (entry) {
            record(acc, {
              node: personHitNode(ctx, entry),
              score: 0.95,
              matched_on: 'Telephone recorded on a community civil profile for this person',
              match_kind: 'phone',
            })
          }
        }
      }
    }
  }

  // ── Email ───────────────────────────────────────────────────────────────
  if (kinds.includes('email')) {
    const email = normalizeEmail(q)
    const postings = email ? (index.byEmail.get(email) ?? []) : []

    // Registry persons carry their email on the civil profile.
    for (const entry of (email ? roster.byEmail.get(email) : null) ?? []) {
      record(acc, {
        node: personHitNode(ctx, entry),
        score: 1,
        matched_on: 'Email recorded on this person\'s civil profile',
        match_kind: 'email',
      })
    }

    const rosterEmailHits = (email ? roster.byEmail.get(email) : null) ?? []
    if (email && (postings.length || rosterEmailHits.length)) {
      record(acc, {
        node: {
          id: nodeId('email', email),
          type: 'email',
          label: email,
          sublabel: `Appears in ${postings.length + rosterEmailHits.length} record(s)`,
          institutions: [], classification: null,
          properties: { address: email },
          provenance: [prov('investigation_reports', '', 'Email reference')],
          degree: 0,
        },
        score: 1,
        matched_on: 'Email address exact match',
        match_kind: 'email',
      })
      for (const posting of postings.slice(0, PER_KIND_LIMIT)) {
        if (posting.person) {
          const entry = resolveToRoster(ctx, posting.person.entry.full_name, posting.person.entry.national_id)
          if (entry) {
            record(acc, {
              node: personHitNode(ctx, entry),
              score: 0.9,
              matched_on: 'Email recorded for this person in an investigation report',
              match_kind: 'email',
            })
          }
          const caseNode = await caseNodeById(ctx, posting.person.case_id)
          if (caseNode) {
            record(acc, { node: caseNode, score: 0.85, matched_on: 'Email appears in this case file', match_kind: 'email' })
          }
        }
      }
    }
  }

  // ── Vehicle registration ────────────────────────────────────────────────
  if (kinds.includes('vehicle')) {
    const plate = normalizePlate(q)
    if (plate) {
      const rosterHits = roster.byPlate.get(plate) ?? []
      const postings = index.byPlate.get(plate) ?? []
      if (rosterHits.length || postings.length) {
        record(acc, {
          node: {
            id: nodeId('vehicle', plate),
            type: 'vehicle',
            label: plate,
            sublabel: `Appears in ${rosterHits.length + postings.length} record(s)`,
            institutions: [], classification: null,
            properties: { registration: plate },
            provenance: [prov('suspects', '', 'Vehicle reference')],
            degree: 0,
          },
          score: 1,
          matched_on: 'Vehicle registration exact match',
          match_kind: 'vehicle',
        })
      }
      for (const entry of rosterHits.slice(0, PER_KIND_LIMIT)) {
        record(acc, {
          node: personHitNode(ctx, entry),
          score: 0.8,
          matched_on: 'Registration appears in this registry record — association not verified',
          match_kind: 'vehicle',
        })
      }
      for (const posting of postings.slice(0, PER_KIND_LIMIT)) {
        const caseId = posting.person?.case_id ?? posting.report?.case_id
        if (caseId) {
          const caseNode = await caseNodeById(ctx, caseId)
          if (caseNode) {
            record(acc, {
              node: caseNode,
              score: 0.8,
              matched_on: 'Registration appears in this case file — role not verified',
              match_kind: 'vehicle',
            })
          }
        }
      }
    }
  }

  // ── IMS / case references ───────────────────────────────────────────────
  if (kinds.includes('ims_reference') || kinds.includes('case_reference') || kinds.includes('free') || kinds.includes('name')) {
    if (access.canSuspects) {
      const { data } = await supabase
        .from('suspects')
        .select('id')
        .ilike('ims_reference', `%${term}%`)
        .limit(PER_KIND_LIMIT)
      for (const row of data ?? []) {
        const entry = roster.byId.get(str((row as Record<string, unknown>).id))
        if (entry) {
          record(acc, {
            node: personHitNode(ctx, entry),
            score: entry.ims_reference?.toUpperCase() === q.toUpperCase() ? 1 : 0.9,
            matched_on: 'IMS reference match',
            match_kind: 'ims_reference',
          })
        }
      }
    }
    if (access.canCases) {
      const { data } = await supabase
        .from('cases')
        .select('id, case_reference, title, category, status, clearance_level, lead_institution, incident_date, location_name')
        .ilike('case_reference', `%${term}%`)
        .limit(PER_KIND_LIMIT)
      for (const c of data ?? []) {
        const row = c as Record<string, unknown>
        record(acc, {
          node: caseHitNode(ctx, row),
          score: str(row.case_reference).toUpperCase() === q.toUpperCase() ? 1 : 0.9,
          matched_on: 'Case reference match',
          match_kind: 'case_reference',
        })
      }
    }
  }

  // ── Names ───────────────────────────────────────────────────────────────
  if (kinds.includes('name') && access.canSuspects) {
    // Substring match first — this is what an investigator typing a partial
    // surname expects, and it is index-backed.
    const { data } = await supabase
      .from('suspects')
      .select('id')
      .ilike('full_name', `%${term}%`)
      .limit(PER_KIND_LIMIT)
    for (const row of data ?? []) {
      const entry = roster.byId.get(str((row as Record<string, unknown>).id))
      if (!entry) continue
      const exact = entry.full_name.toUpperCase() === q.toUpperCase()
      record(acc, {
        node: personHitNode(ctx, entry),
        score: exact ? 1 : 0.75,
        matched_on: exact ? 'Exact name match' : 'Partial name match',
        match_kind: 'name',
      })
    }

    // Then fuzzy — catches transliteration variants substring search misses.
    const nk = nameKey(q)
    if (nk) {
      const scored: { entry: RosterEntry; score: number }[] = []
      for (const entry of roster.all) {
        if (!entry.name_key) continue
        if (acc.hits.has(nodeId('person', entry.id))) continue
        const score = nameSimilarity(nk, entry.name_key)
        if (score >= FUZZY_MIN) scored.push({ entry, score })
      }
      scored.sort((a, b) => b.score - a.score)
      for (const { entry, score } of scored.slice(0, PER_KIND_LIMIT)) {
        record(acc, {
          node: personHitNode(ctx, entry),
          score: score * 0.7,
          matched_on: `Similar name spelling (${Math.round(score * 100)}% match)`,
          match_kind: 'name',
        })
      }
    }

    // People who exist only inside report JSON
    for (const [key, postings] of index.byNameKey) {
      if (!nk) break
      const score = nameSimilarity(nk, key)
      if (score < FUZZY_MIN) continue
      const person = postings.find(p => p.person)?.person
      if (!person) continue
      const resolved = resolveToRoster(ctx, person.entry.full_name, person.entry.national_id)
      if (resolved) continue  // already surfaced as a registry hit
      record(acc, {
        node: {
          id: nodeId('person', `rp:${key}`),
          type: 'person',
          label: str(person.entry.full_name),
          sublabel: 'Not in suspect registry',
          institutions: person.institution ? [person.institution] : [],
          classification: person.classification,
          properties: {
            full_name: str(person.entry.full_name),
            registry_status: 'No suspect registry record',
            role: person.role,
          },
          provenance: [prov('investigation_reports', person.report_id, 'Investigation Report', {
            source_institution: person.institution, reference: person.case_reference,
            recorded_at: person.recorded_at, classification: person.classification,
          })],
          degree: 0,
        },
        score: score * 0.6,
        matched_on: `Named in an investigation report as ${person.role.toLowerCase()} (not in the registry)`,
        match_kind: 'name',
      })
    }
  }

  // ── Case titles / summaries / locations ─────────────────────────────────
  if (access.canCases && (kinds.includes('name') || kinds.includes('free') || kinds.includes('location'))) {
    const { data } = await supabase
      .from('cases')
      .select('id, case_reference, title, category, status, clearance_level, lead_institution, incident_date, location_name')
      .or(`title.ilike.%${term}%,location_name.ilike.%${term}%,category.ilike.%${term}%`)
      .order('incident_date', { ascending: false })
      .limit(PER_KIND_LIMIT)
    for (const c of data ?? []) {
      const row = c as Record<string, unknown>
      const matchedLocation = placeKey(str(row.location_name))?.includes(placeKey(q) ?? ' ')
      record(acc, {
        node: caseHitNode(ctx, row),
        score: 0.65,
        matched_on: matchedLocation ? 'Case location matches' : 'Case title or crime type matches',
        match_kind: matchedLocation ? 'location' : 'free',
      })
    }
  }

  // ── Location entities ───────────────────────────────────────────────────
  if (kinds.includes('location')) {
    const pk = placeKey(q)
    if (pk) {
      for (const [key] of index.byLocationKey) {
        if (!key.includes(pk)) continue
        record(acc, {
          node: {
            id: nodeId('location', key),
            type: 'location',
            label: key.split(' / ').reverse().join(', '),
            sublabel: 'Administrative location',
            institutions: [], classification: null,
            properties: {
              province: key.split(' / ')[0] ?? null,
              district: key.split(' / ')[1] ?? null,
              sector: key.split(' / ')[2] ?? null,
              cell: key.split(' / ')[3] ?? null,
              village: key.split(' / ')[4] ?? null,
            },
            provenance: [prov('investigation_reports', '', 'Location reference')],
            degree: 0,
          },
          score: 0.6,
          matched_on: 'Administrative location match',
          match_kind: 'location',
        })
      }
    }
  }

  // ── Date / date range ───────────────────────────────────────────────────
  if (kinds.includes('date') && access.canCases) {
    const from = q.length === 7 ? `${q}-01` : q
    const to = q.length === 7
      ? new Date(new Date(`${q}-01T00:00:00Z`).setUTCMonth(new Date(`${q}-01T00:00:00Z`).getUTCMonth() + 1)).toISOString().slice(0, 10)
      : `${q}T23:59:59Z`
    const { data } = await supabase
      .from('cases')
      .select('id, case_reference, title, category, status, clearance_level, lead_institution, incident_date, location_name')
      .gte('incident_date', from)
      .lte('incident_date', to)
      .order('incident_date', { ascending: false })
      .limit(PER_KIND_LIMIT)
    for (const c of data ?? []) {
      record(acc, {
        node: caseHitNode(ctx, c as Record<string, unknown>),
        score: 0.7,
        matched_on: `Incident date within ${q}`,
        match_kind: 'date',
      })
    }
  }

  const all = [...acc.hits.values()].filter(h => hitPassesFilters(filters, h.node))
  all.sort((a, b) => b.score - a.score || a.node.label.localeCompare(b.node.label))

  return {
    hits: all.slice(0, limit),
    kinds,
    total: all.length,
    restricted_count: all.filter(h => h.node.restricted).length,
  }
}

// ── helpers ────────────────────────────────────────────────────────────────

function resolveToRoster(ctx: IntelContext, name: unknown, nid: unknown): RosterEntry | null {
  const digits = normalizeNid(str(nid))
  if (digits) {
    const hit = ctx.roster.byNidHash.get(hashNid(digits))?.[0]
    if (hit) return hit
  }
  const nk = nameKey(str(name))
  if (!nk) return null
  return ctx.roster.byNameKey.get(nk)?.[0] ?? null
}

const caseNodeCache = new WeakMap<IntelContext, Map<string, GraphNode | null>>()

/** Fetch + cache a case node for the life of one request. */
async function caseNodeById(ctx: IntelContext, caseId: string): Promise<GraphNode | null> {
  let perCtx = caseNodeCache.get(ctx)
  if (!perCtx) { perCtx = new Map(); caseNodeCache.set(ctx, perCtx) }
  if (perCtx.has(caseId)) return perCtx.get(caseId) ?? null

  const { data } = await ctx.supabase
    .from('cases')
    .select('id, case_reference, title, category, status, clearance_level, lead_institution, incident_date, location_name')
    .eq('id', caseId)
    .maybeSingle()
  const node = data ? caseHitNode(ctx, data as Record<string, unknown>) : null
  perCtx.set(caseId, node)
  return node
}
