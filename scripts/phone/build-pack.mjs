// Packs one area for the phone app into a single file: relief tiles, terrain heights, routes,
// lifts and names. One file means one download that is either complete or not there.
//
//   node scripts/phone/build-pack.mjs
//
// Layout: 'FIRN' · uint32 index length · index JSON · tile bytes.
// index.tiles: { 'r/z/x/y' | 'h/z/x/y': [offset, length] }, offsets from the first tile byte.
//   r = winter relief (webp), h = heights (webp, Terrarium: r*256 + g + b/256 - 32768 metres)
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fromFile } from 'geotiff'
import sharp from 'sharp'
import { RAW, REGION_DEG, ROOT, pool, toLV95 } from '../relief/common.mjs'

const AREA = { id: 'grindelwald-first', name: 'Grindelwald–First', west: 7.965, south: 46.6, east: 8.13, north: 46.71 }
const DETAIL = { r: 17, h: 14 } // deepest zoom inside the area
const REGION_ZOOM = 12 // the whole region up to here, as the view into the distance
const MIN_ZOOM = 8

// ---- Heights: every 2 m tile averaged to 4 m in one grid ----
const files = fs.readdirSync(path.join(RAW, 'alti2')).map((f) => ({ f, km: f.match(/\d{4}/g).map(Number) }))
const e0 = Math.min(...files.map((t) => t.km[0])), n0 = Math.min(...files.map((t) => t.km[1]))
const w = (Math.max(...files.map((t) => t.km[0])) - e0 + 1) * 250, h = (Math.max(...files.map((t) => t.km[1])) - n0 + 1) * 250
const grid = new Float32Array(w * h).fill(NaN)
await pool(files, 8, async ({ f, km }) => {
  const tif = await (await fromFile(path.join(RAW, 'alti2', f))).getImage()
  if (tif.getWidth() !== 500) throw new Error(`${f}: ${tif.getWidth()} px, expected 500`)
  const [src] = await tif.readRasters()
  const cx = (km[0] - e0) * 250, cy = h - (km[1] - n0 + 1) * 250
  for (let y = 0; y < 250; y++) for (let x = 0; x < 250; x++) {
    const i = y * 1000 + x * 2
    grid[(cy + y) * w + cx + x] = (src[i] + src[i + 1] + src[i + 500] + src[i + 501]) / 4
  }
})
const holes = grid.reduce((n, v) => n + (v > 300 && v < 4500 ? 0 : 1), 0)
if (holes) throw new Error(`${holes} height cells without a valid value`)

// Outside the grid the border height continues, so the ground doesn't drop to sea level there.
function heightAt(lat, lon) {
  const p = toLV95(lat, lon)
  const x = Math.min(w - 1.001, Math.max(0, (p.e / 1000 - e0) * 250 - 0.5))
  const y = Math.min(h - 1.001, Math.max(0, h - (p.n / 1000 - n0) * 250 - 0.5))
  const ix = x | 0, iy = y | 0, fx = x - ix, fy = y - iy, i = iy * w + ix
  return (grid[i] * (1 - fx) + grid[i + 1] * fx) * (1 - fy) + (grid[i + w] * (1 - fx) + grid[i + w + 1] * fx) * fy
}

const X = (lon, z) => ((lon + 180) / 360) * 2 ** z
const Y = (lat, z) => ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z
const LON = (x, z) => (x / 2 ** z) * 360 - 180
const LAT = (y, z) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI
function* cover(b, z) {
  for (let x = Math.floor(X(b.west, z)); x <= Math.floor(X(b.east, z)); x++)
    for (let y = Math.floor(Y(b.north, z)); y <= Math.floor(Y(b.south, z)); y++) yield [z, x, y]
}

async function heightTile(z, x, y) {
  const px = Buffer.alloc(256 * 256 * 3)
  for (let r = 0; r < 256; r++) {
    const lat = LAT(y + (r + 0.5) / 256, z)
    for (let c = 0; c < 256; c++) {
      const v = Math.round((heightAt(lat, LON(x + (c + 0.5) / 256, z)) + 32768) * 4) // steps of 25 cm
      const i = (r * 256 + c) * 3
      px[i] = v >> 10; px[i + 1] = (v >> 2) & 255; px[i + 2] = (v & 3) << 6
    }
  }
  return sharp(px, { raw: { width: 256, height: 256, channels: 3 } }).webp({ lossless: true, effort: 5 }).toBuffer()
}

const jobs = []
for (let z = MIN_ZOOM; z <= DETAIL.r; z++) for (const t of cover(z <= REGION_ZOOM ? REGION_DEG : AREA, z)) {
  jobs.push(['r', ...t])
  if (z <= DETAIL.h) jobs.push(['h', ...t])
}
// One ring of heights around the region, so the ground runs on instead of ending in a cliff.
const have = new Set(jobs.map((j) => j.join('/')))
for (const [z, x, y] of [...cover(REGION_DEG, MIN_ZOOM)]) for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
  const job = ['h', z, x + dx, y + dy]
  if (!have.has(job.join('/'))) { have.add(job.join('/')); jobs.push(job) }
}
const tiles = new Map(), bytes = { r: 0, h: 0 }, count = { r: 0, h: 0 }
let missing = 0
await pool(jobs, 12, async ([k, z, x, y]) => {
  const file = path.join(ROOT, `public/tiles/relief-winter/${z}/${x}/${y}.webp`)
  if (k === 'r' && !fs.existsSync(file)) return void missing++
  const data = k === 'r' ? await fs.promises.readFile(file) : await heightTile(z, x, y)
  tiles.set(`${k}/${z}/${x}/${y}`, data)
  bytes[k] += data.length; count[k]++
})

// ---- Routes, lifts and names that touch the area ----
const json = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data', f), 'utf8'))
const inside = ([lon, lat]) => lon > AREA.west && lon < AREA.east && lat > AREA.south && lat < AREA.north
const withHeight = ([lon, lat]) => [lon, lat, Math.round(heightAt(lat, lon))]
const sac = json('sac-routes.json'), lifts = json('lifts.json'), names = json('names.json')
const data = {
  sources: { routes: sac.source, lifts: lifts.sources.lifts, names: names.source, heights: 'swissALTI3D, swisstopo' },
  routes: sac.routes.filter((r) => r.lines.flat().some(inside)).map((r) => ({ ...r, lines: r.lines.map((l) => l.map(withHeight)) })),
  lifts: lifts.lifts.filter((l) => l.coords.some(inside)),
  names: names.points.filter((p) => inside([p.lon, p.lat])),
}

const index = { version: 1, area: AREA, minZoom: MIN_ZOOM, maxZoom: DETAIL, regionZoom: REGION_ZOOM, data, tiles: {} }
let offset = 0
const keys = [...tiles.keys()].sort()
for (const k of keys) { index.tiles[k] = [offset, tiles.get(k).length]; offset += tiles.get(k).length }
const head = Buffer.from(JSON.stringify(index)), prefix = Buffer.alloc(8)
prefix.write('FIRN'); prefix.writeUInt32LE(head.length, 4)
const out = Buffer.concat([prefix, head, ...keys.map((k) => tiles.get(k))])
const dir = path.join(ROOT, 'public/phone/areas')
fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(path.join(dir, `${AREA.id}.firn`), out)
const hash = createHash('sha256').update(out).digest('hex').slice(0, 12)
fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify([{ id: AREA.id, name: AREA.name, bytes: out.length, hash }], null, 1) + '\n')
console.log({ MB: +(out.length / 1e6).toFixed(1), reliefMB: +(bytes.r / 1e6).toFixed(1), heightMB: +(bytes.h / 1e6).toFixed(1), indexMB: +(head.length / 1e6).toFixed(2), count, missing, routes: data.routes.length, lifts: data.lifts.length, names: data.names.length, hash })
