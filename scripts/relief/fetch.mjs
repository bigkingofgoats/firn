// Downloads the source data for the relief map: swissALTI3D elevation tiles (1 km, 2 m) and
// swisstopo vector base map tiles (land cover, water, scree) for an area.
// Usage: node scripts/relief/fetch.mjs [pilot|region]   (default: region)
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { PILOT, RAW, REGION_LV95, fetchRetry, pool, toWGS84 } from './common.mjs'

const area = process.argv[2] === 'pilot' ? PILOT : REGION_LV95
console.log(`area: E ${area.e0}–${area.e1}, N ${area.n0}–${area.n1}`)
// --res 0.5 is the same as RES=0.5 (workers inherit the environment).
if (process.argv.includes('--res')) process.env.RES = process.argv[process.argv.indexOf('--res') + 1]
const RES = process.env.RES ?? '2' // '2' or '0.5'
const altiDir = path.join(RAW, `alti${RES}`)
const vtDir = path.join(RAW, 'vt')
fs.mkdirSync(altiDir, { recursive: true })
fs.mkdirSync(vtDir, { recursive: true })

// --- Elevation: one GeoTIFF per square kilometre, named by its south-west corner in km.
const alti = []
for (let e = area.e0; e < area.e1; e += 1000)
  for (let n = area.n0; n < area.n1; n += 1000) alti.push({ e: e / 1000, n: n / 1000 })

// The newest survey year differs per tile; the STAC API lists them.
const sw = toWGS84(area.e0, area.n0)
const ne = toWGS84(area.e1, area.n1)
const nw = toWGS84(area.e0, area.n1)
const se = toWGS84(area.e1, area.n0)
sw.lon = Math.min(sw.lon, nw.lon); ne.lon = Math.max(ne.lon, se.lon); sw.lat = Math.min(sw.lat, se.lat); ne.lat = Math.max(ne.lat, nw.lat)
const items = []
let url = `https://data.geo.admin.ch/api/stac/v0.9/collections/ch.swisstopo.swissalti3d/items?bbox=${sw.lon - 0.01},${sw.lat - 0.01},${ne.lon + 0.01},${ne.lat + 0.01}&limit=100`
while (url) {
  const j = JSON.parse(await fetchRetry(url))
  items.push(...j.features)
  url = j.links.find((l) => l.rel === 'next')?.href
}
const latest = new Map()
for (const it of items) {
  const m = it.id.match(/_(\d{4})_(\d{4})-(\d{4})$/)
  if (!m) continue
  const key = `${m[2]}-${m[3]}`
  if (!latest.has(key) || latest.get(key).year < +m[1]) latest.set(key, { year: +m[1], item: it })
}

let got = 0
let done = 0
await pool(alti, 8, async ({ e, n }) => {
  const file = path.join(altiDir, `${e}-${n}.tif`)
  if (fs.existsSync(file)) return
  const hit = latest.get(`${e}-${n}`)
  const asset = hit && Object.values(hit.item.assets).find((a) => a.href.endsWith(`_${RES}_2056_5728.tif`))
  if (!asset) return console.warn(`no elevation tile ${e}-${n}`)
  fs.writeFileSync(file, await fetchRetry(asset.href))
  got++
  if (++done % 50 === 0) console.log(`  ${done} tiles`)
})
console.log(`elevation: ${alti.length} tiles (${got} downloaded) in ${altiDir}`)

// --- Vector tiles at z14 covering the area (with a small margin).
const Z = 14
const tileXY = (lat, lon) => {
  const n = 2 ** Z
  const r = (lat * Math.PI) / 180
  return [Math.floor(((lon + 180) / 360) * n), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)]
}
const corners = [toWGS84(area.e0, area.n0), toWGS84(area.e1, area.n0), toWGS84(area.e0, area.n1), toWGS84(area.e1, area.n1)]
const xs = corners.map((c) => tileXY(c.lat, c.lon)[0])
const ys = corners.map((c) => tileXY(c.lat, c.lon)[1])
const vts = []
for (let x = Math.min(...xs); x <= Math.max(...xs); x++)
  for (let y = Math.min(...ys); y <= Math.max(...ys); y++)
    for (const set of ['base', 'relief']) vts.push({ set, x, y })
await pool(vts, 6, async ({ set, x, y }) => {
  const file = path.join(vtDir, `${set}-${Z}-${x}-${y}.pbf`)
  if (fs.existsSync(file)) return
  let buf = await fetchRetry(`https://vectortiles.geo.admin.ch/tiles/ch.swisstopo.${set}.vt/v1.0.0/${Z}/${x}/${y}.pbf`)
  if (buf[0] === 0x1f) buf = zlib.gunzipSync(buf)
  fs.writeFileSync(file, buf)
})
console.log(`vector tiles: ${vts.length} in ${vtDir}`)
