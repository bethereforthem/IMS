'use client'

import { useState, useEffect, useMemo } from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useAuth } from '@/hooks/useAuth'
import { intelligenceApi } from '@/lib/api'
import { hasPermission } from '@/lib/rbac'
import { Radio, Bell, MapPin } from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import { StatCard } from '@/components/shared/StatCard'
import clsx from 'clsx'
import type { IntelligenceEvent } from '@/types'

// The camera-node detections this page used to be built on are out of scope
// (proposal §1.3: GPS tracking is the only IoT function). It now shows what the
// border actually produces: alert signals from ID checks and reports, by post,
// and links to the live positions of RDF's own patrol units.
const BORDER_POSTS = [
  { name: 'Gatuna',        country: 'Uganda',        code: 'GTN', lat: -1.7018, lng: 29.7350 },
  { name: 'Rubavu',        country: 'DRC/Congo',     code: 'RBV', lat: -1.6763, lng: 29.3460 },
  { name: 'Rusizi',        country: 'Burundi',       code: 'RSZ', lat: -2.4797, lng: 28.9078 },
  { name: 'Nyagatare',     country: 'Uganda (East)', code: 'NYG', lat: -1.2948, lng: 30.3288 },
  { name: 'Kigali Airport', country: 'International', code: 'KGL', lat: -1.9706, lng: 30.1328 },
]

/** An alert counts towards a post when it happened within this distance of it. */
const POST_RADIUS_KM = 5

/** Great-circle distance in km (haversine). */
function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = 6371
  const dLat = (lat2 - lat1) * Math.PI / 180
  const dLng = (lng2 - lng1) * Math.PI / 180
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLng / 2) ** 2
  return 2 * r * Math.asin(Math.sqrt(a))
}

const BorderMap = dynamic(() => import('./_BorderMap'), { ssr: false, loading: () => (
  <div className="flex items-center justify-center bg-slate-950 rounded-xl" style={{ height: '520px' }}>
    <div className="text-center space-y-2">
      <Radio className="h-8 w-8 text-slate-600 mx-auto animate-pulse" />
      <p className="text-sm text-slate-500">Loading map…</p>
    </div>
  </div>
)})

export default function RDFMapPage() {
  const { user } = useAuth()
  const canTrack = !!user && hasPermission(user.role, 'tracking:read')
  const [alertEvents,  setAlertEvents]  = useState<IntelligenceEvent[]>([])
  const [alertSyncedAt, setAlertSyncedAt] = useState<Date | null>(null)

  useEffect(() => {
    const fetchAlerts = () => {
      intelligenceApi.getAlertEvents(24).then(r => {
        if (Array.isArray(r.data)) {
          setAlertEvents(r.data as IntelligenceEvent[])
          setAlertSyncedAt(new Date())
        }
      }).catch(() => {})
    }
    fetchAlerts()
    const id = setInterval(fetchAlerts, 15_000)
    return () => clearInterval(id)
  }, [])

  const byPost = useMemo(() => BORDER_POSTS.map(post => {
    const near = alertEvents.filter(e => e.location_lat != null && e.location_lng != null
      && haversineKm(post.lat, post.lng, e.location_lat, e.location_lng) <= POST_RADIUS_KM)
    return { post, near, flagged: near.filter(e => e.criminal_record_found).length }
  }), [alertEvents])
  const atPosts = byPost.reduce((n, p) => n + p.near.length, 0)

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-xl font-bold text-white">BORDER MAP</h1>
          <p className="text-sm text-slate-400 mt-0.5">{user?.full_name} · {user?.role?.replace('_', ' ')}</p>
        </div>
        <div className="flex items-center gap-2">
          {canTrack && (
            <Link href="/tracking" className="flex items-center gap-1.5 rounded-lg border border-emerald-800 bg-emerald-950/40 px-3 py-1.5 text-xs text-emerald-300 hover:bg-emerald-950">
              <Radio className="h-3.5 w-3.5" /> Patrol units — live
            </Link>
          )}
          <div className="flex items-center gap-2 text-xs text-slate-500 bg-slate-800 px-3 py-1.5 rounded-lg">
            <div className="h-1.5 w-1.5 rounded-full bg-rdf animate-pulse" />
            RDF Border Command
          </div>
        </div>
      </div>

      {/* Live feed status bar */}
      <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900 px-4 py-2">
        <div className="text-xs text-slate-500">
          Use the layer panel inside the map (top-right) to switch base maps and toggle overlays.
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-1.5 text-[12px] font-mono">
            <Bell className="h-3 w-3 text-red-400" />
            <span className="text-red-400 font-bold">{alertEvents.length}</span>
            <span className="text-slate-500">alert signal{alertEvents.length !== 1 ? 's' : ''} · last 24 h</span>
          </div>
          <div className="flex items-center gap-1 text-[12px] text-slate-500">
            <div className="h-1.5 w-1.5 rounded-full bg-green-400 animate-pulse" />
            {alertSyncedAt ? `synced ${formatDistanceToNow(alertSyncedAt, { addSuffix: true })}` : 'syncing…'}
          </div>
        </div>
      </div>

      {/* Map */}
      <div className="rounded-xl overflow-hidden border border-rdf/20">
        <BorderMap alertEvents={alertEvents} />
      </div>

      {/* Quick stats */}
      <div className="grid gap-4 sm:grid-cols-2">
        <StatCard label="Alert Signals (24 h)" value={alertEvents.length} icon={Bell}
                  variant={alertEvents.length > 0 ? 'danger' : 'default'}
                  description="Alerts raised anywhere in the country in the last twenty-four hours. The map shows where each one came from." />
        <StatCard label="At Border Posts (24 h)" value={atPosts} icon={MapPin}
                  variant={atPosts > 0 ? 'danger' : 'default'}
                  description={`Alerts within ${POST_RADIUS_KM} km of a border post or the airport.`} />
      </div>

      {/* Border post summary cards */}
      <div>
        <h2 className="text-sm font-semibold text-slate-200 mb-3">Border Post Activity — last 24 h</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {byPost.map(({ post, near, flagged }) => {
            const quiet = near.length === 0
            return (
              <div key={post.code}
                className={clsx('rounded-xl border p-4',
                  flagged > 0 ? 'border-red-900/40 bg-red-950/10' :
                  quiet       ? 'border-slate-800 bg-slate-900' :
                                'border-amber-900/40 bg-amber-950/10')}>
                <div className="flex items-start justify-between mb-2">
                  <div>
                    <p className="text-sm font-bold text-white">{post.name}</p>
                    <p className="text-[12px] text-slate-500">{post.country}</p>
                  </div>
                  <div className={clsx('h-2 w-2 rounded-full mt-1 shrink-0',
                    flagged > 0 ? 'bg-red-500 animate-pulse' : quiet ? 'bg-slate-600' : 'bg-amber-400')} />
                </div>
                <div className="space-y-1 text-xs">
                  <div className="flex justify-between text-slate-400">
                    <span>Record found</span>
                    <span className={clsx('font-medium', flagged > 0 ? 'text-red-400' : 'text-slate-500')}>{flagged}</span>
                  </div>
                  <div className="flex justify-between text-slate-400">
                    <span>Alerts</span>
                    <span className={clsx('font-medium', near.length > 0 ? 'text-orange-400' : 'text-slate-500')}>{near.length}</span>
                  </div>
                  <div className="flex justify-between text-slate-400">
                    <span className="text-[12px] font-mono text-slate-600">{post.code}</span>
                    <span className="text-[12px] font-mono text-slate-600">{post.lat.toFixed(2)},{post.lng.toFixed(2)}</span>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
