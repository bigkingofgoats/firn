// Builds the Grindelwald Terminal model (Stage 3: massing plus facade and roof detail) as public/models/terminal/terminal.glb.
//
// The building shapes are swissBUILDINGS3D 3.0's own surfaces for the Terminal and its parking
// garage, sorted into materials (concrete, timber fins, glass, hall roof, green roof). Parts the
// dataset lacks are added from the photos and drawings: the Eiger Express cable gantry by the river
// and the wooden footbridge. Sizes not measurable from data are estimates (marked below).
//
// Usage: node scripts/terminal/build-model.mjs   (needs data/terminal/buildings.json and plan.json)
import fs from 'node:fs'
import earcut from 'earcut'
import sharp from 'sharp'
import { toWGS84 } from '../relief/common.mjs'
import { buildSurroundings } from './surroundings.mjs'

const OUT = 'public/models/terminal'
const { buildings } = JSON.parse(fs.readFileSync('data/terminal/buildings.json'))
const plan = JSON.parse(fs.readFileSync('data/terminal/plan.json'))
const TERMINAL = '961244BB20'
const GARAGE = '59B44E26AE'
const byId = (id) => buildings.find((b) => b.id.endsWith(id))

// ── Materials (plain PBR colours; detail is modelled as geometry) ──────────────

const MATERIALS = [
  { name: 'concrete', color: [0.74, 0.73, 0.7], rough: 0.9, metal: 0 },
  { name: 'timber', color: [0.72, 0.53, 0.33], rough: 0.8, metal: 0 },
  { name: 'glass', color: [0.12, 0.16, 0.2], rough: 0.05, metal: 0.3, alpha: 0.62 }, // see-through, tinted
  { name: 'hallRoof', color: [0.76, 0.77, 0.78], rough: 0.55, metal: 0.1 },
  { name: 'greenRoof', color: [0.29, 0.39, 0.18], rough: 1, metal: 0 },
  { name: 'steel', color: [0.55, 0.57, 0.6], rough: 0.4, metal: 0.8 },
  { name: 'weatheredTimber', color: [0.55, 0.5, 0.43], rough: 0.9, metal: 0 },
  { name: 'darkTimber', color: [0.33, 0.29, 0.25], rough: 0.9, metal: 0 },
  { name: 'shadow', color: [0.17, 0.16, 0.15], rough: 0.9, metal: 0 }, // wall behind fins and slats
  { name: 'frame', color: [0.27, 0.28, 0.3], rough: 0.5, metal: 0.6 }, // window frames
  { name: 'floor', color: [0.5, 0.5, 0.48], rough: 0.95, metal: 0 }, // rubber-granulate floors
  { name: 'interior', color: [0.3, 0.29, 0.28], rough: 0.9, metal: 0 }, // inner faces of walls and roofs (in shade)
  { name: 'light', color: [1, 0.93, 0.8], rough: 1, metal: 0, emissive: [1, 0.88, 0.68] }, // ceiling lights
  { name: 'crevice', color: [0.78, 0.9, 1], rough: 0.1, metal: 0, emissive: [0.55, 0.72, 0.9] }, // glacier-crevice skylight
  { name: 'machine', color: [0.42, 0.44, 0.47], rough: 0.45, metal: 0.7 }, // station rails and bullwheels
  // Surroundings (Stage 5)
  { name: 'asphalt', color: [0.25, 0.25, 0.26], rough: 0.9, metal: 0, winterColor: [0.15, 0.15, 0.16] }, // cleared and wet in winter
  { name: 'marking', color: [0.86, 0.86, 0.82], rough: 0.7, metal: 0 },
  { name: 'path', color: [0.5, 0.48, 0.44], rough: 0.95, metal: 0, winterColor: [0.82, 0.84, 0.87] }, // footpaths: snowed over in winter
  { name: 'ballast', color: [0.4, 0.38, 0.35], rough: 1, metal: 0 },
  { name: 'canopy', color: [0.62, 0.63, 0.64], rough: 0.6, metal: 0.3, winterColor: [0.9, 0.92, 0.95] },
  { name: 'water', color: [0.24, 0.42, 0.45], rough: 0.12, metal: 0.1, alpha: 0.85 },
  { name: 'snowBank', color: [0.9, 0.92, 0.95], rough: 0.9, metal: 0, winterOnly: true },
]
const M = Object.fromEntries(MATERIALS.map((m, i) => [m.name, i]))

// ── Local frame: east/north/up metres around the Eiger Express hall ──────────────────────

const [E0, N0] = plan.terminal.eigerExpressHall.centreLV95
const H0 = 936 // riverside ground level (m)
const C = toWGS84(E0, N0)
const A = 6378137
const rad = (d) => (d * Math.PI) / 180
const kx = 111412.84 * Math.cos(rad(C.lat)) - 93.5 * Math.cos(3 * rad(C.lat))
const ky = 111132.954 - 559.822 * Math.cos(2 * rad(C.lat)) + 1.175 * Math.cos(4 * rad(C.lat))
/** LV95 + height → local [east, north, up] (with the earth's curvature drop, as the building tiles). */
function local([e, n, z]) {
  const g = toWGS84(e, n)
  const x = (g.lon - C.lon) * kx, y = (g.lat - C.lat) * ky
  return [x, y, z - H0 - (x * x + y * y) / (2 * A)]
}

// ── Geometry collection per material ─────────────────────────────────────────────────────

const parts = MATERIALS.map(() => ({ pos: [], nrm: [], uv: [] }))
/** The light far-away model gets every triangle drawn while `far` is on (no interior or small detail). */
let far = true
const farParts = MATERIALS.map(() => ({ pos: [], nrm: [], uv: [] }))
const setFar = (v) => { far = v }
/** Texture coordinates for a material's triangles, when set (a function of local position). */
let uvOf = null
function tri(mat, a, b, c) {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
  let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
  const l = Math.hypot(...n)
  if (l < 1e-9) return
  n = n.map((x) => x / l)
  for (const p of far ? [parts[mat], farParts[mat]] : [parts[mat]]) {
    for (const q of [a, b, c]) {
      p.pos.push(q[0], q[2], -q[1]); p.nrm.push(n[0], n[2], -n[1]) // glTF: Y up
      if (uvOf) p.uv.push(...uvOf(q))
    }
  }
}
function polygon(mat, ring) {
  // Newell normal, project to the dominant plane, earcut, keep the ring's winding.
  let nx = 0, ny = 0, nz = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length]
    nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1])
  }
  const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz)
  const [i0, i1] = az >= ax && az >= ay ? [0, 1] : ax >= ay ? [1, 2] : [0, 2]
  const idx = earcut(ring.flatMap((p) => [p[i0], p[i1]]))
  // Keep each triangle facing the same way as the ring (its outside, in CityGML).
  for (let k = 0; k < idx.length; k += 3) {
    const [a, b, c] = [ring[idx[k]], ring[idx[k + 1]], ring[idx[k + 2]]]
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    const d = (u[1] * v[2] - u[2] * v[1]) * nx + (u[2] * v[0] - u[0] * v[2]) * ny + (u[0] * v[1] - u[1] * v[0]) * nz
    d >= 0 ? tri(mat, a, b, c) : tri(mat, a, c, b)
  }
}
/** A box from 8 corners: bottom 4 then top 4, counter-clockwise seen from above. */
function box(mat, q) {
  const f = [[0, 1, 2, 3], [7, 6, 5, 4], [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]]
  for (const [a, b, c, d] of f) { tri(mat, q[a], q[c], q[b]); tri(mat, q[a], q[d], q[c]) }
}
/** A square beam between two points (local metres), w wide. */
function beam(mat, p, q, w) {
  const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]]
  const L = Math.hypot(...d)
  const t = d.map((x) => x / L)
  const up = Math.abs(t[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1]
  let s = [t[1] * up[2] - t[2] * up[1], t[2] * up[0] - t[0] * up[2], t[0] * up[1] - t[1] * up[0]]
  const sl = Math.hypot(...s); s = s.map((x) => (x / sl) * (w / 2))
  const r = [t[1] * s[2] - t[2] * s[1], t[2] * s[0] - t[0] * s[2], t[0] * s[1] - t[1] * s[0]].map((x) => x / (w / 2) * (w / 2))
  const c = (o, a, b) => [o[0] + a * s[0] + b * r[0], o[1] + a * s[1] + b * r[1], o[2] + a * s[2] + b * r[2]]
  box(mat, [c(p, -1, -1), c(p, 1, -1), c(p, 1, 1), c(p, -1, 1), c(q, -1, -1), c(q, 1, -1), c(q, 1, 1), c(q, -1, 1)])
}

// ── Sorting swissBUILDINGS3D surfaces into materials ─────────────────────────────────────

const inRect = (r, e, n, pad = 1) => {
  const a = rad(90 - r.bearingDeg)
  const dx = e - r.centreLV95[0], dy = n - r.centreLV95[1]
  const u = dx * Math.cos(a) + dy * Math.sin(a), v = -dx * Math.sin(a) + dy * Math.cos(a)
  return Math.abs(u) <= r.length / 2 + pad && Math.abs(v) <= r.width / 2 + pad
}
const halls = [plan.terminal.eigerExpressHall, plan.terminal.maennlichenHall]
const RIVER_FACING = 208 // the river side faces SSW (degrees from north)

/** Cuts a planar ring where f(p) = v: [part with f ≤ v, part with f ≥ v] (Sutherland–Hodgman). */
function splitBy(ring, f, v) {
  const below = [], above = []
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length]
    const fp = f(p), fq = f(q)
    ;(fp <= v ? below : above).push(p)
    if ((fp < v && fq > v) || (fp > v && fq < v)) {
      const t = (v - fp) / (fq - fp)
      const x = [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]), p[2] + t * (q[2] - p[2])]
      below.push(x); above.push(x)
    }
  }
  return [below.length >= 3 ? below : null, above.length >= 3 ? above : null]
}
const splitAt = (ring, z) => splitBy(ring, (p) => p[2], z)
/** Splits a ring at several heights, low to high: one piece per band (null where empty). */
function bands(ring, levels) {
  const out = []
  let rest = ring
  for (const z of levels) {
    if (!rest) { out.push(null); continue }
    const [lo, hi] = splitAt(rest, z)
    out.push(lo); rest = hi
  }
  out.push(rest)
  return out
}

// ── Wall geometry helpers: a vertical wall as (u along the wall, z), offset outwards ─────

/** Horizontal outward normal [ne, nn] of a ring (Newell), or null for non-vertical rings. */
function wallNormal(ring) {
  let nx = 0, ny = 0, nz = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length]
    nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1])
  }
  const h = Math.hypot(nx, ny)
  if (h < 1e-9 || Math.abs(nz) > 0.2 * h) return null
  return [nx / h, ny / h]
}
/** A wall frame: u = position along the wall, off = distance in front of it. */
function wallFrame(ring, n) {
  const d = [-n[1], n[0]]
  const c = ring[0][0] * n[0] + ring[0][1] * n[1]
  const uv = ring.map((p) => [p[0] * d[0] + p[1] * d[1], p[2]])
  const at = (u, off, z) => [d[0] * u + n[0] * (c + off), d[1] * u + n[1] * (c + off), z]
  /** z range of the wall at u (null outside). */
  const zSpan = (u) => {
    const zs = []
    for (let i = 0; i < uv.length; i++) {
      const [u0, z0] = uv[i], [u1, z1] = uv[(i + 1) % uv.length]
      if ((u0 - u) * (u1 - u) < 0 || (u0 === u && u1 !== u)) zs.push(z0 + ((u - u0) / (u1 - u0)) * (z1 - z0))
    }
    return zs.length >= 2 ? [Math.min(...zs), Math.max(...zs)] : null
  }
  /** u range of the wall at height z (null outside). */
  const uSpan = (z) => {
    const us = []
    for (let i = 0; i < uv.length; i++) {
      const [u0, z0] = uv[i], [u1, z1] = uv[(i + 1) % uv.length]
      if ((z0 - z) * (z1 - z) < 0 || (z0 === z && z1 !== z)) us.push(u0 + ((z - z0) / (z1 - z0)) * (u1 - u0))
    }
    return us.length >= 2 ? [Math.min(...us), Math.max(...us)] : null
  }
  const us = uv.map((p) => p[0])
  return { d, n, at, zSpan, uSpan, u0: Math.min(...us), u1: Math.max(...us), u: (p) => p[0] * d[0] + p[1] * d[1] }
}
/** A box in front of the wall: u0..u1 along it, o0..o1 out from it, z0..z1 high. */
function wallBox(mat, W, u0, u1, o0, o1, z0, z1) {
  let q = [[u0, o0], [u1, o0], [u1, o1], [u0, o1]]
  const pts = (z) => q.map(([u, o]) => local(W.at(u, o, z)))
  let lo = pts(z0)
  const area = lo.reduce((s, p, i) => { const r = lo[(i + 1) % 4]; return s + p[0] * r[1] - r[0] * p[1] }, 0)
  if (area < 0) { q = q.reverse(); lo = pts(z0) }
  box(mat, [...lo, ...pts(z1)])
}
/** Grid positions k·step inside [a, b] (global grid, so pieces of one wall line up). */
const grid = (a, b, step, phase = 0) => {
  const out = []
  for (let k = Math.ceil((a - phase) / step); phase + k * step <= b; k++) out.push(phase + k * step)
  return out
}

/** Vertical fins (or slats) in front of a wall, full height of the wall at each fin. */
function fins(ring, W, { mat, step, width, o0, o1, skip = () => false }) {
  for (const u of grid(W.u0 + width, W.u1 - width, step)) {
    if (skip(u)) continue
    const zs = W.zSpan(u)
    if (zs && zs[1] - zs[0] > 0.3) wallBox(mat, W, u - width / 2, u + width / 2, o0, o1, zs[0], zs[1])
  }
}
/** Window frames on a glass wall: mullions every `step`, transoms every `rows` m and at the edges. */
function frames(ring, W, { step = 1.5, rows = 3.2, mat = M.frame, width = 0.08, depth = 0.12 } = {}) {
  fins(ring, W, { mat, step, width, o0: 0, o1: depth })
  const zs = ring.map((p) => p[2])
  const zMin = Math.min(...zs), zMax = Math.max(...zs)
  for (const z of [zMin + 0.06, ...grid(zMin + 0.5, zMax - 0.5, rows, zMin), zMax - 0.06]) {
    const us = W.uSpan(z)
    if (us && us[1] - us[0] > 0.3) wallBox(mat, W, us[0], us[1], 0, depth, z - 0.06, z + 0.06)
  }
}
/** V-shaped concrete columns in front of a wall, from the ground to height `top`. */
function vColumns(ring, W, { step, top, skip = () => false }) {
  for (const u of grid(W.u0 + 2, W.u1 - 2, step, step / 2)) {
    if (skip(u)) continue
    const zs = W.zSpan(u)
    if (!zs) continue
    // The wall data runs below ground here: the columns stand on the forecourt, which the map's
    // terrain puts at about 938.5 m in front of the Eiger hall (measured in the map).
    const z0 = Math.max(zs[0], 938.4)
    if (top - z0 < 2) continue
    const foot = local(W.at(u, 0.6, z0))
    for (const s of [-1, 1]) beam(M.concrete, foot, local(W.at(u + s * 1.4, 0.6, top)), 0.5)
  }
}

// ── Sorting swissBUILDINGS3D surfaces into materials and detail ──────────────────────────

/*
 * Levels and patterns are read from the drone photo (refs/08) and the architect's drawings
 * (estimates to within a metre or so):
 *  - halls: timber fins in front of a dark wall above 942.5 m; below, glass behind V-shaped
 *    concrete columns (Eiger hall, river side) or plain concrete (elsewhere);
 *  - Eiger hall, river side: an open bay, full height, where the cables come in;
 *  - concourse, river side: concrete plinth with small windows to 939 m, framed glass to 946 m,
 *    concrete fascia above;
 *  - walkway to the garage: glass between concrete piers;
 *  - garage: slatted timber screen with deck slab edges, concrete where it is buried.
 */
const BAY_HALF = 9.5 // estimate: half width of the Eiger hall's open cable bay (m)
const lifts = JSON.parse(fs.readFileSync('public/data/lifts.json')).lifts
const toLv = ([lon, lat]) => { // inverse of toWGS84 by Newton steps from the frame origin
  let e = E0, n = N0
  for (let k = 0; k < 4; k++) { const g = toWGS84(e, n); e += (lon - g.lon) * kx; n += (lat - g.lat) * ky }
  return [e, n]
}
const eigerLine = lifts.find((l) => /Eiger Express/.test(l.name))
const gantryLv = toLv(eigerLine.coords[1])
const [eiger, maennlichen] = halls
const lowRoof = plan.terminal.lowRoof
const mLine = lifts.find((l) => /Grindelwald-Männlichen/.test(l.name))

/**
 * Where each cableway enters its hall: the hall wall facing along the line gets an opening.
 * Eiger Express: the full-height bay behind the gantry (photos). Männlichen gondola: an opening
 * for the cabins (estimate: 8 m wide, 941–953 m).
 */
const BAYS = [
  { hall: eiger, line: eigerLine, half: BAY_HALF, z0: -Infinity, z1: Infinity, rails: 4.2, cable: 947, depth: 32 },
  { hall: maennlichen, line: mLine, half: 4, z0: 941, z1: 953, rails: 3.1, cable: 948, depth: 24 },
].map((b) => {
  const c0 = toLv(b.line.coords[0]), c1 = toLv(b.line.coords[1])
  const len = Math.hypot(c1[0] - c0[0], c1[1] - c0[1])
  return { ...b, c0, dir: [(c1[0] - c0[0]) / len, (c1[1] - c0[1]) / len], at: b.line === eigerLine ? gantryLv : c1 }
})

function wallPieces(building, ring) {
  const n = wallNormal(ring)
  const facing = n ? ((Math.atan2(n[0], n[1]) * 180) / Math.PI + 360) % 360 : 0
  const towardRiver = n && Math.abs(((facing - RIVER_FACING + 540) % 360) - 180) < 70
  const e = ring.reduce((s, p) => s + p[0], 0) / ring.length, nn = ring.reduce((s, p) => s + p[1], 0) / ring.length
  const W = n && wallFrame(ring, n)
  if (building === GARAGE) {
    const [lo, hi] = bands(ring, [940])
    return [[lo, towardRiver ? M.shadow : M.concrete, towardRiver && 'screen'], [hi, M.shadow, 'screen']]
  }
  if (inRect(eiger, e, nn, 1.5) || inRect(maennlichen, e, nn, 1.5)) {
    const isEiger = inRect(eiger, e, nn, 1.5)
    const out = []
    let pieces = [[ring, false]]
    const bay = W && BAYS.find((b) => b.hall === (isEiger ? eiger : maennlichen) && n[0] * b.dir[0] + n[1] * b.dir[1] > 0.7)
    if (bay) {
      // Cut out the opening where the cables come in.
      const uc = W.u(bay.at)
      const [left, rest] = splitBy(ring, W.u, uc - bay.half)
      const [mid, right] = rest ? splitBy(rest, W.u, uc + bay.half) : [null, null]
      if (mid) {
        const [below, opening, above] = bands(mid, [bay.z0, bay.z1])
        // The opening itself stays open: the station machinery shows inside.
        pieces = [[left], [right], [below], [above]]
      }
    }
    for (const [p] of pieces) {
      if (!p) continue
      const [lo, hi] = bands(p, [942.5])
      out.push([lo, isEiger && towardRiver ? M.glass : M.concrete, isEiger && towardRiver ? 'colonnade' : null])
      out.push([hi, M.shadow, 'fins'])
    }
    return out
  }
  if (inRect(lowRoof, e, nn, 1)) return [[ring, M.glass, 'walkway']]
  if (towardRiver) {
    const [plinth, glass, fascia] = bands(ring, [939, 946])
    return [[plinth, M.concrete, 'plinthWindows'], [glass, M.glass, 'frames'], [fascia, M.concrete, null]]
  }
  return [[ring, M.concrete, null]]
}

/** Detail geometry for one wall piece. */
function wallDetail(kind, ring) {
  const n = wallNormal(ring)
  if (!kind || !n) return
  const W = wallFrame(ring, n)
  const uc = W.u(gantryLv)
  const inBay = (u) => Math.abs(u - uc) < BAY_HALF + 0.3
  if (kind === 'fins') fins(ring, W, { mat: M.timber, step: 0.55, width: 0.12, o0: 0.15, o1: 0.6 })
  else if (kind === 'frames') frames(ring, W)
  else if (kind === 'walkway') frames(ring, W, { step: 4.2, rows: 99, mat: M.concrete, width: 0.5, depth: 0.35 })
  else if (kind === 'colonnade') { frames(ring, W, { step: 2 }); vColumns(ring, W, { step: 7.5, top: 942.5, skip: inBay }) }
  else if (kind === 'screen') {
    fins(ring, W, { mat: M.weatheredTimber, step: 0.4, width: 0.07, o0: 0.4, o1: 0.55 })
    for (const z of [940.9, 943.8, 946.7]) { // deck slab edges (estimate: 2.9 m storeys)
      const us = W.uSpan(z)
      if (us && us[1] - us[0] > 1) wallBox(M.concrete, W, us[0], us[1], 0, 0.35, z - 0.18, z + 0.18)
    }
  } else if (kind === 'plinthWindows') {
    for (const u of grid(W.u0 + 1, W.u1 - 1, 2.8)) {
      const a = W.zSpan(u - 0.6), b = W.zSpan(u + 0.6)
      if (!a || !b) continue
      const z0 = Math.max(a[0], b[0]) + 0.9
      if (z0 + 1.1 < Math.min(a[1], b[1]) - 0.2) wallBox(M.glass, W, u - 0.55, u + 0.55, 0.01, 0.03, z0, z0 + 1.1)
    }
  }
}

function roofMaterial(building, ring) {
  const z = ring.reduce((s, p) => s + p[2], 0) / ring.length
  if (building === TERMINAL && z >= 951) return M.hallRoof
  if (z >= 948) return M.greenRoof
  return M.concrete
}
/**
 * Texture coordinates for a hall roof plane: u across the fall line, one standing seam per
 * 0.9 m (estimate from photos), drawn by the roof texture (mipmapped, so no shimmer far away).
 */
function seamUv(ring) {
  let nx = 0, ny = 0, nz = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length]
    nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1])
  }
  const h = Math.hypot(nx, ny)
  const f = h > 1e-6 * Math.abs(nz) ? [-nx / h, -ny / h] : [Math.sin(rad(eiger.bearingDeg)), Math.cos(rad(eiger.bearingDeg))]
  const g = [-f[1], f[0]]
  return (q) => [(q[0] * g[0] + q[1] * g[1]) / 0.9, (q[0] * f[0] + q[1] * f[1]) / 0.9]
}

for (const id of [TERMINAL, GARAGE]) {
  const b = byId(id)
  for (const s of b.surfaces) {
    if (s.type === 'ground') continue
    let ring = s.ring
    if (ring.length > 3 && ring[0].every((v, i) => Math.abs(v - ring.at(-1)[i]) < 1e-6)) ring = ring.slice(0, -1)
    if (s.type === 'roof') {
      const mat = roofMaterial(id, ring)
      if (mat === M.hallRoof) uvOf = seamUv(ring)
      polygon(mat, ring.map(local))
      uvOf = null
      // Ceiling: the roof's underside, 0.3 m lower, in shade.
      if (id === TERMINAL) polygon(M.interior, ring.map(([e, n, z]) => local([e, n, z - 0.3])))
    } else {
      for (const [piece, mat, kind] of wallPieces(id, ring)) {
        if (!piece) continue
        polygon(mat, piece.map(local))
        wallDetail(kind, piece)
        // Inner face of solid walls, 0.25 m in, in shade (glass stays see-through).
        const wn = wallNormal(piece)
        if (id === TERMINAL && wn && mat !== M.glass) polygon(M.interior, piece.map(([e, n, z]) => local([e - wn[0] * 0.25, n - wn[1] * 0.25, z])))
      }
    }
  }
}

far = false
// ── Interior (simple: what shows through the glass and the cable openings) ───────────────

/*
 * Levels are estimates from the architect's section and the photos:
 *  - ground floor (concourse, ticket hall, shops) at the forecourt: 938.6 m in the map's terrain;
 *  - hall boarding platforms at 942.5 m (where the timber fins start);
 *  - walkway to the garage at 944.5 m, under its roof at 947.7 m.
 * The building's own ground surfaces lie at 933–935 m (below the forecourt), so they are used
 * for the outline only: as floors at FLOOR and as the hole cut in the map's terrain.
 */
const FLOOR = 938.6
const PLATFORM = 942.5
const WALKWAY_FLOOR = 944.5
const terminalGround = byId(TERMINAL).surfaces
  .filter((s) => s.type === 'ground')
  .map((s) => (s.ring.length > 3 && s.ring[0].every((v, i) => Math.abs(v - s.ring.at(-1)[i]) < 1e-6) ? s.ring.slice(0, -1) : s.ring))
  .filter((r) => Math.abs(r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]; return a + p[0] * q[1] - q[0] * p[1] }, 0)) / 2 > 1)
const centre = (r) => [r.reduce((a, p) => a + p[0], 0) / r.length, r.reduce((a, p) => a + p[1], 0) / r.length]
const floorRings = terminalGround.filter((r) => !inRect(lowRoof, ...centre(r), 0))
const inside = (e, n) => floorRings.some((r) => {
  let c = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    if ((r[i][1] > n) !== (r[j][1] > n) && e < ((r[j][0] - r[i][0]) * (n - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c
  return c
})
/** A rectangle's points in LV95: u along its bearing, v across, from its centre. */
const rectPt = (r, u, v) => {
  const a = rad(90 - r.bearingDeg)
  return [r.centreLV95[0] + u * Math.cos(a) - v * Math.sin(a), r.centreLV95[1] + u * Math.sin(a) + v * Math.cos(a)]
}
const rectRing = (r, pad, z) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [...rectPt(r, a * (r.length / 2 - pad), b * (r.width / 2 - pad)), z])
/** A flat square (light panel) centred at an LV95 point, facing down. */
const panel = (mat, e, n, z, size) => polygon(mat, [[e - size, n - size, z], [e - size, n + size, z], [e + size, n + size, z], [e + size, n - size, z]].map(local))

// Floors.
for (const r of floorRings) polygon(M.floor, r.map(([e, n]) => local([e, n, FLOOR])))
for (const h of halls) polygon(M.floor, rectRing(h, 0.6, PLATFORM).map(local))
polygon(M.floor, rectRing(lowRoof, 0.3, WALKWAY_FLOOR).map(local))

// Ceiling lights: concourse (under the green roof), hall lower floors, hall roofs, walkway.
{
  const es = floorRings.flat().map((p) => p[0]), ns = floorRings.flat().map((p) => p[1])
  for (let e = Math.min(...es); e < Math.max(...es); e += 3.6)
    for (let n = Math.min(...ns); n < Math.max(...ns); n += 3.6) {
      if (!inside(e, n)) continue
      const hall = halls.find((h) => inRect(h, e, n, -0.8))
      if (hall) {
        panel(M.light, e, n, PLATFORM - 0.15, 0.35)
        panel(M.light, e, n, hall.roofZ[0] - 1, 0.35)
      } else if (!halls.some((h) => inRect(h, e, n, 0.5))) panel(M.light, e, n, 948.95, 0.4)
    }
  for (let u = -lowRoof.length / 2 + 2; u < lowRoof.length / 2; u += 3) panel(M.light, ...rectPt(lowRoof, u, 0), 947.5, 0.3)
}

// The "glacier crevice": a zig-zag glazed strip through the concourse roof, lit from inside.
{
  const R = plan.terminal.concourseGreenRoof
  const pts = []
  for (let u = -R.length / 2; u <= R.length / 2; u += 7) pts.push([u, (Math.round(u / 7) % 2 ? 2.8 : -2.8)])
  for (let k = 0; k + 1 < pts.length; k++) {
    const [u0, v0] = pts[k], [u1, v1] = pts[k + 1]
    const a = rectPt(R, u0, v0), b = rectPt(R, u1, v1)
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    if (!inside(...mid) || !inside(...a) || !inside(...b) || halls.some((h) => inRect(h, ...mid, 2))) continue
    const d = [b[0] - a[0], b[1] - a[1]], L = Math.hypot(...d), w = [(-d[1] / L) * 1.3, (d[0] / L) * 1.3]
    for (const z of [949.45, 949.0]) polygon(M.crevice, [[a[0] - w[0], a[1] - w[1], z], [b[0] - w[0], b[1] - w[1], z], [b[0] + w[0], b[1] + w[1], z], [a[0] + w[0], a[1] + w[1], z]].map(local))
  }
}

// Station machinery inside each opening: two rail beams on posts and the bullwheel at the end.
for (const b of BAYS) {
  const W = { at: (u, o, z) => [b.at[0] - b.dir[0] * u - b.dir[1] * o, b.at[1] - b.dir[1] * u + b.dir[0] * o, z] }
  for (const side of [-1, 1]) {
    const o = (side * b.rails) / 2
    beam(M.machine, local(W.at(2, o, b.cable)), local(W.at(b.depth, o, b.cable)), 0.6)
    for (let u = 4; u < b.depth; u += 6) beam(M.machine, local(W.at(u, o, PLATFORM)), local(W.at(u, o, b.cable)), 0.35)
  }
  // Bullwheel: a flat 20-sided disc, as wide as the rails apart.
  const c = W.at(b.depth, 0, b.cable + 0.6)
  const ring = (z) => Array.from({ length: 20 }, (_, i) => {
    const t = (i / 20) * 2 * Math.PI
    return [c[0] + Math.cos(t) * (b.rails / 2 + 0.4), c[1] + Math.sin(t) * (b.rails / 2 + 0.4), z]
  })
  polygon(M.machine, ring(c[2] + 0.5).map(local))
  polygon(M.machine, ring(c[2]).map(local))
  beam(M.machine, local([c[0], c[1], PLATFORM]), local([c[0], c[1], c[2]]), 0.8)
}

far = true
// ── Eiger Express gantry (estimate: photos show a steel lattice portal on the riverbank) ──

{
  const lifts = JSON.parse(fs.readFileSync('public/data/lifts.json')).lifts
  const eiger = lifts.find((l) => /Eiger Express/.test(l.name))
  // The line's second point is the gantry; its direction is along the line.
  const toLv = ([lon, lat]) => { // inverse of toWGS84 by two Newton steps from the frame origin
    let e = E0, n = N0
    for (let k = 0; k < 3; k++) { const g = toWGS84(e, n); e += (lon - g.lon) * kx; n += (lat - g.lat) * ky }
    return [e, n]
  }
  const [ge, gn] = toLv(eiger.coords[1])
  const [he, hn] = toLv(eiger.coords[0])
  const g = local([ge, gn, plan.groundPoints['Eiger cable gantry'].z])
  const dir = [ge - he, gn - hn]; const dl = Math.hypot(...dir); const t = [dir[0] / dl, dir[1] / dl]
  const s = [-t[1], t[0]]
  const H = 17 // estimate: top of the portal above the bank (m)
  const halfW = 7, halfD = 4, topHalfW = 5.5, topHalfD = 2
  const P = (a, b, w, d, z) => [g[0] + a * w * s[0] + b * d * t[0], g[1] + a * w * s[1] + b * d * t[1], g[2] + z]
  const legs = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
  for (const [a, b] of legs) beam(M.steel, P(a, b, halfW, halfD, 0), P(a, b, topHalfW, topHalfD, H), 0.7)
  // Lattice bracing on each face and a box frame on top carrying the cable sheaves.
  for (let i = 0; i < 4; i++) {
    const [a1, b1] = legs[i], [a2, b2] = legs[(i + 1) % 4]
    for (let k = 0; k < 3; k++) {
      const z0 = (k * H) / 3, z1 = ((k + 1) * H) / 3
      const w0 = halfW + ((topHalfW - halfW) * z0) / H, w1 = halfW + ((topHalfW - halfW) * z1) / H
      const d0 = halfD + ((topHalfD - halfD) * z0) / H, d1 = halfD + ((topHalfD - halfD) * z1) / H
      beam(M.steel, P(a1, b1, w0, d0, z0), P(a2, b2, w1, d1, z1), 0.25)
      beam(M.steel, P(a2, b2, w0, d0, z0), P(a1, b1, w1, d1, z1), 0.25)
    }
  }
  for (let i = 0; i < 4; i++) {
    const [a1, b1] = legs[i], [a2, b2] = legs[(i + 1) % 4]
    beam(M.steel, P(a1, b1, topHalfW, topHalfD, H), P(a2, b2, topHalfW, topHalfD, H), 0.8)
  }
  // Cantilevered sheave beams reaching out along the line on both sides.
  for (const a of [-1, 1]) beam(M.steel, P(a * 0.75, -2.2, topHalfW, topHalfD, H + 0.6), P(a * 0.75, 2.2, topHalfW, topHalfD, H + 0.6), 0.9)
  console.log('gantry at', ge.toFixed(1), gn.toFixed(1), 'top', (plan.groundPoints['Eiger cable gantry'].z + H).toFixed(1))
}

// ── Wooden footbridge over the Schwarze Lütschine (swissTLM3D path line) ─────────────────

{
  const roads = JSON.parse(fs.readFileSync('data/terminal/tlm-ch.swisstopo.swisstlm3d-strassen.json')).results
  const r = roads.find((x) => {
    const c = x.geometry.type === 'LineString' ? x.geometry.coordinates : x.geometry.coordinates[0]
    return Math.abs(c[0][0] - 2644515.3) < 1 && Math.abs(c.at(-1)[0] - 2644487.4) < 1
  })
  const c = r.geometry.type === 'LineString' ? r.geometry.coordinates : r.geometry.coordinates[0]
  // Path points 2-3 span the river bank to bank (aerial photo); point 1 is the hall corner and
  // point 4 the path on in the meadow.
  const a = c[1], b = c[2]
  const DECK = 938.6 // estimate: deck level, from the bank heights
  const p0 = local([a[0], a[1], DECK]), p1 = local([b[0], b[1], DECK])
  const d = [p1[0] - p0[0], p1[1] - p0[1]]; const L = Math.hypot(...d); const t = [d[0] / L, d[1] / L], s = [-t[1], t[0]]
  const W = 1.8 // half width (m)
  const q = (u, v, z) => [p0[0] + u * t[0] + v * s[0], p0[1] + u * t[1] + v * s[1], p0[2] + z]
  box(M.darkTimber, [q(0, -W, -0.6), q(L, -W, -0.6), q(L, W, -0.6), q(0, W, -0.6), q(0, -W, 0), q(L, -W, 0), q(L, W, 0), q(0, W, 0)])
  // Closed timber parapets (photos: tall slatted sides, about 1.5 m).
  for (const v of [-W, W - 0.15]) box(M.darkTimber, [q(0, v, 0), q(L, v, 0), q(L, v + 0.15, 0), q(0, v + 0.15, 0), q(0, v, 1.5), q(L, v, 1.5), q(L, v + 0.15, 1.5), q(0, v + 0.15, 1.5)])
  // Steel girders below.
  for (const v of [-W + 0.4, W - 0.4]) beam(M.steel, q(0, v, -0.9), q(L, v, -0.9), 0.5)
  console.log('footbridge', L.toFixed(1), 'm')
}

const sur = buildSurroundings({ tri, box, beam, local, M, setFar })
far = true
console.log('surroundings:', sur.lamps, 'lamps')

// ── Write the GLB ────────────────────────────────────────────────────────────────────────

// Standing-seam roof texture: one 0.9 m bay of light membrane, a raised seam and its shadow.
const T = 64
const px = Buffer.alloc(T * T * 3)
for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
  const v = x < 3 ? 236 : x < 5 ? 196 : 222 // sRGB: seam top, seam shadow, membrane
  px.fill(v, (y * T + x) * 3, (y * T + x) * 3 + 3)
}
const png = await sharp(px, { raw: { width: T, height: T, channels: 3 } }).png().toBuffer()

/** Buffers, accessors and primitives for one set of parts. */
function assemble(src) {
const chunks = [], views = [], accessors = [], prims = []
let offset = 0
function add(typed, type, count, extra = {}) {
  const buf = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength)
  const pad = (4 - (buf.length % 4)) % 4
  views.push({ buffer: 0, byteOffset: offset, byteLength: buf.length, target: 34962 })
  chunks.push(buf, Buffer.alloc(pad)); offset += buf.length + pad
  accessors.push({ bufferView: views.length - 1, componentType: 5126, count, type, ...extra })
  return accessors.length - 1
}
let nTri = 0
src.forEach((p, i) => {
  if (!p.pos.length) return
  const P = new Float32Array(p.pos), n = P.length / 3
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (let k = 0; k < P.length; k++) { min[k % 3] = Math.min(min[k % 3], P[k]); max[k % 3] = Math.max(max[k % 3], P[k]) }
  const attributes = { POSITION: add(P, 'VEC3', n, { min, max }), NORMAL: add(new Float32Array(p.nrm), 'VEC3', n) }
  if (p.uv.length) attributes.TEXCOORD_0 = add(new Float32Array(p.uv), 'VEC2', n)
  prims.push({ attributes, material: i })
  nTri += n / 3
})
const pngView = views.length
views.push({ buffer: 0, byteOffset: offset, byteLength: png.length })
chunks.push(png, Buffer.alloc((4 - (png.length % 4)) % 4)); offset += png.length + ((4 - (png.length % 4)) % 4)
return { chunks, views, accessors, prims, offset, nTri, pngView }
}

/** Writes one GLB; `winter` puts snow on the roofs (the map swaps models with the season). */
function writeGlb(file, winter, { chunks, views, accessors, prims, offset, pngView }) {
  const SNOW = [0.9, 0.92, 0.95]
  const snowy = new Set([M.hallRoof, M.greenRoof])
  const gltf = {
    asset: { version: '2.0', generator: 'firn terminal (stage 3 facade detail)' },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'Grindelwald Terminal' }],
    meshes: [{ primitives: prims.filter((p) => winter || !MATERIALS[p.material].winterOnly) }],
    materials: MATERIALS.map((m, i) => ({
      name: m.name, doubleSided: true,
      ...(m.alpha ? { alphaMode: 'BLEND' } : {}),
      ...(m.emissive ? { emissiveFactor: m.emissive } : {}),
      pbrMetallicRoughness: winter && m.winterColor
        ? { baseColorFactor: [...m.winterColor, 1], metallicFactor: m.metal, roughnessFactor: m.rough }
        : winter && snowy.has(i)
        ? { baseColorFactor: [...SNOW, 1], metallicFactor: 0, roughnessFactor: 0.9 }
        : i === M.hallRoof
          ? { baseColorTexture: { index: 0 }, metallicFactor: m.metal, roughnessFactor: m.rough }
          : { baseColorFactor: [...m.color, m.alpha ?? 1], metallicFactor: m.metal, roughnessFactor: m.rough },
    })),
    images: [{ bufferView: pngView, mimeType: 'image/png' }],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
    textures: [{ sampler: 0, source: 0 }],
    accessors, bufferViews: views, buffers: [{ byteLength: offset }],
  }
  let json = Buffer.from(JSON.stringify(gltf))
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)])
  const bin = Buffer.concat(chunks)
  const chunk = (buf, type) => { const h = Buffer.alloc(8); h.writeUInt32LE(buf.length, 0); h.writeUInt32LE(type, 4); return Buffer.concat([h, buf]) }
  const header = Buffer.alloc(12)
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8)
  fs.writeFileSync(`${OUT}/${file}`, Buffer.concat([header, chunk(json, 0x4e4f534a), chunk(bin, 0x004e4942)]))
}
fs.mkdirSync(OUT, { recursive: true })
const near = assemble(parts), farAsm = assemble(farParts)
writeGlb('terminal.glb', false, near)
writeGlb('terminal-winter.glb', true, near)
writeGlb('terminal-far.glb', false, farAsm)
writeGlb('terminal-far-winter.glb', true, farAsm)
// Smaller files: drop unused data (the summer files' snow banks), merge shared vertices, quantise
// and meshopt-compress (EXT_meshopt_compression and KHR_mesh_quantization, which Cesium reads).
{
  const { NodeIO } = await import('@gltf-transform/core')
  const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions')
  const { prune, weld, meshopt } = await import('@gltf-transform/functions')
  const { MeshoptEncoder } = await import('meshoptimizer')
  await MeshoptEncoder.ready
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder })
  for (const name of ['terminal.glb', 'terminal-winter.glb', 'terminal-far.glb', 'terminal-far-winter.glb']) {
    const doc = await io.read(`${OUT}/${name}`)
    await doc.transform(prune(), weld(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }))
    await io.write(`${OUT}/${name}`, doc)
    console.log(name, (fs.statSync(`${OUT}/${name}`).size / 1024).toFixed(0), 'KB')
  }
}
// The map cuts its terrain out under the Terminal (not the walkway, which crosses a road), so it
// cannot show through the floors.
const clip = floorRings.map((r) => r.map(([e, n]) => { const g = toWGS84(e, n); return [+g.lon.toFixed(8), +g.lat.toFixed(8)] }))
// Where the live terrain shader cuts the ground away: the two halls and the walkway, just inside
// their walls, as corner lists (lon, lat). Rectangles, not a texture: the globe has no spare
// texture unit for one more image.
const holeRects = [...halls, lowRoof].map((r) => rectRing(r, 0.3, 0).map(([e, n]) => { const g = toWGS84(e, n); return [+g.lon.toFixed(8), +g.lat.toFixed(8)] }))
fs.writeFileSync(`${OUT}/terminal.json`, JSON.stringify({ lon: C.lon, lat: C.lat, height: H0, buildings: [TERMINAL, GARAGE], clip, holeRects }))
console.log('triangles: near', near.nTri, 'far', farAsm.nTri)
