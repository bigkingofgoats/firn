// Finds individual trees, per 1 km tile, for the 3D forest:
// - forest trees: crown tops in the canopy height model (swissSURFACE3D surface − swissALTI3D
//   ground, at 1 m), inside swisstopo's forest and scrub outlines;
// - solitary trees: swisstopo's own tree points (meadows, villages), with heights from the canopy.
// Writes data/trees/<e>-<n>.json: [[e, n, ground, height, species], ...] (LV95 metres).
//
// Run: node scripts/trees/detect.mjs [pilot|region]
import fs from 'node:fs'
import path from 'node:path'
import { fromUrl } from 'geotiff'
import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { fileURLToPath } from 'node:url'
import { PILOT, RAW, REGION_LV95, ROOT, fetchRetry, pool, toLV95, toWGS84 } from '../relief/common.mjs'
import { LC, loadDemWindow, loadLandcoverPolys, rasterLandcover } from '../relief/terrain.mjs'

const AREA = process.argv[2] === 'region' ? REGION_LV95 : PILOT
const OUT = path.join(ROOT, 'data', 'trees')
const STAC = 'https://data.geo.admin.ch/api/stac/v0.9/collections/ch.swisstopo.swisssurface3d-raster/items'
const MIN_HEIGHT = 3 // m: lower vegetation is left to the map's forest texture
const MAX_REAL = 45 // m: taller "trees" are measurement errors at cliffs
const MAX_DRAWN = 40 // m: the tallest spruces in the region

export const SPECIES = { spruce: 0, larch: 1, broadleaf: 2 }

/** Deterministic pseudo-random number in [0, 1) from a position. */
export function hash(e, n, salt = 0) {
  let h = Math.imul((e * 73856093) ^ (n * 19349663) ^ (salt * 83492791), 0x5bd1e995)
  h ^= h >>> 15
  h = Math.imul(h, 0x27d4eb2d)
  h ^= h >>> 13
  return (h >>> 0) / 4294967296
}

/** Tree species by elevation (spruce forest, larch higher up, broadleaf in the valleys). */
function species(e, n, ground, solitary) {
  const r = hash(Math.round(e), Math.round(n), 7)
  const larch = ground < 1300 ? 0.04 : ground < 1700 ? 0.14 : 0.32
  let broad = ground < 900 ? 0.4 : ground < 1100 ? 0.18 : ground < 1300 ? 0.08 : ground < 1600 ? 0.03 : 0
  if (solitary) broad = Math.min(0.8, broad * 3)
  if (r < broad) return SPECIES.broadleaf
  if (r < broad + larch) return SPECIES.larch
  return SPECIES.spruce
}

/** Latest surface model tile for a km square. */
async function surfaceUrl(eKm, nKm) {
  const [lon0, lat0] = lv95ToLonLat(eKm * 1000 + 400, nKm * 1000 + 400)
  const [lon1, lat1] = lv95ToLonLat(eKm * 1000 + 600, nKm * 1000 + 600)
  const j = JSON.parse((await fetchRetry(`${STAC}?bbox=${lon0},${lat0},${lon1},${lat1}&limit=20`)).toString())
  const items = j.features.filter((f) => f.id.endsWith(`_${eKm}-${nKm}`)).sort((a, b) => (a.id < b.id ? 1 : -1))
  for (const it of items) {
    const tif = Object.values(it.assets).find((a) => a.href.endsWith('_0.5_2056_5728.tif'))
    if (tif) return tif.href
  }
  return null
}

function lv95ToLonLat(e, n) {
  const p = toWGS84(e, n)
  return [p.lon, p.lat]
}

/** Surface heights at 1 m for a km square, from the file's overview (only that part is downloaded). */
async function loadSurface(url) {
  const tiff = await fromUrl(url)
  const count = await tiff.getImageCount()
  let img = await tiff.getImage(0)
  for (let i = 1; i < count; i++) {
    const o = await tiff.getImage(i)
    if (o.getWidth() >= 1000) img = o
  }
  const w = img.getWidth()
  const [data] = await img.readRasters({ width: 1000, height: 1000, resampleMethod: 'bilinear' })
  return { z: data, w, native: w }
}

/** Solitary tree points (LV95) from the downloaded vector tiles. */
function loadTreePoints() {
  const dir = path.join(RAW, 'vt')
  const pts = []
  const seen = new Set()
  for (const f of fs.readdirSync(dir)) {
    if (!f.startsWith('base-')) continue
    const [, z, x, y] = f.replace('.pbf', '').split('-')
    const L = new VectorTile(new PbfReader(fs.readFileSync(path.join(dir, f)))).layers.landcover_pt
    if (!L) continue
    const n = 2 ** +z
    for (let i = 0; i < L.length; i++) {
      const ft = L.feature(i)
      if (ft.properties.subclass !== 'tree') continue
      for (const ring of ft.loadGeometry())
        for (const p of ring) {
          if (p.x < 0 || p.y < 0 || p.x > L.extent || p.y > L.extent) continue // tile buffer: counted in the neighbour
          const lon = ((+x + p.x / L.extent) / n) * 360 - 180
          const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (+y + p.y / L.extent)) / n))) * 180) / Math.PI
          const q = toLV95(lat, lon)
          const key = `${Math.round(q.e)}:${Math.round(q.n)}`
          if (seen.has(key)) continue
          seen.add(key)
          pts.push([q.e, q.n])
        }
    }
  }
  return pts
}

function boxBlur3(src, W, H) {
  const out = new Float32Array(src.length)
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let s = 0
      let c = 0
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx
          const yy = y + dy
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue
          s += src[yy * W + xx]
          c++
        }
      out[y * W + x] = s / c
    }
  return out
}

async function detectTile(eKm, nKm, polys, treePts) {
  const file = path.join(OUT, `${eKm}-${nKm}.json`)
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8')).length
  const win = { e0: eKm * 1000, e1: eKm * 1000 + 1000, n0: nKm * 1000, n1: nKm * 1000 + 1000 }
  // Forest mask at 1 m.
  const grid1 = { W: 1000, H: 1000, cs: 1, area: win }
  const lc = rasterLandcover(polys.filter((p) => p.cls === LC.forest || p.cls === LC.scrub), grid1)
  const mine = treePts.filter(([e, n]) => e >= win.e0 && e < win.e1 && n >= win.n0 && n < win.n1)
  let forestPx = 0
  for (let i = 0; i < lc.length; i++) if (lc[i]) forestPx++
  if (!forestPx && !mine.length) {
    fs.writeFileSync(file, '[]')
    return 0
  }
  const url = await surfaceUrl(eKm, nKm)
  if (!url) {
    fs.writeFileSync(file, '[]')
    return 0
  }
  const dsm = await loadSurface(url)
  const dem = await loadDemWindow(win, 2)
  // Canopy height at 1 m (ground bilinear from the 2 m model).
  const ground = new Float32Array(1000 * 1000)
  const chm = new Float32Array(1000 * 1000)
  for (let r = 0; r < 1000; r++)
    for (let c = 0; c < 1000; c++) {
      const gx = Math.min(dem.W - 1.001, Math.max(0, (c + 0.5) / 2 - 0.5))
      const gy = Math.min(dem.H - 1.001, Math.max(0, (r + 0.5) / 2 - 0.5))
      const x0 = Math.floor(gx)
      const y0 = Math.floor(gy)
      const fx = gx - x0
      const fy = gy - y0
      const z = dem.z
      const g =
        z[y0 * dem.W + x0] * (1 - fx) * (1 - fy) +
        z[y0 * dem.W + x0 + 1] * fx * (1 - fy) +
        z[(y0 + 1) * dem.W + x0] * (1 - fx) * fy +
        z[(y0 + 1) * dem.W + x0 + 1] * fx * fy
      const i = r * 1000 + c
      ground[i] = g
      const s = dsm.z[i]
      chm[i] = s > 0 ? Math.max(0, Math.min(55, s - g)) : 0
    }
  const smooth = boxBlur3(boxBlur3(chm, 1000, 1000), 1000, 1000)
  const trees = []
  // Crown tops: local maxima within a radius that grows with tree height.
  for (let r = 3; r < 997; r++)
    for (let c = 3; c < 997; c++) {
      const i = r * 1000 + c
      if (!lc[i]) continue
      const h = smooth[i]
      if (h < MIN_HEIGHT) continue
      const rad = h < 8 ? 1 : h < 18 ? 2 : 3
      let top = true
      for (let dy = -rad; dy <= rad && top; dy++)
        for (let dx = -rad; dx <= rad; dx++) {
          if ((!dx && !dy) || dx * dx + dy * dy > rad * rad + 1) continue
          const v = smooth[i + dy * 1000 + dx]
          if (v > h || (v === h && (dy < 0 || (dy === 0 && dx < 0)))) {
            top = false
            break
          }
        }
      if (!top) continue
      const e = win.e0 + c + 0.5
      const n = win.n1 - r - 0.5
      // Peak of the unsmoothed canopy nearby is closer to the real tree height.
      let hmax = 0
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) hmax = Math.max(hmax, chm[i + dy * 1000 + dx])
      // Implausible heights come from cliffs (surface and ground models slightly offset): skip.
      if (hmax > MAX_REAL) continue
      // A crown is wide: 2 m out, the canopy is still at least half as high. Masts and poles are not.
      let ring = 0
      for (const [dx, dy] of [[2, 0], [-2, 0], [0, 2], [0, -2], [1, 1], [-1, 1], [1, -1], [-1, -1]]) ring += smooth[i + dy * 1000 + dx]
      if (ring / 8 < 0.5 * h) continue
      const height = Math.min(hmax, MAX_DRAWN)
      trees.push([Math.round(e * 10) / 10, Math.round(n * 10) / 10, Math.round(ground[i] * 10) / 10, Math.round(height * 10) / 10, species(e, n, ground[i], false)])
    }
  for (const [e, n] of mine) {
    const c = Math.floor(e - win.e0)
    const r = Math.floor(win.n1 - n)
    if (c < 0 || r < 0 || c >= 1000 || r >= 1000) continue
    if (lc[r * 1000 + c]) continue // inside forest: already found from the canopy
    let h = 0
    for (let dy = -3; dy <= 3; dy++)
      for (let dx = -3; dx <= 3; dx++) {
        const rr = r + dy
        const cc = c + dx
        if (rr >= 0 && cc >= 0 && rr < 1000 && cc < 1000) h = Math.max(h, chm[rr * 1000 + cc])
      }
    if (h > MAX_REAL) h = 0
    h = Math.min(h, MAX_DRAWN)
    if (h < MIN_HEIGHT) h = 6 + hash(Math.round(e), Math.round(n), 3) * 8 // young or not in the surface model
    const g = ground[r * 1000 + c]
    trees.push([Math.round(e * 10) / 10, Math.round(n * 10) / 10, Math.round(g * 10) / 10, Math.round(h * 10) / 10, species(e, n, g, true)])
  }
  fs.writeFileSync(file, JSON.stringify(trees))
  return trees.length
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.mkdirSync(OUT, { recursive: true })
  const polys = loadLandcoverPolys()
  const treePts = loadTreePoints()
  console.log(`land cover polygons: ${polys.length}, solitary tree points: ${treePts.length}`)
  const tiles = []
  // One square for testing: node scripts/trees/detect.mjs tile 2645-1164
  if (process.argv[2] === 'tile') tiles.push(process.argv[3].split('-').map(Number))
  else
    for (let e = Math.floor(AREA.e0 / 1000); e < Math.ceil(AREA.e1 / 1000); e++)
      for (let n = Math.floor(AREA.n0 / 1000); n < Math.ceil(AREA.n1 / 1000); n++) tiles.push([e, n])
  let done = 0
  let total = 0
  const t0 = Date.now()
  await pool(tiles, 4, async ([e, n]) => {
    try {
      const found = await detectTile(e, n, polys, treePts)
      total += found
    } catch (err) {
      console.warn(`tile ${e}-${n} failed:`, err.message)
    }
    if (++done % 10 === 0 || done === tiles.length)
      console.log(`${done}/${tiles.length} tiles, ${total} trees, ${((Date.now() - t0) / 1000).toFixed(0)} s`)
  })
}
