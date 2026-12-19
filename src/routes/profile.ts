import { Cartographic, EllipsoidGeodesic, sampleTerrain, type TerrainProvider } from 'cesium'
import type { LonLat, ProfilePoint, Track, TrackStats } from './model'

const SPACING = 10 // metres between profile points
const MAX_POINTS = 2500
const STENCIL = 10 // metres, terrain slope measured like SLF's 10 m classes
// Terrain level used for profiles: about 3 m mesh detail, far fewer tiles than the finest level.
const SAMPLE_LEVEL = 16

const geodesic = new EllipsoidGeodesic()
export function distance(a: LonLat, b: LonLat) {
  geodesic.setEndPoints(Cartographic.fromDegrees(a[0], a[1]), Cartographic.fromDegrees(b[0], b[1]))
  return geodesic.surfaceDistance
}

/** Points every `spacing` metres along the polyline, always including the original vertices. */
export function densify(points: LonLat[], spacing: number): LonLat[] {
  if (points.length < 2) return points.slice()
  const out: LonLat[] = [points[0]]
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]]
    const n = Math.max(1, Math.round(distance(a, b) / spacing))
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n])
  }
  return out
}

function lengthOf(points: LonLat[]) {
  let d = 0
  for (let i = 1; i < points.length; i++) d += distance(points[i - 1], points[i])
  return d
}

/** Samples heights and terrain slope along a track. */
export async function buildProfile(terrain: TerrainProvider, points: LonLat[]): Promise<ProfilePoint[]> {
  if (points.length < 2) return []
  const spacing = Math.max(SPACING, lengthOf(points) / MAX_POINTS)
  const pts = densify(points, spacing)

  // For each point: centre, north, south, east, west.
  const carto: Cartographic[] = []
  for (const [lon, lat] of pts) {
    const dLat = STENCIL / 111_320
    const dLon = STENCIL / (111_320 * Math.cos((lat * Math.PI) / 180))
    carto.push(
      Cartographic.fromDegrees(lon, lat),
      Cartographic.fromDegrees(lon, lat + dLat),
      Cartographic.fromDegrees(lon, lat - dLat),
      Cartographic.fromDegrees(lon + dLon, lat),
      Cartographic.fromDegrees(lon - dLon, lat),
    )
  }
  await sampleTerrain(terrain, SAMPLE_LEVEL, carto)

  const out: ProfilePoint[] = []
  let d = 0
  pts.forEach(([lon, lat], i) => {
    const [c, n, s, e, w] = carto.slice(i * 5, i * 5 + 5).map((p) => p.height ?? 0)
    const dzdx = (e - w) / (2 * STENCIL)
    const dzdy = (n - s) / (2 * STENCIL)
    if (i > 0) d += distance(pts[i - 1], [lon, lat])
    const aspect = ((Math.atan2(-dzdx, -dzdy) * 180) / Math.PI + 360) % 360
    out.push({ lon, lat, h: c, d, slope: (Math.atan(Math.hypot(dzdx, dzdy)) * 180) / Math.PI, aspect })
  })
  return out
}

/** Climb and descent with a 3 m hysteresis so terrain noise doesn't add up. */
function climb(profile: ProfilePoint[]) {
  let up = 0
  let down = 0
  let ref = profile[0]?.h ?? 0
  for (const p of profile) {
    const diff = p.h - ref
    if (diff >= 3) {
      up += diff
      ref = p.h
    } else if (diff <= -3) {
      down -= diff
      ref = p.h
    }
  }
  return { up, down }
}

/**
 * Time for an ascent track, the usual Swiss/DIN 33466 way: 400 m of climb per hour and
 * 4 km of horizontal distance per hour, taking the larger plus half the smaller.
 */
export function ascentHours(lengthM: number, ascentM: number) {
  const th = lengthM / 1000 / 4
  const tv = ascentM / 400
  return Math.max(th, tv) + Math.min(th, tv) / 2
}

export function trackStats(track: Track, profile: ProfilePoint[]): TrackStats {
  if (profile.length < 2) {
    return { length: 0, ascent: 0, descent: 0, minH: 0, maxH: 0, maxSlope: 0, steepLength: 0, hours: null }
  }
  const { up, down } = climb(profile)
  let steep = 0
  for (let i = 1; i < profile.length; i++) if (profile[i].slope >= 30) steep += profile[i].d - profile[i - 1].d
  const length = profile[profile.length - 1].d
  return {
    length,
    ascent: up,
    descent: down,
    minH: Math.min(...profile.map((p) => p.h)),
    maxH: Math.max(...profile.map((p) => p.h)),
    maxSlope: Math.max(...profile.map((p) => p.slope)),
    steepLength: steep,
    hours: track.kind === 'descent' ? null : ascentHours(length, up),
  }
}

export function formatHours(h: number) {
  const total = Math.round(h * 4) * 15 // nearest quarter hour
  const hh = Math.floor(total / 60)
  const mm = total % 60
  return `${hh}:${String(mm).padStart(2, '0')} h`
}
