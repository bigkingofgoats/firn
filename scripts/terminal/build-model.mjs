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
import { buildSurroundings, ground } from './surroundings.mjs'
import { groundTextures } from './ground-textures.mjs'
import { jungfrauSign, entranceBand } from '../lib/signs.mjs'

const groundTex = await groundTextures()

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
  { name: 'glass', color: [0.15, 0.21, 0.26], rough: 0.04, metal: 0.45, alpha: 0.6 }, // see-through, tinted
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
  { name: 'water', color: [1, 1, 1], rough: 0.137, metal: 0 }, // river texture (ground-textures.mjs); the app animates it (roughness 0.137 marks it)
  { name: 'snowBank', color: [0.9, 0.92, 0.95], rough: 0.9, metal: 0, winterOnly: true },
  // Ground pass (aerial photo traces: data/terminal/ground-features.json, river.json)
  { name: 'signJungfrau', color: [1, 1, 1], rough: 0.5, metal: 0 }, // "JUNGFRAU / TOP OF EUROPE" panels
  { name: 'entranceBand', color: [1, 1, 1], rough: 0.6, metal: 0 }, // red-and-white band over the garage entrance
  { name: 'yellowMarking', color: [0.9, 0.72, 0.12], rough: 0.7, metal: 0 },
  { name: 'riprap', color: [1, 1, 1], rough: 0.95, metal: 0, summerOnly: true, normalTex: 11 }, // rock-armoured banks (textured, stone relief)
  { name: 'riprapSnow', color: [1, 1, 1], rough: 0.9, metal: 0, winterOnly: true, normalTex: 11 }, // the same banks under snow
  { name: 'boulder', color: [1.15, 1.15, 1.12], rough: 0.8, metal: 0 }, // granite texture
  { name: 'boulderSnow', color: [0.92, 0.94, 0.97], rough: 0.9, metal: 0, winterOnly: true }, // snow caps on the boulders
  { name: 'groundSnow', color: [1, 1, 1], rough: 0.85, metal: 0, alpha: 1, winterOnly: true }, // textured snow, fades out by vertex alpha
  { name: 'barrierRed', color: [0.78, 0.1, 0.1], rough: 0.5, metal: 0 },
  // High-detail pass (measured sheet, data/terminal/measure)
  { name: 'paleTimber', color: [0.86, 0.84, 0.79], rough: 0.85, metal: 0 }, // battens painted pale above the lobby
  { name: 'fascia', color: [0.68, 0.69, 0.7], rough: 0.45, metal: 0.4 }, // roof edge
  { name: 'lettering', color: [0.05, 0.05, 0.06], rough: 0.6, metal: 0.2 },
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

const parts = MATERIALS.map(() => ({ pos: [], nrm: [], uv: [], col: [] }))
/** The light far-away model gets every triangle drawn while `far` is on (no interior or small detail). */
let far = true
const farParts = MATERIALS.map(() => ({ pos: [], nrm: [], uv: [], col: [] }))
const setFar = (v) => { far = v }
/** Texture coordinates for a material's triangles, when set (a function of local position). */
let uvOf = null
/**
 * Stage 6: materials with a texture get box-mapped UVs from their position (metres / scale):
 * U across a face, V up it, so wood grain runs up the battens. Index = texture in the GLB.
 */
const TEXTURED = { hallRoof: 0, timber: 1, paleTimber: 1, darkTimber: 1, weatheredTimber: 2, concrete: 3, boulder: 4, water: 5, riprap: 6, riprapSnow: 7, groundSnow: 8, signJungfrau: 9, entranceBand: 10 }
const TEX_SCALE = { 1: [0.6, 3.0], 2: [0.6, 3.0], 3: [2.4, 1.2], 4: [1.5, 1.5] } // 5–8 get explicit UVs (triUv)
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
      else if (TEXTURED[MATERIALS[mat].name] > 0) {
        const [su, sv] = TEX_SCALE[TEXTURED[MATERIALS[mat].name]]
        const ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2])
        p.uv.push(...(az >= ax && az >= ay ? [q[0] / su, q[1] / su] : ax >= ay ? [q[1] / su, q[2] / sv] : [q[0] / su, q[2] / sv]))
      }
    }
  }
}
/** A triangle with explicit vertex normals (smooth shading) and texture coordinates. */
function triN(mat, a, b, c, na, nb, nc, ua, ub, uc, ca, cb, cc) {
  for (const p of far ? [parts[mat], farParts[mat]] : [parts[mat]]) {
    for (const [q, n, t, k] of [[a, na, ua, ca], [b, nb, ub, cb], [c, nc, uc, cc]]) {
      p.pos.push(q[0], q[2], -q[1]); p.nrm.push(n[0], n[2], -n[1]); p.uv.push(t[0], t[1])
      if (k) p.col.push(...k)
    }
  }
}
/** A triangle with explicit texture coordinates (and, optionally, RGBA vertex colours). */
function triUv(mat, a, b, c, ua, ub, uc, ca, cb, cc, up = false) {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
  let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
  const l = Math.hypot(...n)
  if (l < 1e-9) return
  n = up ? [0, 0, 1] : n.map((x) => x / l) // `up`: shade as level (water)
  for (const p of far ? [parts[mat], farParts[mat]] : [parts[mat]]) {
    for (const [q, t, k] of [[a, ua, ca], [b, ub, cb], [c, uc, cc]]) {
      p.pos.push(q[0], q[2], -q[1]); p.nrm.push(n[0], n[2], -n[1]); p.uv.push(t[0], t[1])
      if (k) p.col.push(...k)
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
const RECESS = 2.5 // estimate: how far the lobby glass sits behind the columns (m)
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
 * for the cabins (estimate: 10 m wide, 941–953 m), with rails as far apart as the lift's ropes (6.2 m)
 * at 947.1 m, the height the map's lift layer uses there (src/map/Lift3DLayer.ts, MODELLED_STATIONS).
 */
const BAYS = [
  { hall: eiger, line: eigerLine, half: BAY_HALF, z0: -Infinity, z1: Infinity, rails: 4.2, cable: 947, depth: 32 },
  { hall: maennlichen, line: mLine, half: 5, z0: 941, z1: 953, rails: 6.2, cable: 947.1, depth: 24 },
].map((b) => {
  const c0 = toLv(b.line.coords[0]), c1 = toLv(b.line.coords[1])
  const len = Math.hypot(c1[0] - c0[0], c1[1] - c0[1])
  return { ...b, c0, dir: [(c1[0] - c0[0]) / len, (c1[1] - c0[1]) / len], at: b.line === eigerLine ? gantryLv : c1 }
})

// Garage frame (plan.parkingGarage.roof): u along it to the east, the entrance at its east end.
const GARAGE_R = plan.parkingGarage.roof
const GARAGE_U = [Math.sin(rad(GARAGE_R.bearingDeg)), Math.cos(rad(GARAGE_R.bearingDeg))]
const garageU = (p) => (p[0] - GARAGE_R.centreLV95[0]) * GARAGE_U[0] + (p[1] - GARAGE_R.centreLV95[1]) * GARAGE_U[1]
const ENTRY_U0 = 41 // the entrance's west end, 24 m from the north-east corner (aerial photo, photo m6)
const GARAGE_BASE_TOP = 943.5 // top of the street-side base wall and of the entrance (photo m6)

function wallPieces(building, ring) {
  const n = wallNormal(ring)
  const facing = n ? ((Math.atan2(n[0], n[1]) * 180) / Math.PI + 360) % 360 : 0
  const towardRiver = n && Math.abs(((facing - RIVER_FACING + 540) % 360) - 180) < 70
  const e = ring.reduce((s, p) => s + p[0], 0) / ring.length, nn = ring.reduce((s, p) => s + p[1], 0) / ring.length
  const W = n && wallFrame(ring, n)
  if (building === GARAGE) {
    // Street side (photo m6): a concrete base wall to the first deck, the screen above, and the
    // entrance (two bays) at the east end, left open.
    if (n && Math.abs(((facing - (RIVER_FACING - 180) + 540) % 360) - 180) < 45) {
      const [base, upper] = splitAt(ring, GARAGE_BASE_TOP)
      const out = [[upper, M.shadow, 'screen']]
      if (base) {
        const [west, east] = splitBy(base, garageU, ENTRY_U0)
        out.push([west, M.concrete, null])
        if (east) out.push([splitAt(east, 939.6)[0], M.concrete, null])
      }
      return out
    }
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
      // Measured: open lobby to 942.5 m, a 2 m band of pale-painted battens, natural battens above.
      const [lo, band, hi] = bands(p, [942.5, 944.5])
      out.push([lo, isEiger && towardRiver ? M.glass : M.concrete, isEiger && towardRiver ? 'colonnade' : null])
      out.push([band, M.shadow, 'paleFins'])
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
function wallDetail(kind, ring, outer = ring) {
  const n = wallNormal(ring)
  if (!kind || !n) return
  const W = wallFrame(ring, n)
  const uc = W.u(gantryLv)
  const inBay = (u) => Math.abs(u - uc) < BAY_HALF + 0.3
  if (kind === 'paleFins') fins(ring, W, { mat: M.paleTimber, step: 0.55, width: 0.12, o0: 0.15, o1: 0.6 })
  else if (kind === 'fins') {
    fins(ring, W, { mat: M.timber, step: 0.55, width: 0.12, o0: 0.15, o1: 0.6 })
    const zs = ring.map((p) => p[2]), zMin = Math.min(...zs), zMax = Math.max(...zs)
    // Steel cross-bracing in 7.5 m bays and horizontal rails, seen through the gaps (close crop).
    for (const u of grid(W.u0, W.u1 - 7.4, 7.5)) {
      const za = W.zSpan(u + 0.1), zb = W.zSpan(u + 7.4)
      if (!za || !zb) continue
      const z0 = Math.max(za[0], zb[0]), z1 = Math.min(za[1], zb[1]) - 0.8
      if (z1 - z0 < 3) continue
      const zm = (z0 + z1) / 2
      for (const [a, b] of [[z0, zm], [zm, z1]]) {
        beam(M.steel, local(W.at(u + 0.1, 0.08, a)), local(W.at(u + 7.4, 0.08, b)), 0.12)
        beam(M.steel, local(W.at(u + 7.4, 0.08, a)), local(W.at(u + 0.1, 0.08, b)), 0.12)
      }
    }
    for (const z of grid(zMin + 1, zMax - 1, 3.4, zMin)) {
      const us = W.uSpan(z)
      if (us && us[1] - us[0] > 1) wallBox(M.steel, W, us[0], us[1], 0.04, 0.13, z - 0.06, z + 0.06)
    }
  }
  else if (kind === 'frames') frames(ring, W, { step: 1.8, rows: 2.33, width: 0.1, depth: 0.16 })
  else if (kind === 'walkway') frames(ring, W, { step: 4.2, rows: 99, mat: M.concrete, width: 0.5, depth: 0.35 })
  else if (kind === 'colonnade') {
    // Glass set back behind the columns, under a timber soffit (photos 2, 7, 8).
    frames(ring, W, { step: 1.8, rows: 2.3 })
    const Wo = wallFrame(outer, n), uco = Wo.u(gantryLv)
    vColumns(outer, Wo, { step: 7.5, top: 942.5, skip: (u) => Math.abs(u - uco) < BAY_HALF + 0.3 })
    const us = Wo.uSpan(942.3)
    if (us) {
      polygon(M.timber, [Wo.at(us[0], 0, 942.48), Wo.at(us[1], 0, 942.48), Wo.at(us[1], -RECESS, 942.48), Wo.at(us[0], -RECESS, 942.48)].map(local))
      for (let k = us[1] - us[0] > 0 ? 0 : 1; k < 2; k++) { // end walls of the recess
        const u = k ? us[1] : us[0], zz = Wo.zSpan(k ? u - 0.05 : u + 0.05)
        if (zz) polygon(M.concrete, [Wo.at(u, 0, zz[0]), Wo.at(u, -RECESS, zz[0]), Wo.at(u, -RECESS, 942.48), Wo.at(u, 0, 942.48)].map(local))
      }
    }
  }
  else if (kind === 'screen') {
    // Battens in groups with open gaps between (photo 6): 2.4 m openings every 7.2 m.
    fins(ring, W, { mat: M.weatheredTimber, step: 0.4, width: 0.09, o0: 0.4, o1: 0.6, skip: (u) => ((u % 7.2) + 7.2) % 7.2 < 2.4 })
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
    // The low strip along the garage's street side stops where the entrance starts.
    if (id === GARAGE && Math.max(...ring.map((p) => p[2])) < 942.5) {
      ring = splitBy(ring, garageU, ENTRY_U0 - 0.3)[0]
      if (!ring) continue
    }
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
        const wn = wallNormal(piece)
        const drawn = kind === 'colonnade' && wn ? piece.map(([e, n, z]) => [e - wn[0] * RECESS, n - wn[1] * RECESS, z]) : piece
        polygon(mat, drawn.map(local))
        wallDetail(kind, drawn, piece)
        // Inner face of solid walls, 0.25 m in, in shade (glass stays see-through).
        if (id === TERMINAL && wn && mat !== M.glass) polygon(M.interior, piece.map(([e, n, z]) => local([e - wn[0] * 0.25, n - wn[1] * 0.25, z])))
      }
    }
  }
}

// ── Stage 4: green-roof edges and roof vents ──────────────────────────────────────────

{
  // A light metal coping along every outer edge of the green roofs (edges no other green roof
  // shares), 0.35 m high.
  const rings = [], hallRings = []
  for (const id of [TERMINAL, GARAGE]) for (const sfc of byId(id).surfaces) {
    if (sfc.type !== 'roof') continue
    let r = sfc.ring
    if (r.length > 3 && r[0].every((v, i) => Math.abs(v - r.at(-1)[i]) < 1e-6)) r = r.slice(0, -1)
    if (roofMaterial(id, r) === M.greenRoof) rings.push(r)
    if (roofMaterial(id, r) === M.hallRoof) hallRings.push(r)
  }
  // Hall roofs: a deeper light metal edge (0.6 m) along their outer edges, following the folds.
  {
    const key2 = (p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)
    const cnt = new Map()
    for (const r of hallRings) r.forEach((p, i) => { const q = r[(i + 1) % r.length], k = [key2(p), key2(q)].sort().join('|'); cnt.set(k, (cnt.get(k) || 0) + 1) })
    for (const r of hallRings) r.forEach((p, i) => {
      const q = r[(i + 1) % r.length]
      if (cnt.get([key2(p), key2(q)].sort().join('|')) > 1 || Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.3) return
      beam(M.fascia, local([p[0], p[1], p[2] - 0.22]), local([q[0], q[1], q[2] - 0.22]), 0.6)
    })
  }
  const key = (p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)
  const count = new Map()
  for (const r of rings) r.forEach((p, i) => { const q = r[(i + 1) % r.length], k = [key(p), key(q)].sort().join('|'); count.set(k, (count.get(k) || 0) + 1) })
  let edges = 0
  for (const r of rings) r.forEach((p, i) => {
    const q = r[(i + 1) % r.length]
    if (count.get([key(p), key(q)].sort().join('|')) > 1 || Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.3) return
    beam(M.fascia, local([p[0], p[1], p[2] + 0.15]), local([q[0], q[1], q[2] + 0.15]), 0.32)
    edges++
  })
  // Two round vents on the concourse roof by the Eiger hall (aerial photo).
  for (const [e, n] of [[2644474.8, 1163872.2], [2644477.3, 1163873.6]]) {
    const z = 949.45, ring = (zz, r) => Array.from({ length: 10 }, (_, i) => { const a = (i / 10) * 2 * Math.PI; return local([e + Math.cos(a) * r, n + Math.sin(a) * r, zz]) })
    const lo = ring(z, 0.45), hi = ring(z + 0.9, 0.45)
    for (let i = 0; i < 10; i++) { const j = (i + 1) % 10; tri(M.steel, lo[i], lo[j], hi[j]); tri(M.steel, lo[i], hi[j], hi[i]) }
    polygon(M.steel, ring(z + 1.0, 0.55))
  }
  console.log('green roof coping:', edges, 'edges')
}

// ── TERMINAL lettering: plain block letters, no logos (photos 6, 8) ─────────────────────

const LT = 0.2
const Rq = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
const GLYPHS = {
  T: { w: 0.7, p: [Rq(0, 1 - LT, 0.7, 1), Rq(0.35 - LT / 2, 0, 0.35 + LT / 2, 1 - LT)] },
  E: { w: 0.55, p: [Rq(0, 0, LT, 1), Rq(0, 1 - LT, 0.55, 1), Rq(0, 0.5 - LT / 2, 0.5, 0.5 + LT / 2), Rq(0, 0, 0.55, LT)] },
  R: { w: 0.62, p: [Rq(0, 0, LT, 1), Rq(0, 1 - LT, 0.56, 1), Rq(0, 0.45, 0.56, 0.45 + LT), Rq(0.62 - LT, 0.5, 0.62, 0.95), [[0.25, 0.45], [0.25 + LT * 1.2, 0.45], [0.62, 0], [0.62 - LT * 1.2, 0]]] },
  M: { w: 0.82, p: [Rq(0, 0, LT, 1), Rq(0.82 - LT, 0, 0.82, 1), [[0, 1], [LT * 1.2, 1], [0.41 + LT * 0.6, 0.3], [0.41 - LT * 0.6, 0.3]], [[0.82 - LT * 1.2, 1], [0.82, 1], [0.41 + LT * 0.6, 0.3], [0.41 - LT * 0.6, 0.3]]] },
  I: { w: LT, p: [Rq(0, 0, LT, 1)] },
  N: { w: 0.66, p: [Rq(0, 0, LT, 1), Rq(0.66 - LT, 0, 0.66, 1), [[0, 1], [LT * 1.15, 1], [0.66, 0], [0.66 - LT * 1.15, 0]]] },
  A: { w: 0.7, p: [[[0, 0], [LT * 1.1, 0], [0.35 + LT * 0.55, 1], [0.35 - LT * 0.55, 1]], [[0.7 - LT * 1.1, 0], [0.7, 0], [0.35 + LT * 0.55, 1], [0.35 - LT * 0.55, 1]], Rq(0.16, 0.25, 0.54, 0.25 + LT * 0.9)] },
  L: { w: 0.52, p: [Rq(0, 0, LT, 1), Rq(0, 0, 0.52, LT)] },
}
/** Writes text as extruded letters on a wall: left end at u0, baseline z0, height h. */
export function lettering(W, text, u0, z0, h, o0, o1) {
  let x = u0
  for (const ch of text) {
    const g = GLYPHS[ch]
    for (const poly of g.p) {
      const pt = (o) => poly.map(([a, b]) => local(W.at(x + a * h, o, z0 + b * h)))
      const fr = pt(o1), bk = pt(o0)
      polygon(M.lettering, fr); polygon(M.lettering, bk)
      for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; tri(M.lettering, bk[i], bk[j], fr[j]); tri(M.lettering, bk[i], fr[j], fr[i]) }
    }
    x += (g.w + 0.12) * h
  }
  return x - 0.12 * h
}
const textWidth = (text, h) => [...text].reduce((s, ch) => s + (GLYPHS[ch].w + 0.12) * h, -0.12 * h)
{
  // Eiger hall, the face towards the forecourt (facing about 121°): letters on the battens,
  // right-aligned, standing on the pale band.
  let best = null
  for (const sfc of byId(TERMINAL).surfaces) {
    if (sfc.type !== 'wall') continue
    const r = sfc.ring, n = wallNormal(r)
    if (!n) continue
    const ce = r.reduce((a, p) => a + p[0], 0) / r.length, cn = r.reduce((a, p) => a + p[1], 0) / r.length
    const facing = ((Math.atan2(n[0], n[1]) * 180) / Math.PI + 360) % 360
    if (!inRect(eiger, ce, cn, 1.5) || Math.abs(facing - eiger.bearingDeg) > 25) continue
    const W = wallFrame(r, n), span = W.uSpan(950)
    if (span && (!best || span[1] - span[0] > best.span[1] - best.span[0])) best = { W, span }
  }
  if (best) {
    const h = 4.0 // estimate from photos 5 and 8: the lower third of the battens
    const end = lettering(best.W, 'TERMINAL', best.span[1] - 2.5 - textWidth('TERMINAL', h), 944.8, h, 0.6, 0.85)
    console.log('lettering: hall face, ends', (best.span[1] - end).toFixed(1), 'm from the corner')
  } else console.log('lettering: no hall face found')
  // Garage, street side (facing about 28°): right-aligned near the hall end, on the screen.
  let gbest = null
  for (const sfc of byId(GARAGE).surfaces) {
    if (sfc.type !== 'wall') continue
    const n = wallNormal(sfc.ring)
    if (!n) continue
    const facing = ((Math.atan2(n[0], n[1]) * 180) / Math.PI + 360) % 360
    if (Math.abs(((facing - (RIVER_FACING - 180) + 540) % 360) - 180) > 30) continue
    const W = wallFrame(sfc.ring, n), span = W.uSpan(946.5)
    if (span && (!gbest || span[1] - span[0] > gbest.span[1] - gbest.span[0])) gbest = { W, span }
  }
  if (gbest) {
    const h = 2.4 // estimate from photo 6
    lettering(gbest.W, 'TERMINAL', gbest.span[1] - 5 - textWidth('TERMINAL', h), 944.4, h, 0.6, 0.8)
    console.log('lettering: garage face', (gbest.span[1] - gbest.span[0]).toFixed(0), 'm long')
  } else console.log('lettering: no garage face found')
}
{
  // "JUNGFRAU" over "TOP OF EUROPE": two black panels on the garage's street face at its east
  // corner, above the entrance, just in front of the battens (street photo). Sizes: estimates.
  const GC = GARAGE_R.centreLV95, GV = [-GARAGE_U[1], GARAGE_U[0]]
  const at = (u, v, z) => local([GC[0] + GARAGE_U[0] * u + GV[0] * v, GC[1] + GARAGE_U[1] * u + GV[1] * v, z])
  // In front of the battens: the street face's plane (from the building data) plus 0.72 m.
  // The wall the battens stand on: the street-facing wall that reaches the roof behind the sign
  // (not the low street-level wall further out).
  let V = -Infinity
  for (const sfc of byId(GARAGE).surfaces) {
    if (sfc.type !== 'wall') continue
    const n = wallNormal(sfc.ring)
    if (!n || n[0] * GV[0] + n[1] * GV[1] < 0.95) continue
    const us = sfc.ring.map((p) => (p[0] - GC[0]) * GARAGE_U[0] + (p[1] - GC[1]) * GARAGE_U[1])
    if (Math.max(...sfc.ring.map((p) => p[2])) < 947 || Math.min(...us) > 58 || Math.max(...us) < 64) continue
    V = Math.max(V, (sfc.ring[0][0] - GC[0]) * GV[0] + (sfc.ring[0][1] - GC[1]) * GV[1] + 0.72)
  }
  if (!Number.isFinite(V)) V = 27.17 + 0.72
  console.log('signs: street face at v', (V - 0.72).toFixed(2))
  const U0 = 58.2, U1 = 64.6
  for (const [z0, z1, t0, t1] of [[947.65, 949.05, 0, 0.5], [946.15, 947.55, 0.5, 1]]) {
    // front face: west end on the left as seen from the street, so u runs right to left
    triUv(M.signJungfrau, at(U1, V, z0), at(U0, V, z0), at(U0, V, z1), [0, t1], [1, t1], [1, t0])
    triUv(M.signJungfrau, at(U1, V, z0), at(U0, V, z1), at(U1, V, z1), [0, t1], [1, t0], [0, t0])
    box(M.lettering, [at(U0, V - 0.2, z0), at(U1, V - 0.2, z0), at(U1, V - 0.06, z0), at(U0, V - 0.06, z0), at(U0, V - 0.2, z1), at(U1, V - 0.2, z1), at(U1, V - 0.06, z1), at(U0, V - 0.06, z1)])
  }
  // Mounting, so the panels don't float: a dark backing frame from the panels back into the
  // slatted screen, and two steel posts standing on the entrance's lintel.
  const bx = (m, ua, ub, va, vb, za, zb) => box(m, [at(ua, va, za), at(ub, va, za), at(ub, vb, za), at(ua, vb, za), at(ua, va, zb), at(ub, va, zb), at(ub, vb, zb), at(ua, vb, zb)])
  bx(M.lettering, U0 + 0.1, U1 - 0.1, V - 0.95, V - 0.2, 946.25, 948.95)
  for (const u of [U0 + 0.7, U1 - 0.7]) bx(M.steel, u - 0.09, u + 0.09, V - 0.5, V - 0.32, GARAGE_BASE_TOP - 0.05, 946.2)
  bx(M.steel, U0 + 0.3, U1 - 0.3, V - 0.55, V - 0.27, GARAGE_BASE_TOP - 0.05, GARAGE_BASE_TOP + 0.12) // foot rail on the lintel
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
const eigerRect = () => plan.terminal.eigerExpressHall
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

  // ── Stage 3: the sloping rope-exit booms (photos 3, 5, 8) ──
  // Two lattice girders, one per pair of track ropes, run from inside the bay up over the gantry
  // and on beyond it, rising with the ropes. Walkways with railings run along their tops.
  const ga = rad(90 - eigerRect().bearingDeg)
  const vOf = (e, n) => -(e - eigerRect().centreLV95[0]) * Math.sin(ga) + (n - eigerRect().centreLV95[1]) * Math.cos(ga)
  const tv = -t[0] * Math.sin(ga) + t[1] * Math.cos(ga)
  const uFacade = (-eigerRect().width / 2 - vOf(ge, gn)) / tv // along the line from the gantry; negative = towards the hall
  const zTop = plan.groundPoints['Eiger cable gantry'].z + H + 0.9 - H0
  const uIn = uFacade - 4, zIn = 951 - H0 // estimate: booms leave the bay high and rise at about 30°
  const k = (zTop - zIn) / (0 - uIn)
  const uOut = 15 // aerial: the lattice reaches about 20 m out from the facade
  const Q = (u, v, dz = 0) => [g[0] + u * t[0] + v * s[0], g[1] + u * t[1] + v * s[1], zIn + (u - uIn) * k + dz]
  const DEPTH = 2.2, HALF = 0.8
  for (const side of [-1, 1]) {
    const v0 = side * 2.2
    const chords = [[-HALF, 0], [HALF, 0], [-HALF, -DEPTH], [HALF, -DEPTH]]
    for (const [dv, dz] of chords) beam(M.steel, Q(uIn, v0 + dv, dz), Q(uOut, v0 + dv, dz), 0.22)
    const n = Math.round((uOut - uIn) / 3)
    for (let i = 0; i <= n; i++) {
      const u = uIn + ((uOut - uIn) * i) / n, u2 = uIn + ((uOut - uIn) * (i + 1)) / n
      for (const dv of [-HALF, HALF]) {
        beam(M.steel, Q(u, v0 + dv, 0), Q(u, v0 + dv, -DEPTH), 0.14)
        if (i < n) beam(M.steel, Q(u, v0 + dv, (i % 2 ? 0 : -DEPTH)), Q(u2, v0 + dv, (i % 2 ? -DEPTH : 0)), 0.12)
      }
      beam(M.steel, Q(u, v0 - HALF, 0), Q(u, v0 + HALF, 0), 0.12)
      beam(M.steel, Q(u, v0 - HALF, -DEPTH), Q(u, v0 + HALF, -DEPTH), 0.12)
      // Rope saddle every other panel: a dark block on the top chord.
      if (i % 2 === 0 && i < n) box(M.machine, [Q(u - 0.6, v0 - 0.5, 0), Q(u + 0.6, v0 - 0.5, 0), Q(u + 0.6, v0 + 0.5, 0), Q(u - 0.6, v0 + 0.5, 0), Q(u - 0.6, v0 - 0.5, 0.7), Q(u + 0.6, v0 - 0.5, 0.7), Q(u + 0.6, v0 + 0.5, 0.7), Q(u - 0.6, v0 + 0.5, 0.7)])
    }
    // Walkway grating on the outer side, with posts and a handrail.
    const vw = v0 + side * (HALF + 0.45)
    box(M.frame, [Q(uIn, vw - 0.45, -0.05), Q(uOut, vw - 0.45, -0.05), Q(uOut, vw + 0.45, -0.05), Q(uIn, vw + 0.45, -0.05), Q(uIn, vw - 0.45, 0.02), Q(uOut, vw - 0.45, 0.02), Q(uOut, vw + 0.45, 0.02), Q(uIn, vw + 0.45, 0.02)])
    const vr = vw + side * 0.45
    for (let u = uIn; u <= uOut + 0.01; u += 1.5) beam(M.steel, Q(u, vr, 0), Q(u, vr, 1.1), 0.05)
    beam(M.steel, Q(uIn, vr, 1.1), Q(uOut, vr, 1.1), 0.06)
    beam(M.steel, Q(uIn, vr, 0.55), Q(uOut, vr, 0.55), 0.04)
  }
  // Cross-ties between the two booms every 6 m.
  for (let u = uIn + 1.5; u < uOut; u += 6) for (const dz of [0, -DEPTH]) beam(M.steel, Q(u, -2.2 + HALF, dz), Q(u, 2.2 - HALF, dz), 0.16)
  console.log('booms: facade at', uFacade.toFixed(1), 'm, slope', ((Math.atan(k) * 180) / Math.PI).toFixed(1) + '°')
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

// ── Stage 5: walkway bridge to the garage, its stair and the bus stop (photo 7) ─────────

{
  const R = lowRoof, L = R.length / 2, HW = R.width / 2
  const Q = (u, v, z) => local([...rectPt(R, u, v), z])
  const slab = (mat, u0, u1, v0, v1, z0, z1) => box(mat, [Q(u0, v0, z0), Q(u1, v0, z0), Q(u1, v1, z0), Q(u0, v1, z0), Q(u0, v0, z1), Q(u1, v0, z1), Q(u1, v1, z1), Q(u0, v1, z1)])
  const BASE = 944.0, GL0 = 945.0, GL1 = 947.2, TOP = 947.9
  const uA = -L + 1, uB = L // the hall end is inside the concourse; the bridge starts just outside it
  // Deck, slatted soffit underneath, dark fascia bands above and below the glass.
  slab(M.concrete, uA, uB, -HW, HW, BASE, WALKWAY_FLOOR)
  for (let v = -HW + 0.15; v < HW; v += 0.3) slab(M.darkTimber, uA, uB, v - 0.06, v + 0.06, BASE - 0.12, BASE - 0.02)
  for (const sd of [-1, 1]) {
    const v0 = sd * HW
    slab(M.frame, uA, uB, v0 - 0.08, v0 + 0.08, BASE - 0.1, GL0)
    slab(M.frame, uA, uB, v0 - 0.08, v0 + 0.08, GL1, TOP)
    polygon(M.glass, [Q(uA, v0, GL0), Q(uB, v0, GL0), Q(uB, v0, GL1), Q(uA, v0, GL1)])
    // Mullions every 3 m and a Warren truss of steel diagonals just inside the glass.
    for (let u = uA; u <= uB + 0.01; u += 3) slab(M.frame, u - 0.05, u + 0.05, v0 - 0.06, v0 + 0.06, GL0, GL1)
    const vi = v0 - sd * 0.35
    for (let u = uA, k = 0; u + 3 <= uB + 0.01; u += 3, k++) beam(M.steel, Q(u, vi, k % 2 ? GL1 : GL0), Q(u + 3, vi, k % 2 ? GL0 : GL1), 0.18)
    beam(M.steel, Q(uA, vi, GL1), Q(uB, vi, GL1), 0.2)
    beam(M.steel, Q(uA, vi, GL0), Q(uB, vi, GL0), 0.2)
  }
  // Glass end wall at the garage.
  polygon(M.glass, [Q(uB, -HW, GL0), Q(uB, HW, GL0), Q(uB, HW, GL1), Q(uB, -HW, GL1)])
  // Steel stair down to the bus stop on the forecourt side: two flights and a landing.
  const vS = -HW - 1.0, WS = 0.8 // centre line and half width (estimate 1.6 m wide)
  const zTopS = WALKWAY_FLOOR, uTop = -2
  const gz = ground(...rectPt(R, uTop + 11, vS))
  const rise = zTopS - gz, nSteps = Math.round(rise / 0.175), stepH = rise / nSteps, go = 0.28
  const half = Math.ceil(nSteps / 2), land = 1.6
  let u = uTop, z = zTopS
  const treads = []
  for (let k = 0; k < nSteps; k++) {
    if (k === half) { treads.push([u, u + land, z]); u += land }
    treads.push([u, u + go, z - stepH]); u += go; z -= stepH
  }
  for (const [u0, u1, zz] of treads) slab(M.frame, u0, u1, vS - WS, vS + WS, zz - 0.05, zz)
  const zAt = (uu) => { const t2 = treads.find(([a, b]) => uu >= a && uu <= b); return t2 ? t2[2] : uu < uTop ? zTopS : gz }
  for (const sd of [-1, 1]) {
    const vv = vS + sd * (WS + 0.05)
    beam(M.steel, Q(uTop, vv, zTopS - 0.2), Q(u, vv, gz - 0.1), 0.28) // stringer
    for (let uu = uTop + 0.2; uu < u; uu += 1.4) beam(M.steel, Q(uu, vv, zAt(uu)), Q(uu, vv, zAt(uu) + 1.0), 0.05)
    beam(M.steel, Q(uTop, vv, zTopS + 1.0), Q(u, vv, gz + 1.0), 0.06) // handrail
  }
  const uL = treads[half][0] + land / 2
  beam(M.steel, Q(uL, vS, gz), Q(uL, vS, zAt(uL) - 0.05), 0.3) // landing post
  // Bus stop: a bench and a sign post on the forecourt by the stair foot.
  const ub = u + 2.5, gb = ground(...rectPt(R, ub, vS - 1.5))
  slab(M.darkTimber, ub, ub + 3, vS - 1.8, vS - 1.4, gb + 0.42, gb + 0.48)
  for (const uu of [ub + 0.3, ub + 2.7]) slab(M.steel, uu - 0.05, uu + 0.05, vS - 1.75, vS - 1.45, gb, gb + 0.42)
  beam(M.steel, Q(ub + 4, vS - 1.6, gb), Q(ub + 4, vS - 1.6, gb + 2.6), 0.08)
  slab(M.frame, ub + 3.7, ub + 4.3, vS - 1.65, vS - 1.55, gb + 2.0, gb + 2.6)
  console.log('walkway', (uB - uA).toFixed(1), 'm; stair', nSteps, 'steps, foot at', gz.toFixed(1))
}

// ── Stage 7: the ski run into the Terminal along the river, its fences, forecourt benches ──

function skiRun(riverPoly) {
  // Photos 4–7: the run comes down between the river and the garage's river side, fenced on both
  // sides with weathered slatted fences (about 1.2 m), and ends on the forecourt by the Eiger hall.
  // Its snow is the textured snow layer (surroundings.mjs); here only the fences, which stop where
  // they would stand on the river's stone bank.
  const inPoly = (poly, [e, n]) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if ((poly[i][1] > n) !== (poly[j][1] > n) && e < ((poly[j][0] - poly[i][0]) * (n - poly[i][1])) / (poly[j][1] - poly[i][1]) + poly[i][0]) c = !c; return c }
  const GR = plan.parkingGarage.roof
  const V = -GR.width / 2 - 5.5, HALF_RUN = 3.6 // centre line 5.5 m off the garage face (estimate)
  const at = (u, v, dz) => { const [e, n] = rectPt(GR, u, v); return local([e, n, ground(e, n) + dz]) }
  const U0 = 60, U1 = -58
  // Fences: posts every 2.5 m, three rails; small detail, so the near model only.
  setFar(false)
  for (const sd of [-1, 1]) {
    const vf = V + sd * (HALF_RUN + 0.4)
    let prev = null
    for (let u = U0; u >= U1 - 0.01; u -= 2.5) {
      if (inPoly(riverPoly, rectPt(GR, u, vf))) { prev = null; continue }
      beam(M.weatheredTimber, at(u, vf, -0.2), at(u, vf, 1.25), 0.13)
      if (prev !== null) for (const h of [0.35, 0.72, 1.1]) beam(M.weatheredTimber, at(prev, vf, h), at(u, vf, h), sd > 0 ? 0.09 : 0.11)
      prev = u
    }
  }
  // Benches on the forecourt along the Eiger hall's east face.
  const ER = plan.terminal.eigerExpressHall
  for (const v of [-14, -6, 6]) {
    const [e, n] = rectPt(ER, ER.length / 2 + 4, v), z = ground(e, n)
    const B = (du, dv, dz) => { const [e2, n2] = rectPt(ER, ER.length / 2 + 4 + du, v + dv); return local([e2, n2, z + dz]) }
    box(M.darkTimber, [B(-0.25, -1, 0.42), B(0.25, -1, 0.42), B(0.25, 1, 0.42), B(-0.25, 1, 0.42), B(-0.25, -1, 0.48), B(0.25, -1, 0.48), B(0.25, 1, 0.48), B(-0.25, 1, 0.48)])
    for (const dv of [-0.8, 0.8]) box(M.concrete, [B(-0.2, dv - 0.1, 0), B(0.2, dv - 0.1, 0), B(0.2, dv + 0.1, 0), B(-0.2, dv + 0.1, 0), B(-0.2, dv - 0.1, 0.42), B(0.2, dv - 0.1, 0.42), B(0.2, dv + 0.1, 0.42), B(-0.2, dv + 0.1, 0.42)])
  }
  setFar(true)
  console.log('ski run', U0 - U1, 'm with fences')
}

const footprints = [TERMINAL, GARAGE].flatMap((id) => byId(id).surfaces.filter((s) => s.type === 'ground').map((s) => s.ring.map(([e, n]) => [e, n])))
const sur = buildSurroundings({ tri, triUv, triN, box, beam, local, M, setFar, footprints })
skiRun(sur.river.riverPoly)
console.log('river:', sur.river.boulders, 'boulders,', sur.river.holeQuads.length, 'terrain cut-outs')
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
/** Tileable grey textures (the material colour tints them): wood grain and board-marked concrete. */
async function greyTexture(size, fn) {
  const b = Buffer.alloc(size * size * 3)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) b.fill(Math.max(0, Math.min(255, Math.round(fn(x, y) * 255))), (y * size + x) * 3, (y * size + x) * 3 + 3)
  return sharp(b, { raw: { width: size, height: size, channels: 3 } }).png().toBuffer()
}
let seed = 7
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
const colJitter = Array.from({ length: 128 }, rnd), colJitter2 = Array.from({ length: 128 }, rnd)
const TAU = 2 * Math.PI
const wood = (warm) => (x, y) => {
  const fx = x / 128, fy = y / 128
  const grain = Math.sin(TAU * (fx * 9 + 0.35 * Math.sin(TAU * (fy * 2 + fx))))
  const fine = colJitter[x] * 0.06 + colJitter2[(x + Math.floor(fy * 4) * 31) % 128] * 0.04
  const knot = Math.exp(-(((fx - 0.3) * 128) ** 2 + ((fy - 0.6) * 40) ** 2) / 40) * 0.25
  return (warm ? 0.86 : 0.9) + grain * (warm ? 0.06 : 0.04) + fine - knot - (warm ? 0 : 0.04 * Math.sin(TAU * fy * 3) ** 2)
}
const concrete = (x, y) => {
  const fx = x / 128, fy = y / 128
  const cloud = 0.03 * Math.sin(TAU * (fx * 2 + fy)) + 0.025 * Math.sin(TAU * (fx * 5 - fy * 3)) + 0.02 * Math.sin(TAU * (fy * 7 + fx * 2))
  const edge = x < 1 || y < 1 ? -0.1 : 0 // formwork joints (one panel per tile)
  return 0.94 + cloud + (colJitter[(x * 7 + y * 13) % 128] - 0.5) * 0.05 + edge
}
const TEXTURE_PNGS = [png, await greyTexture(128, wood(true)), await greyTexture(128, wood(false)), await greyTexture(128, concrete),
  groundTex.images.rock, groundTex.images.river, groundTex.images.riprap, groundTex.images.riprapSnow, groundTex.images.snow,
  await jungfrauSign(), await entranceBand(), groundTex.images.riprapNormal, groundTex.images.rockNormal]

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
  if (p.col.length) attributes.COLOR_0 = add(new Float32Array(p.col), 'VEC4', n)
  prims.push({ attributes, material: i })
  nTri += n / 3
})
const pngView = views.length
for (const im of TEXTURE_PNGS) {
  views.push({ buffer: 0, byteOffset: offset, byteLength: im.length })
  chunks.push(im, Buffer.alloc((4 - (im.length % 4)) % 4)); offset += im.length + ((4 - (im.length % 4)) % 4)
}
return { chunks, views, accessors, prims, offset, nTri, pngView }
}

/** Writes one GLB; `winter` puts snow on the roofs (the map swaps models with the season). */
function writeGlb(file, winter, { chunks, views, accessors, prims, offset, pngView }) {
  const SNOW = [0.9, 0.92, 0.95]
  const snowy = new Set([M.hallRoof, M.greenRoof])
  const gltf = {
    asset: { version: '2.0', generator: 'firn terminal (stage 3 facade detail)' },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'Grindelwald Terminal' }],
    meshes: [{ primitives: prims.filter((p) => (winter || !MATERIALS[p.material].winterOnly) && !(winter && MATERIALS[p.material].summerOnly)) }],
    materials: MATERIALS.map((m, i) => ({
      name: m.name, doubleSided: true,
      ...(m.alpha ? { alphaMode: 'BLEND' } : {}),
      ...(m.emissive ? { emissiveFactor: m.emissive } : {}),
      ...(m.normalTex !== undefined ? { normalTexture: { index: m.normalTex, scale: 1 } } : {}),
      pbrMetallicRoughness: winter && m.winterColor
        ? { baseColorFactor: [...m.winterColor, 1], metallicFactor: m.metal, roughnessFactor: m.rough }
        : winter && snowy.has(i)
        ? { baseColorFactor: [...SNOW, 1], metallicFactor: 0, roughnessFactor: 0.9 }
        : i === M.hallRoof
          ? { baseColorTexture: { index: 0 }, metallicFactor: m.metal, roughnessFactor: m.rough }
          : TEXTURED[m.name] > 0
            ? { baseColorFactor: [...(winter && m.winterColor ? m.winterColor : m.color), m.alpha ?? 1], baseColorTexture: { index: TEXTURED[m.name] }, metallicFactor: m.metal, roughnessFactor: m.rough }
            : { baseColorFactor: [...m.color, m.alpha ?? 1], metallicFactor: m.metal, roughnessFactor: m.rough },
    })),
    images: TEXTURE_PNGS.map((b, k) => ({ bufferView: pngView + k, mimeType: b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : 'image/png' })),
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
    textures: TEXTURE_PNGS.map((_, k) => ({ sampler: 0, source: k })),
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
const entranceHole = { centreLV95: [0, 0], length: 24.4, width: 15, bearingDeg: GARAGE_R.bearingDeg }
{
  const V = [-GARAGE_U[1], GARAGE_U[0]] // left of the bearing = the street (north) side
  const uc = (ENTRY_U0 + 64.8) / 2, vc = GARAGE_R.width / 2 - 7
  entranceHole.centreLV95 = [GARAGE_R.centreLV95[0] + GARAGE_U[0] * uc + V[0] * vc, GARAGE_R.centreLV95[1] + GARAGE_U[1] * uc + V[1] * vc]
}
const holeRects = [...halls, entranceHole].map((r) => rectRing(r, 0.3, 0).map(([e, n]) => { const g = toWGS84(e, n); return [+g.lon.toFixed(8), +g.lat.toFixed(8)] }))
// The river channel: the terrain is cut out under the water and the stone banks (convex quads for
// the live terrain shader, one polygon for Cesium's clipping on the other base maps).
const wgs = ([e, n]) => { const g = toWGS84(e, n); return [+g.lon.toFixed(8), +g.lat.toFixed(8)] }
const riverQuads = sur.river.holeQuads.map((q) => q.map(wgs))
clip.push(sur.river.holePoly.map(wgs))
fs.writeFileSync(`${OUT}/terminal.json`, JSON.stringify({ lon: C.lon, lat: C.lat, height: H0, buildings: [TERMINAL, GARAGE], clip, holeRects, riverQuads }))
console.log('triangles: near', near.nTri, 'far', farAsm.nTri)
