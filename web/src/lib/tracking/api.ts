import { api } from '@/lib/api'

// ---------------------------------------------------------------------------
// GPS field trackers (TrackingController.java, 20261208_gps_trackers.sql).
// ---------------------------------------------------------------------------

export type TrackerKind = 'OFFICER' | 'VEHICLE'

export interface TrackerDevice {
  id: string
  device_code: string
  label: string | null
  kind: TrackerKind
  institution: string
  assigned_officer_id: string | null
  assigned_officer_name: string | null
  assigned_officer_badge: string | null
  vehicle_plate: string | null
  status: 'ACTIVE' | 'DISABLED'
  firmware: string | null
  last_seen_at: string | null
  last_fix_at: string | null
  last_lat: number | null
  last_lng: number | null
  last_speed_kmh: number | null
  last_heading: number | null
  last_battery_pct: number | null
  last_rssi: number | null
  last_satellites: number | null
  report_interval_s: number | null
  offline_since: string | null
  powered_off: boolean
  created_at: string
  active_operations: string[]
}

export interface BrokerInfo {
  running: boolean
  host: string | null
  tls_port: number | null
  connected_devices: number
  certificate_sha256: string | null
}

export interface Provisioned {
  device: TrackerDevice
  secret: string
  broker: BrokerInfo
}

export interface NearbyUnit {
  device_code: string
  label: string | null
  kind: TrackerKind
  institution: string
  officer_name: string | null
  distance_m: number
}

export interface SosAlert {
  id: string
  device_id: string
  device_code: string
  device_label: string | null
  device_kind: TrackerKind
  institution: string
  officer_id: string | null
  officer_name: string | null
  officer_badge: string | null
  vehicle_plate: string | null
  lat: number | null
  lng: number | null
  battery_pct: number | null
  triggered_at: string
  received_at: string
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED'
  nearby: NearbyUnit[] | null
  acknowledged_by_name: string | null
  acknowledged_at: string | null
  resolved_by_name: string | null
  resolved_at: string | null
  resolution: string | null
}

export interface LivePicture {
  devices: TrackerDevice[]
  sos: SosAlert[]
  server_time: string
}

export interface TrackPoint {
  recorded_at: string
  lat: number
  lng: number
  speed_kmh: number | null
  heading: number | null
  battery_pct: number | null
  officer_id: string | null
  buffered: boolean
}

export interface OperationTracker {
  device: TrackerDevice
  outside_aoi: boolean
  assigned_at: string
  assigned_by_name: string | null
}

export interface OperationTrackers {
  trackers: OperationTracker[]
  assignable: TrackerDevice[]
  can_assign: boolean
}

export interface TrackerOfficer {
  id: string
  full_name: string
  badge_number: string
  role: string
}

export const trackingApi = {
  live: (open = false) => api.get<LivePicture>('/tracking/live', { params: open ? { open: true } : undefined }),

  track: (id: string, from: string, to: string) =>
    api.get<{ device: TrackerDevice; positions: TrackPoint[]; truncated: boolean }>(
      `/tracking/devices/${id}/track`, { params: { from, to } }),

  register: (body: { device_code?: string; label?: string; kind: TrackerKind; assigned_officer_id?: string | null; vehicle_plate?: string }) =>
    api.post<Provisioned>('/tracking/devices', body),

  update: (id: string, body: Partial<{ label: string; kind: TrackerKind; assigned_officer_id: string; clear_officer: boolean; vehicle_plate: string; status: 'ACTIVE' | 'DISABLED' }>) =>
    api.patch<TrackerDevice>(`/tracking/devices/${id}`, body),

  rotateSecret: (id: string) => api.post<Provisioned>(`/tracking/devices/${id}/secret`),

  officers: (q: string) => api.get<TrackerOfficer[]>('/tracking/officers', { params: { q } }),

  broker: () => api.get<BrokerInfo>('/tracking/broker'),

  sosHistory: () => api.get<SosAlert[]>('/tracking/sos'),

  acknowledge: (id: string) => api.post<SosAlert>(`/tracking/sos/${id}/acknowledge`),

  resolve: (id: string, resolution: string) => api.post<SosAlert>(`/tracking/sos/${id}/resolve`, { resolution }),

  operationTrackers: (opId: string) => api.get<OperationTrackers>(`/operations/${opId}/trackers`),

  assign: (opId: string, deviceId: string) => api.post<OperationTrackers>(`/operations/${opId}/trackers`, { device_id: deviceId }),

  unassign: (opId: string, deviceId: string) => api.delete<OperationTrackers>(`/operations/${opId}/trackers/${deviceId}`),
}

// ── Presentation helpers ─────────────────────────────────────────────────

export type TrackerState = 'sos' | 'online' | 'stale' | 'offline' | 'off' | 'never' | 'disabled'

/**
 * How fresh a tracker's picture is. "Stale" is late but not yet reported offline
 * by the server's monitor (which waits three intervals).
 */
export function trackerState(d: TrackerDevice, openSosDeviceIds: Set<string>, now = Date.now()): TrackerState {
  if (d.status === 'DISABLED') return 'disabled'
  if (openSosDeviceIds.has(d.id)) return 'sos'
  if (!d.last_seen_at) return 'never'
  if (d.powered_off) return 'off'
  if (d.offline_since) return 'offline'
  const interval = (d.report_interval_s ?? 300) * 1000
  return now - new Date(d.last_seen_at).getTime() > interval * 1.5 + 15_000 ? 'stale' : 'online'
}

export const STATE_COLOR: Record<TrackerState, string> = {
  sos: '#ef4444',
  online: '#22c55e',
  stale: '#eab308',
  offline: '#64748b',
  off: '#475569',
  never: '#334155',
  disabled: '#1e293b',
}

/** Who a tracker stands for on the map: the officer, the vehicle, or the label. */
export function trackerName(d: Pick<TrackerDevice, 'assigned_officer_name' | 'vehicle_plate' | 'label' | 'device_code'>): string {
  return d.assigned_officer_name ?? d.vehicle_plate ?? d.label ?? d.device_code
}
