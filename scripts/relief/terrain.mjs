// Loads the elevation mosaic and land cover for an area and derives the rasters the relief
// styles need: soft multi-directional light, hollows and crests, slope and a land cover grid.
import fs from 'node:fs'
import path from 'node:path'
import { fromFile } from 'geotiff'
import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { RAW, toLV95 } from './common.mjs'

export const LC = { none: 0, forest: 1, scrub: 2, glacier: 3, water: 4, scree: 5, settlement: 6 }

/** Elevation mosaic, row 0 = north edge. */
export async function loadDem(area, res = 2) {
  const cs = res
  const W = Math.round((area.e1 - area.e0) / cs)
  const H = Math.round((area.n1 - area.n0) / cs)
  const z = new Float32Array(W * H).fill(NaN)
  const dir = path.join(RAW, `alti${res}`)
  for (const f of fs.readdirSync(dir)) {
    const tif = await fromFile(path.join(dir, f))
    const img = await tif.getImage()
    const [minX, , , maxY] = img.getBoundingBox()
    const [data] = await img.readRasters()
    const w = img.getWidth()
    const h = img.getHeight()
    const c0 = Math.round((minX - area.e0) / cs)
    const r0 = Math.round((area.n1 - maxY) / cs)
    for (let r = 0; r < h; r++) {
      const rr = r0 + r
      if (rr < 0 || rr >= H) continue
      for (let c = 0; c < w; c++) {
        const cc = c0 + c
        if (cc < 0 || cc >= W) continue
        const v = data[r * w + c]
        z[rr * W + cc] = v < -1000 ? NaN : v
      }
    }
  }
  // Fill any gaps from neighbours (rare at tile seams).
  for (let i = 0; i < z.length; i++) if (Number.isNaN(z[i])) z[i] = z[i - 1] ?? z[i + W] ?? 0
  return { z, W, H, cs, area }
}

/** Separable box blur, repeated `passes` times (3 passes ≈ Gaussian with sigma ≈ r). */
export function blur(src, W, H, r, passes = 3) {
  if (r < 1) return src.slice()
  let a = src.slice()
  let b = new Float32Array(a.length)
  const line = new Float32Array(Math.max(W, H))
  for (let p = 0; p < passes; p++) {
    // Horizontal
    for (let y = 0; y < H; y++) {
      const o = y * W
      let sum = 0
      for (let x = -r; x <= r; x++) sum += a[o + Math.min(W - 1, Math.max(0, x))]
      for (let x = 0; x < W; x++) {
        b[o + x] = sum / (2 * r + 1)
        sum += a[o + Math.min(W - 1, x + r + 1)] - a[o + Math.max(0, x - r)]
      }
    }
    // Vertical
    for (let x = 0; x < W; x++) {
      for (let y = 0; y < H; y++) line[y] = b[y * W + x]
      let sum = 0
      for (let y = -r; y <= r; y++) sum += line[Math.min(H - 1, Math.max(0, y))]
      for (let y = 0; y < H; y++) {
        a[y * W + x] = sum / (2 * r + 1)
        sum += line[Math.min(H - 1, y + r + 1)] - line[Math.max(0, y - r)]
      }
    }
  }
  return a
}

/** Lambert light from several directions, each [azimuth°, altitude°, weight]. */
export function shade(z, W, H, cs, lights) {
  const out = new Float32Array(W * H)
  const L = lights.map(([az, alt, w]) => {
    const a = (az * Math.PI) / 180
    const h = (alt * Math.PI) / 180
    return [Math.sin(a) * Math.cos(h), Math.cos(a) * Math.cos(h), Math.sin(h), w]
  })
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      const xl = x > 0 ? i - 1 : i
      const xr = x < W - 1 ? i + 1 : i
      const yu = y > 0 ? i - W : i
      const yd = y < H - 1 ? i + W : i
      const dzdx = (z[xr] - z[xl]) / (cs * (xr - xl || 1))
      const dzdy = (z[yu] - z[yd]) / (cs * ((yd - yu) / W || 1))
      const inv = 1 / Math.sqrt(dzdx * dzdx + dzdy * dzdy + 1)
      const nx = -dzdx * inv
      const ny = -dzdy * inv
      const nz = inv
      let v = 0
      for (const [lx, ly, lz, w] of L) v += w * Math.max(0, nx * lx + ny * ly + nz * lz)
      out[i] = v
    }
  return out
}

export function slopeDeg(z, W, H, cs) {
  const out = new Float32Array(W * H)
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x
      const dzdx = (z[i + 1] - z[i - 1]) / (2 * cs)
      const dzdy = (z[i - W] - z[i + W]) / (2 * cs)
      out[i] = (Math.atan(Math.hypot(dzdx, dzdy)) * 180) / Math.PI
    }
  return out
}

/** Rasterises swisstopo base map land cover (z14 vector tiles) onto the elevation grid. */
export function loadLandcover(dem) {
  const { W, H, cs, area } = dem
  const grid = new Uint8Array(W * H)
  const dir = path.join(RAW, 'vt')
  const kinds = {}
  const fill = (rings, cls) => {
    // Even-odd scanline fill over all rings (holes included).
    let minR = H
    let maxR = 0
    for (const ring of rings) for (const [, r] of ring) (minR = Math.min(minR, r)), (maxR = Math.max(maxR, r))
    for (let row = Math.max(0, Math.floor(minR)); row <= Math.min(H - 1, Math.ceil(maxR)); row++) {
      const yc = row + 0.5
      const xs = []
      for (const ring of rings)
        for (let k = 0, j = ring.length - 1; k < ring.length; j = k++) {
          const [x1, y1] = ring[k]
          const [x2, y2] = ring[j]
          if (y1 > yc !== y2 > yc) xs.push(x1 + ((yc - y1) * (x2 - x1)) / (y2 - y1))
        }
      xs.sort((a, b) => a - b)
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil(xs[k] - 0.5))
        const c1 = Math.min(W - 1, Math.floor(xs[k + 1] - 0.5))
        for (let c = c0; c <= c1; c++) {
          const i = row * W + c
          // Water and glacier win over wood; wood over scree.
          if (cls === LC.water || cls === LC.glacier || grid[i] === 0 || (grid[i] === LC.scree && cls !== LC.scree)) grid[i] = cls
        }
      }
    }
  }
  for (const f of fs.readdirSync(dir)) {
    const [set, z, x, y] = f.replace('.pbf', '').split('-')
    const tile = new VectorTile(new PbfReader(fs.readFileSync(path.join(dir, f))))
    const n = 2 ** +z
    const toPx = (px, py, extent) => {
      const lon = ((+x + px / extent) / n) * 360 - 180
      const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (+y + py / extent)) / n))) * 180) / Math.PI
      const { e, n: no } = toLV95(lat, lon)
      return [(e - area.e0) / cs, (area.n1 - no) / cs]
    }
    const layer = (name, classify) => {
      const L = tile.layers[name]
      if (!L) return
      for (let i = 0; i < L.length; i++) {
        const ft = L.feature(i)
        const cls = classify(ft.properties)
        kinds[`${set}/${name}/${ft.type}/${ft.properties.class ?? ''}/${ft.properties.subclass ?? ''}`] =
          (kinds[`${set}/${name}/${ft.type}/${ft.properties.class ?? ''}/${ft.properties.subclass ?? ''}`] ?? 0) + 1
        if (!cls || ft.type !== 3) continue
        const rings = ft.loadGeometry().map((ring) => ring.map((p) => toPx(p.x, p.y, L.extent)))
        fill(rings, cls)
      }
    }
    if (set === 'base') {
      layer('landcover', (p) =>
        p.subclass === 'forest' || p.subclass === 'woody_plant'
          ? LC.forest
          : p.subclass === 'scrub' || p.subclass === 'loose_forest'
            ? LC.scrub
            : p.subclass === 'glacier'
              ? LC.glacier
              : 0,
      )
      layer('water', (p) => (p.class === 'lake' || p.class === 'river' || p.class === 'pool' ? LC.water : 0))
      layer('landuse', (p) => (p.class === 'residential' ? LC.settlement : 0))
    } else {
      layer('scree', () => LC.scree)
    }
  }
  return { grid, kinds }
}

// --- Windowed access for the tile renderer -------------------------------------------------

const demCache = new Map()
async function demTile(res, eKm, nKm) {
  const key = `${res}/${eKm}-${nKm}`
  if (demCache.has(key)) return demCache.get(key)
  const file = path.join(RAW, `alti${res}`, `${eKm}-${nKm}.tif`)
  let tile = null
  if (fs.existsSync(file)) {
    const img = await (await fromFile(file)).getImage()
    const [data] = await img.readRasters()
    tile = { data, w: img.getWidth(), h: img.getHeight() }
  }
  demCache.set(key, tile)
  // 0.5 m tiles are 16 MB each in memory: keep fewer of them.
  if (demCache.size > (res < 1 ? 24 : 120)) demCache.delete(demCache.keys().next().value)
  return tile
}

/** Elevation for an LV95 window (whole metres, multiple of cs), row 0 = north. Missing = NaN. */
export async function loadDemWindow(win, res = 2) {
  const cs = res
  const W = Math.round((win.e1 - win.e0) / cs)
  const H = Math.round((win.n1 - win.n0) / cs)
  const z = new Float32Array(W * H).fill(NaN)
  for (let eKm = Math.floor(win.e0 / 1000); eKm < Math.ceil(win.e1 / 1000); eKm++)
    for (let nKm = Math.floor(win.n0 / 1000); nKm < Math.ceil(win.n1 / 1000); nKm++) {
      const t = await demTile(res, eKm, nKm)
      if (!t) continue
      const c0 = Math.round((eKm * 1000 - win.e0) / cs)
      const r0 = Math.round((win.n1 - (nKm + 1) * 1000) / cs)
      for (let r = 0; r < t.h; r++) {
        const rr = r0 + r
        if (rr < 0 || rr >= H) continue
        for (let c = 0; c < t.w; c++) {
          const cc = c0 + c
          if (cc < 0 || cc >= W) continue
          const v = t.data[r * t.w + c]
          z[rr * W + cc] = v < -1000 ? NaN : v
        }
      }
    }
  // Missing data (outside Switzerland, never inside the region): nearest valid value along rows.
  let valid = 0
  for (let i = 0; i < z.length; i++) if (!Number.isNaN(z[i])) valid++
  const missing = z.length - valid
  if (valid && missing) {
    for (let y = 0; y < H; y++) {
      let last = NaN
      for (let x = 0; x < W; x++) {
        const i = y * W + x
        if (Number.isNaN(z[i])) z[i] = last
        else last = z[i]
      }
      last = NaN
      for (let x = W - 1; x >= 0; x--) {
        const i = y * W + x
        if (Number.isNaN(z[i])) z[i] = last
        else last = z[i]
      }
    }
    for (let i = 0; i < z.length; i++) if (Number.isNaN(z[i])) z[i] = 1000
  }
  return { z, W, H, cs, area: win, missing }
}

const CLASSIFY = {
  base: {
    landcover: (p) =>
      p.subclass === 'forest' || p.subclass === 'woody_plant'
        ? LC.forest
        : p.subclass === 'scrub' || p.subclass === 'loose_forest'
          ? LC.scrub
          : p.subclass === 'glacier'
            ? LC.glacier
            : 0,
    water: (p) => (p.class === 'lake' || p.class === 'river' || p.class === 'pool' ? LC.water : 0),
  },
  relief: { scree: () => LC.scree },
}

/** All land cover polygons from the downloaded vector tiles, as LV95 rings with bounding boxes. */
export function loadLandcoverPolys() {
  const dir = path.join(RAW, 'vt')
  const polys = []
  let skipped = 0
  for (const f of fs.readdirSync(dir)) {
    const [set, z, x, y] = f.replace('.pbf', '').split('-')
    const tile = new VectorTile(new PbfReader(fs.readFileSync(path.join(dir, f))))
    const n = 2 ** +z
    for (const [name, classify] of Object.entries(CLASSIFY[set] ?? {})) {
      const L = tile.layers[name]
      if (!L) continue
      for (let i = 0; i < L.length; i++) {
        const ft = L.feature(i)
        if (ft.type !== 3) continue
        const cls = classify(ft.properties)
        if (!cls) continue
        let e0 = Infinity, e1 = -Infinity, n0 = Infinity, n1 = -Infinity
        const rings = ft.loadGeometry().map((ring) =>
          ring.map((p) => {
            const lon = ((+x + p.x / L.extent) / n) * 360 - 180
            const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (+y + p.y / L.extent)) / n))) * 180) / Math.PI
            const q = toLV95(lat, lon)
            e0 = Math.min(e0, q.e); e1 = Math.max(e1, q.e); n0 = Math.min(n0, q.n); n1 = Math.max(n1, q.n)
            return [q.e, q.n]
          }),
        )
        // A few features decode with invalid points; skip those rings (and empty features).
        const ok = rings.filter((r) => r.length >= 3 && r.every(([e, n]) => Number.isFinite(e) && Number.isFinite(n)))
        if (ok.length !== rings.length) skipped++
        if (!ok.length || !Number.isFinite(e0 + e1 + n0 + n1)) continue
        polys.push({ cls, rings: ok, e0, e1, n0, n1 })
      }
    }
  }
  // Paint order: scree, then wood, then glacier and water on top.
  const order = { [LC.scree]: 0, [LC.scrub]: 1, [LC.forest]: 2, [LC.glacier]: 3, [LC.water]: 4 }
  polys.sort((a, b) => order[a.cls] - order[b.cls])
  if (skipped && !globalThis.__lcWarned) (globalThis.__lcWarned = true), console.warn(`land cover: ${skipped} features had invalid points`)
  return polys
}

/** Rasterises land cover polygons onto a DEM window grid. */
export function rasterLandcover(polys, dem) {
  const { W, H, cs, area } = dem
  const grid = new Uint8Array(W * H)
  for (const p of polys) {
    if (p.e1 < area.e0 || p.e0 > area.e1 || p.n1 < area.n0 || p.n0 > area.n1) continue
    const rings = p.rings.map((r) => r.map(([e, n]) => [(e - area.e0) / cs, (area.n1 - n) / cs]))
    const r0 = Math.max(0, Math.floor((area.n1 - p.n1) / cs))
    const r1 = Math.min(H - 1, Math.ceil((area.n1 - p.n0) / cs))
    const xs = []
    for (let row = r0; row <= r1; row++) {
      const yc = row + 0.5
      xs.length = 0
      for (const ring of rings)
        for (let k = 0, j = ring.length - 1; k < ring.length; j = k++) {
          const [x1, y1] = ring[k]
          const [x2, y2] = ring[j]
          if (y1 > yc !== y2 > yc) xs.push(x1 + ((yc - y1) * (x2 - x1)) / (y2 - y1))
        }
      xs.sort((a, b) => a - b)
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil(xs[k] - 0.5))
        const c1 = Math.min(W - 1, Math.floor(xs[k + 1] - 0.5))
        if (c0 <= c1) grid.fill(p.cls, row * W + c0, row * W + c1 + 1)
      }
    }
  }
  return grid
}
