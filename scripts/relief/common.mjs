// Shared settings and helpers for the relief map pipeline.
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const RAW = path.join(ROOT, 'data/raw')

/** The app region (src/config/region.ts) in degrees. */
export const REGION_DEG = { west: 7.78, east: 8.13, south: 46.5, north: 46.72 }

/** Pilot area: Grindelwald and First, in the Swiss LV95 grid (metres), on whole kilometres. */
export const PILOT = { e0: 2641000, e1: 2651000, n0: 1162000, n1: 1172000 }

// swisstopo's approximate WGS84 <-> LV95 formulas (about 1 m accuracy).
export function toLV95(lat, lon) {
  const phi = (lat * 3600 - 169028.66) / 10000
  const lam = (lon * 3600 - 26782.5) / 10000
  return {
    e: 2600072.37 + 211455.93 * lam - 10938.51 * lam * phi - 0.36 * lam * phi ** 2 - 44.54 * lam ** 3,
    n: 1200147.07 + 308807.95 * phi + 3745.25 * lam ** 2 + 76.63 * phi ** 2 - 194.56 * lam ** 2 * phi + 119.79 * phi ** 3,
  }
}

export function toWGS84(e, n) {
  const y = (e - 2600000) / 1e6
  const x = (n - 1200000) / 1e6
  const lam = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x ** 2 - 0.0436 * y ** 3
  const phi = 16.9023892 + 3.238272 * x - 0.270978 * y ** 2 - 0.002528 * x ** 2 - 0.0447 * y ** 2 * x - 0.014 * x ** 3
  return { lat: (phi * 100) / 36, lon: (lam * 100) / 36 }
}

export async function fetchRetry(url, tries = 4) {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000) })
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`)
      return Buffer.from(await res.arrayBuffer())
    } catch (err) {
      if (i >= tries - 1) throw err
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)))
    }
  }
}

/** Runs async jobs with limited parallelism. */
export async function pool(items, n, fn) {
  let next = 0
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (next < items.length) await fn(items[next++])
    }),
  )
}

/** LV95 box (whole km) around a degree box, with a margin in metres for the relief filters. */
export function lv95Box(deg, margin = 0) {
  const pts = [
    [deg.south, deg.west], [deg.south, deg.east], [deg.north, deg.west], [deg.north, deg.east],
    [deg.south, (deg.west + deg.east) / 2], [deg.north, (deg.west + deg.east) / 2],
  ].map(([la, lo]) => toLV95(la, lo))
  const km = (v, f) => f(v / 1000) * 1000
  return {
    e0: km(Math.min(...pts.map((p) => p.e)) - margin, Math.floor),
    e1: km(Math.max(...pts.map((p) => p.e)) + margin, Math.ceil),
    n0: km(Math.min(...pts.map((p) => p.n)) - margin, Math.floor),
    n1: km(Math.max(...pts.map((p) => p.n)) + margin, Math.ceil),
  }
}

/** Region box with a 1.5 km margin, so filters near the region edge see real terrain. */
export const REGION_LV95 = lv95Box(REGION_DEG, 1500)

// Edge fade: the map fades out towards the region border along a rounded rectangle, so it sits
// in the dark surroundings like a framed print instead of ending in a hard line.
const FADE_IN = 1800 // metres inside the border where the map is fully opaque
const FADE_OUT = 250 // metres outside the border where it is fully transparent
const CORNER = 3000 // corner radius, metres
const LAT0 = (REGION_DEG.south + REGION_DEG.north) / 2
const M_LON = 111320 * Math.cos((LAT0 * Math.PI) / 180)
const M_LAT = 110574
const HALF_W = ((REGION_DEG.east - REGION_DEG.west) / 2) * M_LON
const HALF_H = ((REGION_DEG.north - REGION_DEG.south) / 2) * M_LAT
const C_LON = (REGION_DEG.west + REGION_DEG.east) / 2
/** 0..255: opacity of the map at a point. */
export function edgeAlpha(lat, lon) {
  const qx = Math.abs((lon - C_LON) * M_LON) - (HALF_W - CORNER)
  const qy = Math.abs((lat - LAT0) * M_LAT) - (HALF_H - CORNER)
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - CORNER
  const t = Math.min(1, Math.max(0, (-outside + FADE_OUT) / (FADE_IN + FADE_OUT)))
  return Math.round(255 * t * t * (3 - 2 * t))
}

