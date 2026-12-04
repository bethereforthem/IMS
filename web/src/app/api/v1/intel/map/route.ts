import { NextRequest } from 'next/server'
import { withAuth, apiSuccess, apiError } from '@/lib/api-middleware'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { createContext, buildIntelGraph, type IntelContext } from '@/lib/intel/graph'
import { logIntelActivity } from '@/lib/intel/activity'
import { parseFilters, intParam } from '@/lib/intel/filters'
import { canRead } from '@/lib/intel/access'
import { nodeId, type GeoPoint, type Provenance, type SearchFilters } from '@/lib/intel/types'
import { geoKey } from '@/lib/intel/identity'

// ---------------------------------------------------------------------------
// GET /api/v1/intel/map
//
// Two modes (spec §8, §9):
//
//   ?subject=<node id>   "Show on map" — every location connected to one
//                        subject: home, workplace, crime scenes, custody,
//                        sightings, associates' addresses.
//   (no subject)         The institution-wide crime map — every crime and
//                        investigation location the caller may see, filtered by
//                        date, crime type, institution and administrative area.
//
// Clustering is left to the client (Leaflet), but the row budget is enforced
// here so a nationwide query cannot stream tens of thousands of markers.
// ---------------------------------------------------------------------------
export const GET = withAuth(async (req: NextRequest, { user }) => {
  try {
    const url = new URL(req.url)
    const params = url.searchParams
    const subject = (params.get('subject') ?? '').trim()
    const filters = parseFilters(params)
    const limit = intParam(params, 'limit', 500, 10, 2000)

    const supabase = createServerSupabaseClient()
    const ctx = await createContext(supabase, user, filters)

    if (subject) {
      const graph = await buildIntelGraph(ctx, subject, {
        depth: intParam(params, 'depth', 2, 1, 3),
        maxNodes: 300,
        filters,
      })
      await logIntelActivity({
        activity: 'MAP', actor: user, req, subject_node_id: subject,
        filters, result_count: graph.geo.length, restricted_count: graph.restricted_count,
      })
      return apiSuccess({
        mode: 'subject',
        subject_id: graph.subject_id,
        points: graph.geo.slice(0, limit),
        nodes: graph.nodes,
        total: graph.geo.length,
        generated_at: graph.generated_at,
      })
    }

    const points = await crimeMapPoints(ctx, filters, limit)
    await logIntelActivity({
      activity: 'MAP', actor: user, req, filters, result_count: points.length,
    })

    return apiSuccess({
      mode: 'overview',
      subject_id: null,
      points,
      nodes: [],
      total: points.length,
      generated_at: new Date().toISOString(),
    })
  } catch (err) {
    console.error('[GET /api/v1/intel/map]', err)
    return apiError('Failed to build crime map', 500)
  }
}, 'intelligence:search')

function str(v: unknown): string {
  return v === null || v === undefined ? '' : String(v)
}
function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return isNaN(n) ? null : n
}
/** Reject placeholder and swapped coordinates before they reach the map. */
function usable(lat: number | null, lng: number | null): boolean {
  if (lat === null || lng === null) return false
  if (!isFinite(lat) || !isFinite(lng)) return false
  if (lat === 0 && lng === 0) return false
  return lat >= -35 && lat <= 40 && lng >= -20 && lng <= 55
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

function inRange(date: string | null, filters: SearchFilters): boolean {
  if (!date) return true
  if (filters.date_from && date.slice(0, 10) < filters.date_from) return false
  if (filters.date_to && date.slice(0, 10) > filters.date_to) return false
  return true
}

function areaMatches(filters: SearchFilters, parts: Record<string, string | null>): boolean {
  const pairs: [string | null | undefined, string | null][] = [
    [filters.province, parts.province], [filters.district, parts.district],
    [filters.sector, parts.sector], [filters.cell, parts.cell], [filters.village, parts.village],
  ]
  for (const [want, got] of pairs) {
    if (want && got && got.toUpperCase() !== want.toUpperCase()) return false
  }
  return true
}

/**
 * The overview crime map.
 *
 * Crime-scene coordinates live in `investigation_reports.report_data.crime_info`
 * and incident coordinates on `intelligence_events` — the `cases` table itself
 * has no lat/lng. Both are drawn, each carrying the access decision of the
 * record it came from; nothing the caller may not read is emitted at all in
 * this mode, because an unlabelled dot on a national map communicates nothing
 * useful while still disclosing that something happened there.
 */
async function crimeMapPoints(
  ctx: IntelContext, filters: SearchFilters, limit: number,
): Promise<GeoPoint[]> {
  const out: GeoPoint[] = []
  const seen = new Set<string>()

  const push = (p: GeoPoint) => {
    if (seen.has(p.id) || out.length >= limit) return
    seen.add(p.id)
    out.push(p)
  }

  // ── Crime scenes from investigation reports ──────────────────────────────
  if (ctx.access.canCases) {
    for (const report of ctx.index.reports) {
      const ci = report.crime_info
      if (!ci) continue
      const lat = num(ci.gps_lat), lng = num(ci.gps_lng)
      if (!usable(lat, lng)) continue

      const decision = canRead(ctx.access, 'report', {
        classification: report.classification, institution: report.institution,
      })
      if (!decision.allowed) continue
      if (filters.institution && report.institution && report.institution !== filters.institution) continue

      const at = ci.date_of_crime ? new Date(ci.date_of_crime).toISOString() : report.recorded_at
      if (!inRange(at, filters)) continue

      const parts = {
        province: ci.province || null, district: ci.district || null,
        sector: ci.sector || null, cell: ci.cell || null, village: ci.village || null,
      }
      if (!areaMatches(filters, parts)) continue

      const caseNode = nodeId('case', report.case_id)
      push({
        id: `map:crime:${report.report_id}`,
        node_id: caseNode,
        subject_node_id: caseNode,
        lat: lat!, lng: lng!,
        label: `${report.case_reference ?? 'Case'} — ${report.case_title ?? 'crime scene'}`,
        kind: 'CRIME_SCENE',
        ...parts,
        occurred_at: at,
        institution: report.institution,
        provenance: prov('investigation_reports', report.report_id, 'Investigation Report', {
          source_institution: report.institution,
          reference: report.case_reference,
          recorded_at: report.recorded_at,
          occurred_at: at,
          classification: report.classification,
        }),
      })
    }
  }

  // ── Incident / sighting locations from intelligence events ───────────────
  if (ctx.access.canEvents && out.length < limit) {
    let q = ctx.supabase
      .from('intelligence_events')
      .select('id, source_tag, institution, classification, suspect_id, location_lat, location_lng, location_description, criminal_record_found, event_timestamp')
      .not('location_lat', 'is', null)
      .not('location_lng', 'is', null)
      .order('event_timestamp', { ascending: false })
      .limit(Math.min(2000, limit * 3))

    if (filters.institution) q = q.eq('institution', filters.institution)
    if (filters.date_from) q = q.gte('event_timestamp', filters.date_from)
    if (filters.date_to) q = q.lte('event_timestamp', `${filters.date_to}T23:59:59Z`)

    const { data } = await q
    for (const row of data ?? []) {
      const e = row as Record<string, unknown>
      const lat = num(e.location_lat), lng = num(e.location_lng)
      if (!usable(lat, lng)) continue

      const decision = canRead(ctx.access, 'event', {
        classification: str(e.classification) || null,
        institution: str(e.institution) || null,
      })
      if (!decision.allowed) continue

      const at = str(e.event_timestamp) || null
      const tag = str(e.source_tag)
      push({
        id: `map:event:${str(e.id)}:${geoKey(lat!, lng!)}`,
        node_id: nodeId('event', str(e.id)),
        subject_node_id: e.suspect_id ? nodeId('person', str(e.suspect_id)) : null,
        lat: lat!, lng: lng!,
        label: `${tag.replace(/_/g, ' ') || 'Intelligence event'}${str(e.location_description) ? ` — ${str(e.location_description)}` : ''}`,
        kind: tag === 'OFFICER_REPORT' ? 'REPORT' : e.criminal_record_found ? 'INCIDENT' : 'SIGHTING',
        province: null, district: null, sector: null, cell: null, village: null,
        occurred_at: at,
        institution: str(e.institution) || null,
        provenance: prov('intelligence_events', str(e.id), 'Intelligence Event', {
          source_institution: str(e.institution) || null,
          recorded_at: at, occurred_at: at,
          classification: str(e.classification) || null,
        }),
      })
      if (out.length >= limit) break
    }
  }

  return out
}
