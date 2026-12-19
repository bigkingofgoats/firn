export type LonLat = [number, number]

export type TrackKind = 'ascent' | 'descent' | 'route'

export interface Track {
  id: string
  kind: TrackKind
  points: LonLat[]
}

export type RouteSource = 'sac' | 'user'

export interface Route {
  id: string
  source: RouteSource
  name: string
  /** For SAC routes: the summit or hut the route goes to. */
  summit?: string | null
  summitAltitude?: number | null
  area?: string
  /** SAC ski scale: L, WS, ZS, S, with + / −. */
  difficulty?: string | null
  /** Official SAC ascent time, e.g. "02:30 h". */
  ascentTime?: string | null
  url?: string | null
  notes?: string
  tracks: Track[]
  createdAt?: number
  updatedAt?: number
}

export const TRACK_STYLE: Record<TrackKind, { label: string; color: string }> = {
  ascent: { label: 'Ascent', color: '#2fe0ff' },
  descent: { label: 'Descent', color: '#4b7dff' },
  route: { label: 'Route', color: '#2fe0ff' },
}

export const SAC_SCALE: Record<string, string> = {
  L: 'Easy',
  WS: 'Moderate',
  ZS: 'Fairly difficult',
  S: 'Difficult',
  SS: 'Very difficult',
}

export function difficultyLabel(d?: string | null) {
  if (!d) return null
  const base = d.replace(/[+\-−]/g, '')
  return SAC_SCALE[base] ?? null
}

export const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

/** One sampled point along a track. */
export interface ProfilePoint {
  lon: number
  lat: number
  /** Metres above sea level. */
  h: number
  /** Distance along the track, metres (horizontal). */
  d: number
  /** Terrain slope at this point, degrees (10 m stencil, like SLF classes). */
  slope: number
  /** Direction the terrain faces (downhill), degrees clockwise from north. */
  aspect: number
}

export interface TrackStats {
  /** Horizontal length, metres. */
  length: number
  ascent: number
  descent: number
  minH: number
  maxH: number
  /** Steepest terrain the track crosses, degrees. */
  maxSlope: number
  /** Metres of track on terrain of 30° or more. */
  steepLength: number
  /** Estimated hours (ascent tracks only). */
  hours: number | null
}
