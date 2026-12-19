// Renders the relief map as Web Mercator map tiles (public/tiles/relief-<season>/{z}/{x}/{y}.webp)
// for the whole app region, using worker threads. Run fetch.mjs first.
// Usage: node scripts/relief/tiles.mjs [--styles night,summer] [--only x0,y0,x1,y1]
// RES=0.5 renders from the 0.5 m elevation model (fetch with RES=0.5 first) down to zoom 17.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { REGION_DEG, ROOT, edgeAlpha, toLV95 } from './common.mjs'

// --res 0.5 is the same as RES=0.5 (workers inherit the environment).
if (process.argv.includes('--res')) process.env.RES = process.argv[process.argv.indexOf('--res') + 1]
/** Elevation grid in metres: 2 (zoom 16, ~1.6 m tiles) or 0.5 (zoom 17, ~0.8 m tiles). */
const CS = Number(process.env.RES ?? 2)
export const MAX_Z = CS < 1 ? 17 : 16
export const MIN_Z = 8
const TILE = 256
const BLOCK = 8 // tiles per block side
const MARGIN = 1000 // metres of terrain around a block, for the wide filters
/** Output folder per style key. */
const OUT_NAME = { night: 'relief-winter', summer: 'relief-summer' }
const OUT = process.env.TILES_OUT ?? path.join(ROOT, 'public/tiles') // TILES_OUT: test renders

const lon2x = (lon, z) => ((lon + 180) / 360) * 2 ** z
const lat2y = (lat, z) => {
  const r = (lat * Math.PI) / 180
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z
}
const x2lon = (x, z) => (x / 2 ** z) * 360 - 180
const y2lat = (y, z) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI

export function tileRange(z) {
  return {
    x0: Math.floor(lon2x(REGION_DEG.west, z)),
    x1: Math.floor(lon2x(REGION_DEG.east, z)),
    y0: Math.floor(lat2y(REGION_DEG.north, z)),
    y1: Math.floor(lat2y(REGION_DEG.south, z)),
  }
}

async function renderBlock({ bx, by, styles }) {
  const { loadDemWindow, loadLandcoverPolys } = await import('./terrain.mjs')
  const { analyse, paint } = await import('./compose.mjs')
  const { STYLES } = await import('./styles.mjs')
  globalThis.polys ??= loadLandcoverPolys()
  const r = tileRange(MAX_Z)
  const tx0 = Math.max(r.x0, bx)
  const ty0 = Math.max(r.y0, by)
  const tx1 = Math.min(r.x1, bx + BLOCK - 1)
  const ty1 = Math.min(r.y1, by + BLOCK - 1)
  // LV95 bounds of the block (corners and edge midpoints), plus margin, snapped to the grid.
  const pts = []
  for (const fx of [0, 0.5, 1])
    for (const fy of [0, 0.5, 1]) {
      const X = tx0 + fx * (tx1 + 1 - tx0)
      const Y = ty0 + fy * (ty1 + 1 - ty0)
      pts.push(toLV95(y2lat(Y, MAX_Z), x2lon(X, MAX_Z)))
    }
  const snap = (v, f) => f(v / CS) * CS
  const inner = {
    e0: Math.min(...pts.map((p) => p.e)),
    e1: Math.max(...pts.map((p) => p.e)),
    n0: Math.min(...pts.map((p) => p.n)),
    n1: Math.max(...pts.map((p) => p.n)),
  }
  const win = {
    e0: snap(inner.e0 - MARGIN, Math.floor),
    e1: snap(inner.e1 + MARGIN, Math.ceil),
    n0: snap(inner.n0 - MARGIN, Math.floor),
    n1: snap(inner.n1 + MARGIN, Math.ceil),
  }
  const dem = await loadDemWindow(win, CS)
  const a = analyse(dem, globalThis.polys)
  // Only paint the pixels the tiles actually sample.
  const px0 = Math.floor((inner.e0 - win.e0) / CS) - 2
  const px1 = Math.ceil((inner.e1 - win.e0) / CS) + 2
  const py0 = Math.floor((win.n1 - inner.n1) / CS) - 2
  const py1 = Math.ceil((win.n1 - inner.n0) / CS) + 2
  let written = 0
  for (const key of styles) {
    const rgb = paint(dem, a, STYLES[key], px0, py0, px1, py1)
    for (let tx = tx0; tx <= tx1; tx++)
      for (let ty = ty0; ty <= ty1; ty++) {
        const out = Buffer.alloc(TILE * TILE * 4)
        for (let j = 0; j < TILE; j++) {
          const lat = y2lat(ty + (j + 0.5) / TILE, MAX_Z)
          for (let i = 0; i < TILE; i++) {
            const lon = x2lon(tx + (i + 0.5) / TILE, MAX_Z)
            const q = toLV95(lat, lon)
            // Bilinear sample at pixel centres.
            const fx = (q.e - win.e0) / CS - 0.5
            const fy = (win.n1 - q.n) / CS - 0.5
            const x = Math.floor(fx)
            const y = Math.floor(fy)
            const u = fx - x
            const v = fy - y
            const i00 = (y * dem.W + x) * 3
            const i10 = i00 + 3
            const i01 = i00 + dem.W * 3
            const i11 = i01 + 3
            const o = (j * TILE + i) * 4
            out[o + 3] = edgeAlpha(lat, lon)
            for (let c = 0; c < 3; c++)
              out[o + c] =
                (rgb[i00 + c] * (1 - u) + rgb[i10 + c] * u) * (1 - v) + (rgb[i01 + c] * (1 - u) + rgb[i11 + c] * u) * v
          }
        }
        const dir = path.join(OUT, OUT_NAME[key], String(MAX_Z), String(tx))
        fs.mkdirSync(dir, { recursive: true })
        await sharp(out, { raw: { width: TILE, height: TILE, channels: 4 } })
          .webp({ quality: 84, effort: 4, alphaQuality: 90 })
          .toFile(path.join(dir, `${ty}.webp`))
        written++
      }
  }
  return written
}

/** Builds the zoomed-out levels from the finest one. Also used by photo.mjs. */
export async function buildPyramid(key, out = OUT) {
  const base = path.join(out, OUT_NAME[key])
  for (let z = MAX_Z - 1; z >= MIN_Z; z--) {
    const r = tileRange(z)
    for (let x = r.x0; x <= r.x1; x++)
      for (let y = r.y0; y <= r.y1; y++) {
        const comps = []
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          const f = path.join(base, String(z + 1), String(2 * x + dx), `${2 * y + dy}.webp`)
          if (fs.existsSync(f)) comps.push({ input: f, left: dx * TILE, top: dy * TILE })
        }
        if (!comps.length) continue
        const big = await sharp({ create: { width: 2 * TILE, height: 2 * TILE, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
          .composite(comps)
          .png()
          .toBuffer()
        const dir = path.join(base, String(z), String(x))
        fs.mkdirSync(dir, { recursive: true })
        await sharp(big).resize(TILE, TILE, { kernel: 'lanczos3' }).webp({ quality: 84, effort: 4, alphaQuality: 90 }).toFile(path.join(dir, `${y}.webp`))
      }
  }
}

if (isMainThread && process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name) => {
    const i = process.argv.indexOf(name)
    return i > 0 ? process.argv[i + 1] : undefined
  }
  const styles = (arg('--styles') ?? 'night,summer').split(',')
  const only = arg('--only')?.split(',').map(Number) // tile box at MAX_Z, for quick tests
  const r = tileRange(MAX_Z)
  const blocks = []
  for (let bx = r.x0; bx <= r.x1; bx += BLOCK)
    for (let by = r.y0; by <= r.y1; by += BLOCK) {
      if (only && (bx + BLOCK <= only[0] || bx > only[2] || by + BLOCK <= only[1] || by > only[3])) continue
      blocks.push({ bx, by, styles })
    }
  console.log(`z${MAX_Z}: ${r.x1 - r.x0 + 1}×${r.y1 - r.y0 + 1} tiles in ${blocks.length} blocks, styles ${styles.join(', ')}`)
  const t0 = Date.now()
  const nWorkers = Math.min(blocks.length, Math.max(1, Math.min(CS < 1 ? 4 : 8, os.cpus().length - 2))) // 0.5 m windows take ~3 GB each
  let next = 0
  let done = 0
  await Promise.all(
    Array.from({ length: nWorkers }, () => {
      const w = new Worker(fileURLToPath(import.meta.url), { workerData: {}, resourceLimits: { maxOldGenerationSizeMb: 4096 } })
      return new Promise((resolve, reject) => {
        const feed = () => (next < blocks.length ? w.postMessage(blocks[next++]) : (w.terminate(), resolve()))
        w.on('message', () => {
          done++
          if (done % 4 === 0 || done === blocks.length)
            console.log(`  ${done}/${blocks.length} blocks, ${((Date.now() - t0) / 1000).toFixed(0)}s`)
          feed()
        })
        w.on('error', reject)
        feed()
      })
    }),
  )
  for (const key of styles) {
    await buildPyramid(key)
    console.log(`${OUT_NAME[key]}: pyramid z${MIN_Z}–${MAX_Z - 1} done`)
  }
  // Tile range metadata for the app.
  const meta = { minZoom: MIN_Z, maxZoom: MAX_Z, region: REGION_DEG }
  for (const key of styles) fs.writeFileSync(path.join(OUT, OUT_NAME[key], 'meta.json'), JSON.stringify(meta))
  console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)}s`)
} else if (!isMainThread) {
  void workerData
  parentPort.on('message', async (job) => {
    const n = await renderBlock(job)
    parentPort.postMessage(n)
  })
}
