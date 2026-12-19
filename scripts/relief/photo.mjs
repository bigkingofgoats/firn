// Step 4: fine ground texture from swisstopo's aerial photo (SWISSIMAGE), blended into the relief
// map. Only the photo's fine detail (a high-pass of its brightness: rock texture, scree, tree
// crowns, crevasses) is used, never its colours, so the map keeps its own style.
//
//   node scripts/relief/photo.mjs fetch                 download the photo at zoom 17 (~230 MB)
//   node scripts/relief/photo.mjs bake [--only x0,y0,x1,y1] [--styles night,summer]
//
// bake reads the plain relief from data/relief17-base/<style> (copied from public/tiles on the
// first run, so baking again never stacks), writes zoom 17 to public/tiles (or TILES_OUT) and
// rebuilds the zoomed-out levels. Re-render the plain relief with `npm run relief:tiles` first
// when the relief itself changes, then delete data/relief17-base and bake again.
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { REGION_DEG, ROOT, RAW, pool, fetchRetry } from './common.mjs'

process.env.RES = '0.5' // zoom 17 tile range in tiles.mjs
const { tileRange, buildPyramid } = await import('./tiles.mjs')
const { blur } = await import('./terrain.mjs')

const Z = 17
const TILE = 256
const PAD = 16 // neighbour pixels around each tile, so the filter has no tile seams
const PHOTO = path.join(RAW, 'photo17')
const BASE = path.join(ROOT, 'data/relief17-base')
const OUT = process.env.TILES_OUT ?? path.join(ROOT, 'public/tiles')
const OUT_NAME = { night: 'relief-winter', summer: 'relief-summer' }
const LC = { none: 0, forest: 1, scrub: 2, glacier: 3, water: 4, scree: 5, settlement: 6 }

const arg = (name) => {
  const i = process.argv.indexOf(name)
  return i > 0 ? process.argv[i + 1] : undefined
}
const cmd = process.argv[2]
const r = tileRange(Z)
const only = arg('--only')?.split(',').map(Number)
const tiles = []
for (let x = r.x0; x <= r.x1; x++)
  for (let y = r.y0; y <= r.y1; y++)
    if (!only || (x >= only[0] && x <= only[2] && y >= only[1] && y <= only[3])) tiles.push({ x, y })

const photoFile = (x, y) => path.join(PHOTO, String(x), `${y}.jpg`)

if (cmd === 'fetch') {
  // Include a one-tile ring, which the seam padding reads.
  const ring = []
  for (let x = r.x0 - 1; x <= r.x1 + 1; x++) for (let y = r.y0 - 1; y <= r.y1 + 1; y++) ring.push({ x, y })
  let done = 0
  await pool(ring, 8, async ({ x, y }) => {
    const f = photoFile(x, y)
    if (fs.existsSync(f)) return
    fs.mkdirSync(path.dirname(f), { recursive: true })
    try {
      fs.writeFileSync(f, await fetchRetry(`https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/${Z}/${x}/${y}.jpeg`))
    } catch (err) {
      console.warn(`photo ${x}/${y}: ${err.message}`)
    }
    if (++done % 1000 === 0) console.log(`  ${done} photos`)
  })
  console.log(`photos: ${ring.length} tiles in ${PHOTO}`)
} else if (cmd === 'bake') {
  const styles = (arg('--styles') ?? 'night,summer').split(',')
  const t0 = Date.now()

  // Land cover (5 m, class codes) and the smoothed slope (10 m normals) over the region.
  const raw = async (f, ch) => {
    const { data, info } = await sharp(path.join(ROOT, 'public/data', f)).raw().toBuffer({ resolveWithObject: true })
    return { data, W: info.width, H: info.height, ch: info.channels ?? ch }
  }
  const cover = await raw('terrain-cover.png', 1)
  const shape = await raw('terrain-shape.png', 3)
  const span = { w: REGION_DEG.east - REGION_DEG.west, h: REGION_DEG.north - REGION_DEG.south }
  const classAt = (lat, lon) => {
    const X = Math.min(cover.W - 1, Math.max(0, Math.floor(((lon - REGION_DEG.west) / span.w) * cover.W)))
    const Y = Math.min(cover.H - 1, Math.max(0, Math.floor(((REGION_DEG.north - lat) / span.h) * cover.H)))
    return cover.data[(Y * cover.W + X) * cover.ch]
  }
  const slopeAt = (lat, lon) => {
    const fx = ((lon - REGION_DEG.west) / span.w) * shape.W - 0.5
    const fy = ((REGION_DEG.north - lat) / span.h) * shape.H - 0.5
    const X = Math.min(shape.W - 2, Math.max(0, Math.floor(fx)))
    const Y = Math.min(shape.H - 2, Math.max(0, Math.floor(fy)))
    const u = Math.min(1, Math.max(0, fx - X))
    const v = Math.min(1, Math.max(0, fy - Y))
    const n = (c) => {
      const at = (xx, yy) => shape.data[(yy * shape.W + xx) * shape.ch + c] / 127.5 - 1
      return (at(X, Y) * (1 - u) + at(X + 1, Y) * u) * (1 - v) + (at(X, Y + 1) * (1 - u) + at(X + 1, Y + 1) * u) * v
    }
    const nx = n(0)
    const ny = n(1)
    const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny))
    return (Math.acos(Math.min(1, nz)) * 180) / Math.PI
  }
  const smooth = (a, b, v) => {
    const t = Math.min(1, Math.max(0, (v - a) / (b - a)))
    return t * t * (3 - 2 * t)
  }
  const y2lat = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** Z))) * 180) / Math.PI
  const x2lon = (x) => (x / 2 ** Z) * 360 - 180

  // Photo brightness for a tile plus PAD pixels of its neighbours (cached: neighbours repeat).
  const lumCache = new Map()
  const lum = async (x, y) => {
    const key = `${x}/${y}`
    if (lumCache.has(key)) return lumCache.get(key)
    let L = null
    const f = photoFile(x, y)
    if (fs.existsSync(f)) {
      try {
        const { data, info } = await sharp(f).removeAlpha().raw().toBuffer({ resolveWithObject: true })
        L = new Float32Array(TILE * TILE)
        for (let i = 0; i < L.length; i++) {
          const o = i * info.channels
          L[i] = (0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2]) / 255
        }
      } catch {
        L = null
      }
    }
    lumCache.set(key, L)
    if (lumCache.size > 4000) lumCache.delete(lumCache.keys().next().value)
    return L
  }
  const S = TILE + 2 * PAD
  /** High-pass of the photo brightness over the tile: detail finer than ~4 m, -0.25..0.25. */
  async function detail(x, y) {
    const centre = await lum(x, y)
    if (!centre) return null
    const L = new Float32Array(S * S)
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const src = (await lum(x + dx, y + dy)) ?? centre
        for (let j = 0; j < S; j++) {
          const sy = j - PAD - dy * TILE
          if (sy < 0 || sy >= TILE) continue
          for (let i = 0; i < S; i++) {
            const sx = i - PAD - dx * TILE
            if (sx < 0 || sx >= TILE) continue
            L[j * S + i] = src[sy * TILE + sx]
          }
        }
      }
    const B = blur(L, S, S, 3)
    const D = new Float32Array(TILE * TILE)
    for (let j = 0; j < TILE; j++)
      for (let i = 0; i < TILE; i++) {
        const k = (j + PAD) * S + i + PAD
        // Highlights a little softer than shadows: pale rock in the photo otherwise turns white.
        const d = L[k] - B[k]
        D[j * TILE + i] = Math.max(-0.25, Math.min(0.18, d > 0 ? d * 0.75 : d))
      }
    return D
  }

  // How much photo detail each kind of ground takes. Winter: rock faces, scree, forest crowns,
  // glacier crevasses; smooth snow stays smooth (the photo is summer). Summer: all ground.
  const GAIN = {
    night: { base: 0, rock: 1.15, forest: 0.9, scrub: 0.55, glacier: 0.45, scree: 0.5, settlement: 0.3, water: 0 },
    summer: { base: 0.55, rock: 1.1, forest: 0.95, scrub: 0.7, glacier: 0.5, scree: 0.9, settlement: 0.5, water: 0.1 },
  }
  const gainFor = (g, cls, slope) => {
    const rock = smooth(40, 52, slope)
    let v = g.base
    if (cls === LC.forest) v = g.forest
    else if (cls === LC.scrub) v = g.scrub
    else if (cls === LC.glacier) v = g.glacier
    else if (cls === LC.scree) v = Math.max(g.scree, g.base)
    else if (cls === LC.settlement) v = g.settlement
    else if (cls === LC.water) return g.water
    return Math.max(v, g.rock * rock)
  }

  for (const key of styles) {
    const baseDir = path.join(BASE, OUT_NAME[key])
    if (!fs.existsSync(baseDir)) {
      console.log(`saving the plain relief to ${baseDir}`)
      fs.cpSync(path.join(ROOT, 'public/tiles', OUT_NAME[key], String(Z)), baseDir, { recursive: true })
    }
  }

  let done = 0
  // Column by column, so the photo cache keeps the neighbours.
  tiles.sort((a, b) => a.x - b.x || a.y - b.y)
  for (const { x, y } of tiles) {
    const D = await detail(x, y)
    const gains = new Float32Array(TILE * TILE)
    if (D) {
      for (let j = 0; j < TILE; j++) {
        const lat = y2lat(y + (j + 0.5) / TILE)
        for (let i = 0; i < TILE; i++) {
          const lon = x2lon(x + (i + 0.5) / TILE)
          gains[j * TILE + i] = classAt(lat, lon) * 1000 + slopeAt(lat, lon) // packed: class, slope
        }
      }
    }
    for (const key of styles) {
      const src = path.join(BASE, OUT_NAME[key], String(x), `${y}.webp`)
      if (!fs.existsSync(src)) continue
      const dst = path.join(OUT, OUT_NAME[key], String(Z), String(x), `${y}.webp`)
      fs.mkdirSync(path.dirname(dst), { recursive: true })
      if (!D) {
        fs.copyFileSync(src, dst)
        continue
      }
      const { data } = await sharp(src).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
      const g = GAIN[key]
      for (let p = 0; p < TILE * TILE; p++) {
        const packed = gains[p]
        const cls = Math.floor(packed / 1000)
        const k = 1 + 1.6 * gainFor(g, cls, packed - cls * 1000) * D[p]
        const o = p * 4
        data[o] = Math.min(255, data[o] * k)
        data[o + 1] = Math.min(255, data[o + 1] * k)
        data[o + 2] = Math.min(255, data[o + 2] * k)
      }
      await sharp(data, { raw: { width: TILE, height: TILE, channels: 4 } })
        .webp({ quality: 84, effort: 4, alphaQuality: 90 })
        .toFile(dst)
    }
    if (++done % 500 === 0) console.log(`  ${done}/${tiles.length} tiles, ${((Date.now() - t0) / 1000).toFixed(0)}s`)
  }
  for (const key of styles) {
    await buildPyramid(key, OUT)
    console.log(`${OUT_NAME[key]}: levels rebuilt`)
  }
  console.log(`baked ${tiles.length} tiles in ${((Date.now() - t0) / 1000).toFixed(0)}s`)
} else {
  console.log('usage: node scripts/relief/photo.mjs fetch | bake [--only x0,y0,x1,y1] [--styles night,summer]')
}
