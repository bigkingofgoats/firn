// Sharper ground in the villages: extra map levels z18 (~0.4 m) and z19 (~0.2 m) over the built-up
// areas only, on top of the relief map (public/tiles/village-<style>/<z>/<x>/<y>.webp).
//
// Each tile is the plain relief, enlarged, with the fine texture of swisstopo's aerial photo
// (gardens, walls, parking, footpaths) and the roads and paths of swisstopo's map drawn as clean
// lines: in winter, roads are cleared (dark, wet), with a band of ploughed snow along each side.
//
// Steps:
//   zones  where the villages are (from the building tiles: built-up density), written as the
//          tile lists data/village/tiles.json (and public/data/village-tiles.json) and public/data/village-mask.png (for the live
//          terrain shader, on the same grid as terrain-shape.png)
//   fetch  the aerial photos for those tiles (data/raw/photo-village)
//   bake   the tiles
//
// Run: node scripts/relief/village.mjs zones|fetch|bake [--only x0,y0,x1,y1 (z19 tile range)]
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { REGION_DEG, REGION_LV95 as R, ROOT, toWGS84 } from './common.mjs'

const DIR = path.join(ROOT, 'data', 'village')
const PHOTO = path.join(ROOT, 'data', 'raw', 'photo-village')
const BASE17 = path.join(ROOT, 'data', 'relief17-base')
const VT = path.join(ROOT, 'data', 'raw', 'vt')
const OUT = (style) => path.join(ROOT, 'public', 'tiles', `village-${style}`)
const STYLES = ['winter', 'summer']
const STYLE_DIR = { winter: 'relief-winter', summer: 'relief-summer' }
/** Built-up density (share of 10 m cells with a building, within ~100 m) for each level. */
const ZONE = { 18: 0.06, 19: 0.1 }
const T = 256

const step = process.argv[2]
const onlyArg = process.argv.indexOf('--only')
const ONLY = onlyArg > 0 ? process.argv[onlyArg + 1].split(',').map(Number) : null

const tileXY = (lon, lat, z) => {
  const N = 2 ** z
  const r = (lat * Math.PI) / 180
  return [((lon + 180) / 360) * N, ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * N]
}

// ── zones ─────────────────────────────────────────────────────────────────────────────

async function zones() {
  const CS = 10
  const W = (R.e1 - R.e0) / CS
  const H = (R.n1 - R.n0) / CS
  const occ = new Uint8Array(W * H)
  const BDIR = path.join(ROOT, 'public', 'tiles', 'buildings')
  for (const f of fs.readdirSync(BDIR)) {
    if (!/^\d+-\d+\.glb$/.test(f)) continue
    const [eK, nK] = f.replace('.glb', '').split('-').map(Number)
    const b = fs.readFileSync(path.join(BDIR, f))
    const jl = b.readUInt32LE(12)
    const g = JSON.parse(b.subarray(20, 20 + jl).toString())
    const bin = b.subarray(20 + jl + 8)
    const acc = g.accessors[g.meshes[0].primitives[0].attributes.POSITION]
    const v = g.bufferViews[acc.bufferView]
    const p = new Float32Array(bin.buffer.slice(bin.byteOffset + v.byteOffset, bin.byteOffset + v.byteOffset + v.byteLength))
    // Positions are east/up/−north from the km square's centre (close enough to LV95 for a mask).
    for (let i = 0; i < p.length; i += 3) {
      const c = Math.floor((eK * 1000 + 500 + p[i] - R.e0) / CS)
      const r = Math.floor((R.n1 - (nK * 1000 + 500 - p[i + 2])) / CS)
      if (c >= 0 && r >= 0 && c < W && r < H) occ[r * W + c] = 1
    }
  }
  const I = new Float64Array((W + 1) * (H + 1))
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) I[(y + 1) * (W + 1) + x + 1] = occ[y * W + x] + I[y * (W + 1) + x + 1] + I[(y + 1) * (W + 1) + x] - I[y * (W + 1) + x]
  const box = (x0, y0, x1, y1) => {
    x0 = Math.max(0, x0), y0 = Math.max(0, y0), x1 = Math.min(W, x1), y1 = Math.min(H, y1)
    return I[y1 * (W + 1) + x1] - I[y0 * (W + 1) + x1] - I[y1 * (W + 1) + x0] + I[y0 * (W + 1) + x0]
  }
  const density = new Float32Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) density[y * W + x] = box(x - 10, y - 10, x + 11, y + 11) / 441

  const lists = { 18: new Set(), 19: new Set() }
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const d = density[y * W + x]
      if (d < ZONE[18]) continue
      const g = toWGS84(R.e0 + (x + 0.5) * CS, R.n1 - (y + 0.5) * CS)
      for (const z of [18, 19]) {
        if (d < ZONE[z]) continue
        const [tx, ty] = tileXY(g.lon, g.lat, z)
        lists[z].add(`${Math.floor(tx)},${Math.floor(ty)}`)
      }
    }
  fs.mkdirSync(DIR, { recursive: true })
  const json = Object.fromEntries(Object.entries(lists).map(([z, s]) => [z, [...s].map((k) => k.split(',').map(Number))]))
  fs.writeFileSync(path.join(DIR, 'tiles.json'), JSON.stringify(json))
  fs.writeFileSync(path.join(ROOT, 'public', 'data', 'village-tiles.json'), JSON.stringify(json)) // for the app

  // Mask for the live shader: 1 where village tiles exist (z18 zone), on terrain-shape's grid.
  const shape = await sharp(path.join(ROOT, 'public', 'data', 'terrain-shape.png')).metadata()
  const MW = shape.width
  const MH = shape.height
  const mask = Buffer.alloc(MW * MH)
  const z18 = lists[18]
  for (let y = 0; y < MH; y++) {
    const lat = REGION_DEG.north - ((y + 0.5) / MH) * (REGION_DEG.north - REGION_DEG.south)
    for (let x = 0; x < MW; x++) {
      const lon = REGION_DEG.west + ((x + 0.5) / MW) * (REGION_DEG.east - REGION_DEG.west)
      const [tx, ty] = tileXY(lon, lat, 18)
      if (z18.has(`${Math.floor(tx)},${Math.floor(ty)}`)) mask[y * MW + x] = 255
    }
  }
  await sharp(mask, { raw: { width: MW, height: MH, channels: 1 } }).blur(1.5).png({ compressionLevel: 9 }).toFile(path.join(ROOT, 'public', 'data', 'village-mask.png'))
  console.log(`zones: z18 ${json[18].length} tiles, z19 ${json[19].length} tiles; mask ${MW}×${MH}`)
}

// ── fetch ─────────────────────────────────────────────────────────────────────────────

function selected() {
  const lists = JSON.parse(fs.readFileSync(path.join(DIR, 'tiles.json'), 'utf8'))
  const out = []
  for (const z of [18, 19])
    for (const [x, y] of lists[z]) {
      if (ONLY) {
        const s = 2 ** (19 - z)
        if (x * s > ONLY[2] || (x + 1) * s - 1 < ONLY[0] || y * s > ONLY[3] || (y + 1) * s - 1 < ONLY[1]) continue
      }
      out.push([z, x, y])
    }
  return out
}

async function fetchPhotos() {
  const want = new Set()
  for (const [z, x, y] of selected()) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) want.add(`${z}/${x + dx}/${y + dy}`)
  const todo = [...want].filter((k) => !fs.existsSync(path.join(PHOTO, `${k}.jpeg`)))
  console.log(`photos: ${want.size} wanted, ${todo.length} to download`)
  let done = 0
  const worker = async () => {
    while (todo.length) {
      const k = todo.pop()
      const file = path.join(PHOTO, `${k}.jpeg`)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const res = await fetch(`https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/${k}.jpeg`)
          if (res.ok) fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()))
          break
        } catch {
          await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)))
        }
      }
      if (++done % 2000 === 0) console.log(`  ${done}`)
    }
  }
  await Promise.all(Array.from({ length: 16 }, worker))
}

// ── bake ──────────────────────────────────────────────────────────────────────────────

/** Luminance of an aerial photo tile with a 16 px border from its neighbours, or null. */
const PAD = 16
async function photoLum(z, x, y) {
  const S = T + 2 * PAD
  const lum = new Float32Array(S * S)
  let any = false
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const file = path.join(PHOTO, `${z}/${x + dx}/${y + dy}.jpeg`)
      if (!fs.existsSync(file)) continue
      const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true })
      if (dx === 0 && dy === 0) any = true
      for (let py = 0; py < T; py++) {
        const sy = py + (dy + 1) * T - (T - PAD)
        if (sy < 0 || sy >= S) continue
        for (let px = 0; px < T; px++) {
          const sx = px + (dx + 1) * T - (T - PAD)
          if (sx < 0 || sx >= S) continue
          const i = (py * T + px) * info.channels
          lum[sy * S + sx] = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255
        }
      }
    }
  return any ? lum : null
}

/** Separable box blur (radius r), three passes ≈ Gaussian. */
function blur(src, S, r) {
  let a = Float32Array.from(src)
  const b = new Float32Array(src.length)
  for (let pass = 0; pass < 3; pass++) {
    for (const horiz of [true, false]) {
      for (let j = 0; j < S; j++) {
        let acc = 0
        const at = (i) => a[horiz ? j * S + Math.min(S - 1, Math.max(0, i)) : Math.min(S - 1, Math.max(0, i)) * S + j]
        for (let i = -r; i <= r; i++) acc += at(i)
        for (let i = 0; i < S; i++) {
          b[horiz ? j * S + i : i * S + j] = acc / (2 * r + 1)
          acc += at(i + r + 1) - at(i - r)
        }
      }
      a.set(b)
    }
  }
  return a
}

/** The plain z17 relief, enlarged to this tile (bicubic), as float RGB. */
async function baseRelief(style, z, x, y) {
  const s = 2 ** (z - 17)
  const px = x >> (z - 17)
  const py = y >> (z - 17)
  const file = path.join(BASE17, STYLE_DIR[style], `${px}/${py}.webp`)
  if (!fs.existsSync(file)) return null
  const part = T / s
  const ox = (x - px * s) * part
  const oy = (y - py * s) * part
  // A 2 px margin around the crop keeps the enlargement seamless.
  const m = 2
  const left = Math.max(0, ox - m)
  const top = Math.max(0, oy - m)
  const w = Math.min(T, ox + part + m) - left
  const h = Math.min(T, oy + part + m) - top
  const big = await sharp(file)
    .removeAlpha()
    .extract({ left, top, width: w, height: h })
    .resize(w * s, h * s, { kernel: 'cubic' })
    .extract({ left: (ox - left) * s, top: (oy - top) * s, width: T, height: T })
    .raw()
    .toBuffer()
  return Float32Array.from(big, (v) => v / 255)
}

// Roads: width (m) and kind per swisstopo transportation class.
const ROAD = {
  motorway: [9, 'road'], trunk: [8, 'road'], primary: [7, 'road'], secondary: [6.5, 'road'], tertiary: [5.5, 'road'],
  minor: [4.2, 'road'], service: [3.2, 'road'], track: [2.6, 'track'], footway: [1.4, 'path'], path: [1.2, 'path'],
}

/** Road and path coverage for a tile: Float32 per pixel for paved roads, tracks and paths. */
function roads(z, x, y) {
  const s = 2 ** (z - 14)
  const X = Math.floor(x / s)
  const Y = Math.floor(y / s)
  const cov = { road: new Float32Array(T * T), track: new Float32Array(T * T), path: new Float32Array(T * T) }
  const file = path.join(VT, `base-14-${X}-${Y}.pbf`)
  if (!fs.existsSync(file)) return cov
  const vt = new VectorTile(new PbfReader(fs.readFileSync(file)))
  const L = vt.layers.transportation
  if (!L) return cov
  // Metres per pixel at this latitude.
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / 2 ** z))) * 180) / Math.PI
  const mpp = (40075016.7 * Math.cos((lat * Math.PI) / 180)) / (T * 2 ** z)
  const k = (T * s) / L.extent
  for (let i = 0; i < L.length; i++) {
    const f = L.feature(i)
    const spec = ROAD[f.properties.class]
    if (!spec || f.type !== 2) continue
    const [wm, kind] = spec
    if (f.properties.brunnel === 'tunnel') continue
    const half = wm / 2 / mpp
    const out = cov[kind]
    for (const line of f.loadGeometry()) {
      for (let j = 1; j < line.length; j++) {
        const ax = line[j - 1].x * k - (x - X * s) * T
        const ay = line[j - 1].y * k - (y - Y * s) * T
        const bx = line[j].x * k - (x - X * s) * T
        const by = line[j].y * k - (y - Y * s) * T
        const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - half - 2))
        const x1 = Math.min(T - 1, Math.ceil(Math.max(ax, bx) + half + 2))
        const y0 = Math.max(0, Math.floor(Math.min(ay, by) - half - 2))
        const y1 = Math.min(T - 1, Math.ceil(Math.max(ay, by) + half + 2))
        if (x0 > x1 || y0 > y1) continue
        const dx = bx - ax
        const dy = by - ay
        const ll = dx * dx + dy * dy || 1e-9
        for (let py = y0; py <= y1; py++)
          for (let px = x0; px <= x1; px++) {
            const t = Math.max(0, Math.min(1, ((px + 0.5 - ax) * dx + (py + 0.5 - ay) * dy) / ll))
            const d = Math.hypot(px + 0.5 - ax - t * dx, py + 0.5 - ay - t * dy)
            const c = Math.max(0, Math.min(1, half - d + 0.5))
            if (c > out[py * T + px]) out[py * T + px] = c
          }
      }
    }
  }
  return cov
}

const srgbLum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b
const ROAD_COL = {
  winter: { road: [0.42, 0.43, 0.47], track: null, path: null }, // only paved roads are cleared
  summer: { road: [0.5, 0.5, 0.5], track: [0.64, 0.6, 0.53], path: [0.66, 0.62, 0.55] },
}
/** Photo texture strength (as in photo.mjs, stronger here: this is what the sharp level is for). */
const GAIN = { winter: 0.3, summer: 0.8 }

async function bakeTile(style, z, x, y, lum, hp, cov) {
  const base = await baseRelief(style, z, x, y)
  if (!base) return false
  const out = Buffer.alloc(T * T * 3)
  const S = T + 2 * PAD
  // The base's brightness says how lit this spot is: roads take the same light.
  for (let py = 0; py < T; py++)
    for (let px = 0; px < T; px++) {
      const i = py * T + px
      let r = base[i * 3], g = base[i * 3 + 1], b = base[i * 3 + 2]
      const L = srgbLum(r, g, b)
      if (hp) {
        let d = hp[(py + PAD) * S + px + PAD]
        d = d > 0 ? Math.min(0.18, d) * 0.75 : Math.max(-0.25, d)
        const kk = 1 + 1.6 * GAIN[style] * d
        r *= kk, g *= kk, b *= kk
      }
      const light = Math.min(1.2, 0.35 + L * 0.8)
      for (const kind of ['path', 'track', 'road']) {
        const c = cov[kind][i]
        const col = ROAD_COL[style][kind]
        if (!c) continue
        if (!col) {
          // Winter tracks and paths: packed snow, a touch greyer than the snow around.
          r *= 1 - 0.09 * c, g *= 1 - 0.08 * c, b *= 1 - 0.05 * c
          continue
        }
        const tex = hp ? 1 + 0.6 * Math.max(-0.2, Math.min(0.15, hp[(py + PAD) * S + px + PAD])) : 1
        // Winter roads keep a thin film of packed snow in places (from the photo's texture).
        const film = style === 'winter' && hp ? Math.max(0, Math.min(1, 0.25 + 4 * hp[(py + PAD) * S + px + PAD])) * 0.35 : 0
        const cc = c * (1 - film)
        r += (col[0] * light * tex - r) * cc
        g += (col[1] * light * tex - g) * cc
        b += (col[2] * light * tex - b) * cc
      }
      if (style === 'winter') {
        // A band of ploughed snow along both sides of a cleared road: brighter, slightly blue.
        const near = bandAround(cov.road, px, py)
        if (near > 0) {
          const k2 = 0.22 * near
          r += (0.96 * light - r) * k2, g += (0.97 * light - g) * k2, b += (1.0 * light - b) * k2
        }
      }
      out[i * 3] = Math.max(0, Math.min(255, Math.round(r * 255)))
      out[i * 3 + 1] = Math.max(0, Math.min(255, Math.round(g * 255)))
      out[i * 3 + 2] = Math.max(0, Math.min(255, Math.round(b * 255)))
    }
  const file = path.join(OUT(style), `${z}/${x}/${y}.webp`)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  await sharp(out, { raw: { width: T, height: T, channels: 3 } }).webp({ quality: 82 }).toFile(file)
  return true
}

/** How much a pixel lies just outside a road (0..1): the road blurred, minus the road itself. */
function bandAround(road, px, py) {
  const here = road[py * T + px]
  if (here > 0.95) return 0
  let m = 0
  for (const [dx, dy] of [[3, 0], [-3, 0], [0, 3], [0, -3], [2, 2], [-2, 2], [2, -2], [-2, -2]]) {
    const xx = px + dx, yy = py + dy
    if (xx >= 0 && yy >= 0 && xx < T && yy < T) m = Math.max(m, road[yy * T + xx])
  }
  return m * (1 - here)
}

async function bake() {
  const list = selected()
  console.log(`bake: ${list.length} tiles × ${STYLES.length} styles`)
  const t0 = Date.now()
  let n = 0
  const queue = [...list]
  const worker = async () => {
    while (queue.length) {
      const [z, x, y] = queue.pop()
      const lum = await photoLum(z, x, y)
      const S = T + 2 * PAD
      // High-pass: photo minus its blur (radius ~3 px), as in photo.mjs.
      let hp = null
      if (lum) {
        const bl = blur(lum, S, 3)
        hp = new Float32Array(S * S)
        for (let i = 0; i < S * S; i++) hp[i] = lum[i] - bl[i]
      }
      const cov = roads(z, x, y)
      for (const style of STYLES) await bakeTile(style, z, x, y, lum, hp, cov)
      if (++n % 1000 === 0) console.log(`  ${n} (${((Date.now() - t0) / 1000).toFixed(0)} s)`)
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker))
  const bytes = (dir) => {
    let s = 0
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(path.join(d, e.name)) : (s += fs.statSync(path.join(d, e.name)).size) }
    if (fs.existsSync(dir)) walk(dir)
    return s
  }
  console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s; ${STYLES.map((s) => `${s} ${(bytes(OUT(s)) / 1e6).toFixed(0)} MB`).join(', ')}`)
}

if (step === 'zones') await zones()
else if (step === 'fetch') await fetchPhotos()
else if (step === 'bake') await bake()
else console.log('usage: node scripts/relief/village.mjs zones|fetch|bake [--only x0,y0,x1,y1]')
