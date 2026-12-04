import type { Geometry, MapObject } from '../types'

/** Kigali city centre. Rwanda sits across UTM zones 35 and 36; Kigali is 36M. */
export const KIGALI = { lat: -1.9441, lng: 30.0619 }

let seq = 0

export function obj(partial: Partial<MapObject> & Pick<MapObject, 'kind'>): MapObject {
  seq += 1
  return {
    id: partial.id ?? `obj-${seq}`,
    operation_id: 'op-1',
    phase_id: null,
    graphic_type: null,
    symbol_code: null,
    affiliation: 'FRIEND',
    status: 'PLANNED',
    label: null,
    geometry: { type: 'Point', coordinates: [KIGALI.lng, KIGALI.lat] },
    radius_m: null,
    style: {},
    properties: {},
    classification: 'CONFIDENTIAL',
    owner_institution: 'RNP',
    releasable_to: null,
    rev: 1,
    ...partial,
  }
}

/** A square of `sideM` metres with its south-west corner at Kigali. */
export function square(sideM: number): Geometry {
  const dLat = sideM / 110_574
  const dLng = sideM / (111_320 * Math.cos((KIGALI.lat * Math.PI) / 180))
  const { lat, lng } = KIGALI
  return {
    type: 'Polygon',
    coordinates: [[[lng, lat], [lng + dLng, lat], [lng + dLng, lat + dLat], [lng, lat + dLat], [lng, lat]]],
  }
}
