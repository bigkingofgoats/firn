// Builds the detailed Eiger Express cabin (CWA ATRIA, 26 seats) as public/models/lifts/gondola-3s.glb.
// Run: npm run models:cabins (all three) or node scripts/lifts/build-atria.mjs <3s|m10|f6>
//
// Measured from photos (private sheet in data/gondola): body ≈ 3.2 m along the direction of travel,
// ≈ 3.4 m across (the lettered faces face forwards and backwards, the sliding doors face sideways),
// ≈ 2.75 m tall, with large rounded corners, slightly bulging faces and panoramic glass that runs
// from the silver sill band up into the roof. A flat steel swan-neck hanger (≈ 3.1 m) curves sideways
// up to the carriage, which runs on two track ropes.
//
// Conventions as the other lift models (glTF, Y up): +X = direction of travel, +Z = sideways,
// origin at the rope (the app places it on the cable line). Several materials, one mesh, so the app
// can still draw all cabins of a lift as one instanced batch.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { eigerExpressDecal } from '../lib/signs.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = path.join(ROOT, 'public', 'models', 'lifts')

// ── Cabin types ─────────────────────────────────────────────────────────────────────────────
// One builder, three cabins (run with the type as argument, or without to build all three):
//   3s  Eiger Express (CWA ATRIA, 26 seats): measured from photos, see data/gondola/sheet.html.
//   m10 Grindelwald–Männlichen (10 seats, 2019): dark graphite, thin orange band under the roof,
//       panoramic glass. Size estimated (≈ 2.3 × 2.0 × 2.3 m).
//   f6  Firstbahn (6 seats, 1991): boxier blue cabin, window band, flat opaque roof, ski racks on
//       the outside of the end faces. Size estimated (≈ 1.9 × 1.7 × 2.05 m).
// Sizes: hx along the direction of travel (door faces), hz across (end faces), h body height,
// hang = rope to roof. Monocable cabins (m10, f6) hang from a single grip on the haul rope.
const CABINS = {
  '3s': { file: 'gondola-3s.glb', logo: true, hang: 3.85, h: 2.75, hx: 1.6, hz: 1.7, rc: 0.55, roofR: 0.42, botR: 0.32, sill: 0.93, band: 0.06,
    body: '#33383f', bodyRough: 0.41, frame: '#5f656d', trim: '#b9bfc6', accent: '#e5531f', glassTop: 0.1, roofBand: 0,
    endMullions: [0.33, 0.67], tiltRail: 1.12, door: [0.22, 0.78], doorTop: 1.05, cornerPost: true, vents: true,
    track: true, wallSeats: 8, centreSeats: 5, screens: true, poles: true, skiRacks: false },
  m10: { file: 'gondola-m10.glb', hang: 2.25, h: 2.3, hx: 1.15, hz: 1.0, rc: 0.42, roofR: 0.32, botR: 0.28, sill: 0.82, band: 0.04,
    body: '#2c3036', bodyRough: 0.43, frame: '#3c4148', trim: '#9aa1a9', accent: '#e8641e', glassTop: 0.16, roofBand: 0.05,
    endMullions: [], tiltRail: 0.95, door: [0.2, 0.8], doorTop: 1.02, cornerPost: false, vents: false,
    track: false, wallSeats: 5, centreSeats: 0, screens: false, poles: false, skiRacks: false },
  f6: { file: 'gondola-f6.glb', hang: 1.95, h: 2.05, hx: 0.95, hz: 0.85, rc: 0.22, roofR: 0.16, botR: 0.18, sill: 0.88, band: 0.05,
    body: '#1f5aa6', bodyRough: 0.43, frame: '#26303c', trim: '#c9ced4', accent: '#2a6fc2', glassTop: 0.3, roofBand: 0,
    endMullions: [0.5], tiltRail: 0.0, door: [0.18, 0.82], doorTop: 0.95, cornerPost: true, vents: false,
    track: false, wallSeats: 3, centreSeats: 0, screens: false, poles: false, skiRacks: true },
}
const TYPE = process.argv[2]
if (!TYPE) {
  // Build all three, each in its own process (the builder keeps its mesh in module state).
  const { execFileSync } = await import('node:child_process')
  for (const t of Object.keys(CABINS)) execFileSync(process.execPath, [fileURLToPath(import.meta.url), t], { stdio: 'inherit' })
  process.exit(0)
}
const CFG = CABINS[TYPE]
if (!CFG) throw new Error(`unknown cabin type ${TYPE}`)

// ── Materials (linear colours) ──────────────────────────────────────────────────────────────
const srgb = (h) => [1, 3, 5].map((i) => { const c = parseInt(h.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })
// Metalness stays low: the map draws models without reflections, so metallic paint would look black.
const MATERIALS = [
  // Body paint. On the 3S cabin roughness 0.41 marks it for the gold VIP cabin (see Lift3DLayer).
  { name: 'body', color: srgb(CFG.body), metal: 0.15, rough: CFG.bodyRough, double: true },
  { name: 'frame', color: srgb(CFG.frame), metal: 0.2, rough: 0.45 }, // corner pillars, window frames, roof rim
  { name: 'trim', color: srgb(CFG.trim), metal: 0.3, rough: 0.32 }, // sill band
  { name: 'glass', color: srgb('#26323d'), metal: 0.25, rough: 0.04, alpha: 0.62, double: true }, // smoked glass
  { name: 'steel', color: srgb('#40454c'), metal: 0.2, rough: 0.5 }, // hanger
  { name: 'galv', color: srgb('#aab0b5'), metal: 0.25, rough: 0.55 }, // carriage, galvanised
  { name: 'rubber', color: srgb('#1a1c1f'), metal: 0, rough: 0.8 }, // wheels, seals
  { name: 'dark', color: srgb('#15171a'), metal: 0.05, rough: 0.75, double: true }, // floor, underside
  { name: 'seat', color: srgb('#1e2024'), metal: 0, rough: 0.7 }, // black seat covers
  { name: 'accent', color: srgb(CFG.accent), metal: 0, rough: 0.6 }, // seat accents, Männlichen roof band
  { name: 'lining', color: srgb('#5a5f66'), metal: 0, rough: 0.8, double: true }, // ceiling lining
  { name: 'light', color: srgb('#fff4dd'), metal: 0, rough: 0.9, emissive: [1.0, 0.92, 0.78] }, // indirect light strip
  // Lettering decal ("Eiger + Express" with the badges), white on transparent, alpha-masked.
  { name: 'decal', color: [1, 1, 1], metal: 0, rough: 0.5, tex: 0, mask: true },
  { name: 'screen', color: srgb('#0d1b2a'), metal: 0, rough: 0.3, emissive: [0.08, 0.2, 0.35] }, // info screens
]
const M = Object.fromEntries(MATERIALS.map((m, i) => [m.name, i]))

// ── Mesh building ───────────────────────────────────────────────────────────────────────────
const prims = MATERIALS.map(() => ({ pos: [], nrm: [], idx: [], uv: [] }))
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const nrmz = (v) => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l] }
function vtx(m, p, n, uv = [0, 0]) { const P = prims[m]; P.pos.push(...p); P.nrm.push(...n); P.uv.push(...uv); return P.pos.length / 3 - 1 }
/** Flat-shaded quad (a b c d counter-clockwise seen from outside). */
function quad(m, a, b, c, d) {
  const n = nrmz(crs(sub(b, a), sub(c, a)))
  const i = [a, b, c, d].map((p) => vtx(m, p, n))
  prims[m].idx.push(i[0], i[1], i[2], i[0], i[2], i[3])
}
function tri(m, a, b, c) { const n = nrmz(crs(sub(b, a), sub(c, a))); const i = [a, b, c].map((p) => vtx(m, p, n)); prims[m].idx.push(...i) }
/** Box from centre and size, rotated about Y by `ry`. */
function box(m, [cx, cy, cz], [sx, sy, sz], ry = 0) {
  const c = Math.cos(ry), s = Math.sin(ry)
  const P = (x, y, z) => { x *= sx / 2; y *= sy / 2; z *= sz / 2; return [cx + x * c + z * s, cy + y, cz - x * s + z * c] }
  const v = [P(-1, -1, -1), P(1, -1, -1), P(1, 1, -1), P(-1, 1, -1), P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1)]
  for (const [a, b, cc, d] of [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [3, 7, 6, 2], [0, 4, 7, 3], [1, 2, 6, 5]]) quad(m, v[a], v[b], v[cc], v[d])
}
/** Beam of square section `w` between two points. */
function beam(m, a, b, w, h = w) {
  const d = nrmz(sub(b, a))
  const up = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]
  const u = nrmz(crs(d, up)), v = nrmz(crs(u, d))
  const o = (p, su, sv) => [p[0] + u[0] * su * w / 2 + v[0] * sv * h / 2, p[1] + u[1] * su * w / 2 + v[1] * sv * h / 2, p[2] + u[2] * su * w / 2 + v[2] * sv * h / 2]
  const A = [o(a, -1, -1), o(a, 1, -1), o(a, 1, 1), o(a, -1, 1)], B = [o(b, -1, -1), o(b, 1, -1), o(b, 1, 1), o(b, -1, 1)]
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; quad(m, A[i], A[j], B[j], B[i]) }
  quad(m, A[3], A[2], A[1], A[0]); quad(m, B[0], B[1], B[2], B[3])
}
/** Wheel (cylinder) along Z. */
function wheel(m, [cx, cy, cz], r, w, seg = 16) {
  const ring = (z) => Array.from({ length: seg }, (_, i) => { const a = (i / seg) * 2 * Math.PI; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r, z] })
  const A = ring(cz - w / 2), B = ring(cz + w / 2)
  for (let i = 0; i < seg; i++) {
    const j = (i + 1) % seg, a = (i + 0.5) / seg * 2 * Math.PI, n = [Math.cos(a), Math.sin(a), 0]
    const ids = [A[i], A[j], B[j], B[i]].map((p) => vtx(m, p, n)); prims[m].idx.push(ids[0], ids[2], ids[1], ids[0], ids[3], ids[2])
  }
  for (const [R, nz] of [[A, -1], [B, 1]]) {
    const c = vtx(m, [cx, cy, R[0][2]], [0, 0, nz]), ids = R.map((p) => vtx(m, p, [0, 0, nz]))
    for (let i = 0; i < seg; i++) { const j = (i + 1) % seg; if (nz > 0) prims[m].idx.push(c, ids[i], ids[j]); else prims[m].idx.push(c, ids[j], ids[i]) }
  }
}

// ── Cabin body: rings of a rounded rectangle, stacked from the floor to the roof ─────────────
const HANG = CFG.hang // rope to cabin roof (3S: ≈ 0.75 m carriage + ≈ 3.1 m hanger)
const H = CFG.h, Y0 = -HANG - H, YT = -HANG
const HX = CFG.hx, HZ = CFG.hz, RC = CFG.rc // half-sizes (travel, across) and plan corner radius
const T_SILL = CFG.sill / H, T_BAND = CFG.band / H // sill band
const ROOF_R = CFG.roofR // rounded roof edge
const BOT_R = CFG.botR // rounded bottom edge
const Y_GLASS_TOP = YT - CFG.glassTop // top of the glass (3S: into the roof curve)
const Y_ROOF_BAND = CFG.roofBand ? Y_GLASS_TOP - CFG.roofBand : null // Männlichen orange band

/** Inset of the outline at height y (rounded bottom and roof edges), and the faces' bulge. */
function inset(y) {
  const t = (y - Y0) / H
  const k = H / 2.75
  let d = (-0.05 * Math.sin(Math.PI * t) - 0.04 * t) * k // bulge out, slight flare upwards
  if (y < Y0 + BOT_R) { const u = (Y0 + BOT_R - y) / BOT_R; d += BOT_R * (1 - Math.sqrt(Math.max(0, 1 - u * u))) }
  if (y > YT - ROOF_R) { const u = (y - (YT - ROOF_R)) / ROOF_R; d += ROOF_R * (1 - Math.sqrt(Math.max(0, 1 - u * u))) }
  return d
}
// Perimeter: per side straight samples + corner arc samples. Each sample knows its face/corner.
const NS = 10, NC = 7
const perim = [] // { s: side or corner tag, f: fraction along the side, fn(hx, hz, r) -> [x, z, nx, nz] }
const sides = [
  { tag: 'front', a: [1, -1], b: [1, 1] }, // +X face (lettered), from -Z to +Z
  { tag: 'left', a: [1, 1], b: [-1, 1] }, // +Z face (door)
  { tag: 'back', a: [-1, 1], b: [-1, -1] }, // -X face (lettered)
  { tag: 'right', a: [-1, -1], b: [1, -1] }, // -Z face (door)
]
for (let k = 0; k < 4; k++) {
  const S = sides[k]
  for (let i = 0; i < NS; i++) {
    const f = i / NS
    perim.push({ tag: S.tag, f, at: (hx, hz, r) => {
      // straight side between the corner arcs
      const ax = S.a[0] * hx, az = S.a[1] * hz, bx = S.b[0] * hx, bz = S.b[1] * hz
      const dx = Math.sign(bx - ax), dz = Math.sign(bz - az)
      const sx = ax + dx * r, sz = az + dz * r, ex = bx - dx * r, ez = bz - dz * r
      const x = sx + (ex - sx) * f, z = sz + (ez - sz) * f
      const n = k === 0 ? [1, 0] : k === 1 ? [0, 1] : k === 2 ? [-1, 0] : [0, -1]
      return [x, z, n[0], n[1]]
    } })
  }
  for (let i = 0; i < NC; i++) {
    const f = i / NC
    const corner = sides[(k + 1) % 4].a
    perim.push({ tag: 'corner', f, at: (hx, hz, r) => {
      const cx = corner[0] * (hx - r), cz = corner[1] * (hz - r)
      const a0 = Math.atan2(k === 0 ? 0 : k === 1 ? 1 : k === 2 ? 0 : -1, k === 0 ? 1 : k === 1 ? 0 : k === 2 ? -1 : 0)
      const a = a0 + f * Math.PI / 2
      return [cx + Math.cos(a) * r, cz + Math.sin(a) * r, Math.cos(a), Math.sin(a)]
    } })
  }
}
const NP = perim.length
const ys = []
for (let i = 0; i <= 6; i++) ys.push(Y0 + BOT_R * (1 - Math.cos((i / 6) * Math.PI / 2))) // bottom curve
for (const y of [Y0 + 0.5, Y0 + H * T_SILL - 0.02, Y0 + H * T_SILL, Y0 + H * (T_SILL + T_BAND), Y0 + H * (T_SILL + T_BAND) + 0.02, Y0 + H * 0.55, Y0 + H * 0.7, Y_GLASS_TOP]) ys.push(y)
if (Y_ROOF_BAND !== null) ys.push(Y_ROOF_BAND)
for (let i = 0; i <= 8; i++) ys.push(YT - ROOF_R + ROOF_R * Math.sin((i / 8) * Math.PI / 2)) // roof curve
ys.sort((a, b) => a - b)
for (let i = ys.length - 1; i > 0; i--) if (ys[i] - ys[i - 1] < 1e-4) ys.splice(i, 1)
const ring = (y) => {
  const d = inset(y)
  const hx = HX - d, hz = HZ - d, r = Math.max(0.05, RC - d * 0.6)
  return perim.map((p) => { const [x, z, nx, nz] = p.at(hx, hz, r); return [x, y, z, nx, nz] })
}
const R = ys.map(ring)

function zoneMaterial(y0, y1, p) {
  const ym = (y0 + y1) / 2
  const tSill = Y0 + H * T_SILL, tBand = Y0 + H * (T_SILL + T_BAND)
  if (ym < tSill) return M.body
  if (ym < tBand) return M.trim
  if (ym > Y_GLASS_TOP) return M.body // opaque roof edge above the glass
  if (Y_ROOF_BAND !== null && ym > Y_ROOF_BAND) return M.accent
  if (CFG.cornerPost && p.tag === 'corner' && Math.abs(p.f - 3 / NC) < 1e-6) return M.frame // narrow corner post; the rest of the corner is curved glass
  return M.glass
}
// Smooth normals from neighbouring rings and perimeter samples.
function nrmAt(i, j) {
  const p = R[i][j]
  const a = R[Math.max(0, i - 1)][j], b = R[Math.min(R.length - 1, i + 1)][j]
  const up = nrmz(sub([b[0], b[1], b[2]], [a[0], a[1], a[2]]))
  const out = [p[3], 0, p[4]]
  const side = nrmz(crs(up, [0, 1, 0]))
  // Normal: perpendicular to the up tangent, in the plane of `out` and up.
  const dot = out[0] * up[0] + out[1] * up[1] + out[2] * up[2]
  return nrmz([out[0] - up[0] * dot, out[1] - up[1] * dot, out[2] - up[2] * dot]) || side
}
for (let i = 0; i < R.length - 1; i++) {
  for (let j = 0; j < NP; j++) {
    const k = (j + 1) % NP
    const m = zoneMaterial(R[i][j][1], R[i + 1][j][1], perim[j])
    const P = (ii, jj) => [R[ii][jj][0], R[ii][jj][1], R[ii][jj][2]]
    const ids = [[i, j], [i, k], [i + 1, k], [i + 1, j]].map(([ii, jj]) => vtx(m, P(ii, jj), nrmAt(ii, jj)))
    prims[m].idx.push(ids[0], ids[2], ids[1], ids[0], ids[3], ids[2])
  }
}
// Floor (bottom cap) and roof top: fans from the centre.
function cap(i, y, m, up) {
  const c = vtx(m, [0, y, 0], [0, up, 0])
  const ids = R[i].map((p) => vtx(m, [p[0], y, p[2]], [0, up, 0]))
  for (let j = 0; j < NP; j++) { const k = (j + 1) % NP; if (up > 0) prims[m].idx.push(c, ids[k], ids[j]); else prims[m].idx.push(c, ids[j], ids[k]) }
}
cap(0, ys[0], M.dark, -1)
cap(R.length - 1, ys[ys.length - 1], M.body, 1)
// The roof's flat centre is opaque: a graphite panel just above the glass, inset from the edge.
{
  const y = YT + 0.012, hx = HX - ROOF_R - 0.05, hz = HZ - ROOF_R - 0.05
  box(M.body, [0, y - 0.01, 0], [2 * hx, 0.03, 2 * hz])
  // Roof rim: grey frame where the glass meets the roof panel.
  for (const s of [-1, 1]) { box(M.frame, [s * hx, y, 0], [0.08, 0.04, 2 * hz + 0.08]); box(M.frame, [0, y, s * hz], [2 * hx + 0.08, 0.04, 0.08]) }
}

// ── Frames on the glass: points on the outer surface ────────────────────────────────────────
/** Point on the outer surface at height y on side `tag` at fraction f (0..1 across the face). */
function surf(tag, f, y, out = 0.015) {
  const d = inset(y), hx = HX - d, hz = HZ - d, r = Math.max(0.05, RC - d * 0.6)
  const S = sides.find((s) => s.tag === tag)
  const k = sides.indexOf(S)
  const ax = S.a[0] * hx, az = S.a[1] * hz, bx = S.b[0] * hx, bz = S.b[1] * hz
  const dx = Math.sign(bx - ax), dz = Math.sign(bz - az)
  const sx = ax + dx * r, sz = az + dz * r, ex = bx - dx * r, ez = bz - dz * r
  const n = k === 0 ? [1, 0] : k === 1 ? [0, 1] : k === 2 ? [-1, 0] : [0, -1]
  return [sx + (ex - sx) * f + n[0] * out, y, sz + (ez - sz) * f + n[1] * out]
}
const yGlass0 = Y0 + H * (T_SILL + T_BAND), yGlass1 = (Y_ROOF_BAND ?? Y_GLASS_TOP) - 0.01
/** A frame bar following the bulging face from y0 to y1 at fraction f. */
function mullion(tag, f, y0, y1, w = 0.07, m = M.frame) {
  const N = 6
  for (let i = 0; i < N; i++) beam(m, surf(tag, f, y0 + (y1 - y0) * i / N), surf(tag, f, y0 + (y1 - y0) * (i + 1) / N), w, 0.04)
}
function rail(tag, f0, f1, y, w = 0.05, m = M.frame) {
  const N = 5
  for (let i = 0; i < N; i++) beam(m, surf(tag, f0 + (f1 - f0) * i / N, y), surf(tag, f0 + (f1 - f0) * (i + 1) / N, y), w, 0.04)
}
// Lettered faces (front/back): two slim mullions and the hopper-window rail.
for (const tag of ['front', 'back']) {
  for (const f of CFG.endMullions) mullion(tag, f, yGlass0, yGlass1, 0.055)
  if (CFG.tiltRail) rail(tag, 0, 1, yGlass0 + CFG.tiltRail, 0.04)
}
// Door faces (left/right): a two-leaf sliding door with frames, a rubber seal and a handle bar.
for (const tag of ['left', 'right']) {
  const [f0, f1] = CFG.door, yD0 = Y0 + 0.36 * H / 2.75, yD1 = Math.min(yGlass1, yGlass0 + CFG.doorTop)
  mullion(tag, f0, yD0, yD1, 0.08); mullion(tag, f1, yD0, yD1, 0.08); mullion(tag, 0.5, yD0, yD1, 0.05, M.rubber)
  rail(tag, f0, f1, yD1, 0.08); rail(tag, f0, f1, yD0, 0.06)
  rail(tag, f0 + 0.03, f1 - 0.03, yGlass0 + 0.4, 0.03, M.trim) // grab bar on the door glass
  for (const f of [0.1, 0.9]) mullion(tag, f, yGlass0, yGlass1, 0.05)
}
// Lower body: two thin ventilation slots on each lettered face, like the photos.
if (CFG.vents) for (const tag of ['front', 'back']) for (const y of [Y0 + 0.28, Y0 + 0.36]) rail(tag, 0.18, 0.82, y, 0.025, M.dark)
// Eiger Express: "Eiger + Express" with the Jungfrau badges below the sill band on both lettered
// faces, and smaller on the doors (cabin photos). A decal 2 cm off the body, following its bulge.
if (CFG.logo) {
  const ASPECT = 1760 / 256
  const decal = (tag, yc, h, straight) => {
    const w = h * ASPECT, fw = w / straight, f0 = 0.5 - fw / 2, NU = 12, NV = 2
    const y0 = yc - h / 2
    for (let i = 0; i < NU; i++) for (let j = 0; j < NV; j++) {
      const fa = f0 + (fw * i) / NU, fb = f0 + (fw * (i + 1)) / NU, ya = y0 + (h * j) / NV, yb = y0 + (h * (j + 1)) / NV
      const P = (ff, yy) => surf(tag, ff, yy, 0.02)
      // Seen from outside the face, f runs right to left, so the image's u is 1 − (f − f0) / fw.
      const U = (ff) => 1 - (ff - f0) / fw, Vv = (yy) => 1 - (yy - y0) / h
      const a = P(fa, ya), b = P(fb, ya), c = P(fb, yb), d = P(fa, yb)
      const n = nrmz(crs(sub(c, a), sub(b, a))) // outward (f runs counter-clockwise seen from above)
      const ids = [[a, fa, ya], [b, fb, ya], [c, fb, yb], [d, fa, yb]].map(([p, ff, yy]) => vtx(M.decal, p, n, [U(ff), Vv(yy)]))
      prims[M.decal].idx.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3])
    }
  }
  const rIn = Math.max(0.05, RC - inset(Y0 + 0.66) * 0.6), d0 = inset(Y0 + 0.66)
  for (const tag of ['front', 'back']) decal(tag, Y0 + 0.66, 0.3, 2 * (HZ - d0 - rIn))
  for (const tag of ['left', 'right']) decal(tag, Y0 + 0.7, 0.17, 2 * (HX - d0 - rIn))
  // Underside: a grid of round studs (photo), as small dark-grey blocks.
  const yb = Y0 - 0.012
  for (let x = -HX + 0.45; x <= HX - 0.44; x += 0.42) for (let z = -HZ + 0.45; z <= HZ - 0.44; z += 0.42) box(M.frame, [x, yb, z], [0.09, 0.025, 0.09])
}
// First cabins: ski racks on the outside of both end faces (two uprights, three cross bars).
if (CFG.skiRacks) for (const tag of ['front', 'back']) {
  const y0 = Y0 + 0.3, y1 = yGlass0 + 0.75
  for (const f of [0.12, 0.88]) beam(M.trim, surf(tag, f, y0, 0.16), surf(tag, f, y1, 0.16), 0.04)
  for (const y of [y0 + 0.05, y0 + 0.5, y1 - 0.05]) beam(M.trim, surf(tag, 0.1, y, 0.16), surf(tag, 0.9, y, 0.16), 0.035)
  for (const f of [0.12, 0.88]) for (const y of [y0 + 0.1, y1 - 0.1]) beam(M.trim, surf(tag, f, y, 0.0), surf(tag, f, y, 0.16), 0.03) // brackets
}

// ── Roof equipment ──────────────────────────────────────────────────────────────────────────
const S = HX / 1.6 // size relative to the 3S cabin
box(M.frame, [0, YT + 0.06, 0], [0.9 * S, 0.1, 0.6 * S]) // hanger mount plate
box(M.galv, [0.9 * S, YT + 0.1, -1.05 * HZ / 1.7], [0.32 * S, 0.18 * S, 0.22 * S]) // equipment box near a roof corner
if (TYPE === '3s') box(M.galv, [-0.9, YT + 0.08, 1.05], [0.26, 0.14, 0.2])

// ── Swan-neck hanger: flat steel, 0.34 m wide (along X), curving sideways (Z) ───────────────
{
  // Cubic Bézier in (z, y) from the carriage down to the roof mount.
  const P = CFG.track
    ? [[0, -0.72], [0.55, -1.7], [0.75, -3.2], [-0.05, -HANG + 0.1]]
    : [[0, -0.42], [0.4, -0.75], [0.55, -HANG + 0.55], [0, -HANG + 0.08]] // monocable: short swan neck from the grip
  const bez = (t) => { const u = 1 - t; return [0, 1].map((k) => u * u * u * P[0][k] + 3 * u * u * t * P[1][k] + 3 * u * t * t * P[2][k] + t * t * t * P[3][k]) }
  const N = 18, W = CFG.track ? 0.34 : 0.2, TH = CFG.track ? 0.11 : 0.08
  const pts = Array.from({ length: N + 1 }, (_, i) => bez(i / N))
  for (let i = 0; i < N; i++) {
    const [z0, y0] = pts[i], [z1, y1] = pts[i + 1]
    beam(M.steel, [0, y0, z0], [0, y1, z1], TH, W)
  }
  // Slight flare where it meets the roof and the carriage.
  box(M.steel, [0, YT + 0.12, -0.05], [0.5 * S, 0.16, 0.3 * S])
}

// ── Carriage on the two track ropes, with the haul-rope grip ────────────────────────────────
if (CFG.track) {
  const G = 0.3 // half the spacing of the two track ropes of one direction (≈ 0.6 m)
  box(M.galv, [0, -0.5, 0], [2.3, 0.32, 0.5]) // main beam
  box(M.galv, [0, -0.72, 0], [0.7, 0.22, 0.42]) // pivot to the hanger
  for (const s of [-1, 1]) {
    box(M.galv, [0, -0.18, s * G], [2.2, 0.16, 0.09]) // side plates
    for (const x of [-0.95, -0.32, 0.32, 0.95]) wheel(M.rubber, [x, 0.2, s * G], 0.2, 0.07, 14) // running wheels on top of the rope
    for (const x of [-0.6, 0.6]) beam(M.galv, [x, -0.4, s * 0.12], [x, -0.12, s * G], 0.08) // struts
  }
  box(M.steel, [0, -0.32, 0], [0.55, 0.18, 0.2]) // haul-rope grip (between the track ropes)
} else {
  // Detachable grip on the single haul rope: jaws round the rope, the grip body below, and the
  // small wheels that carry the cabin on the station rails.
  box(M.steel, [0, -0.02, 0], [0.42, 0.12, 0.16]) // jaws
  box(M.galv, [0, -0.22, 0], [0.95, 0.2, 0.26]) // grip body
  box(M.galv, [0, -0.36, 0], [0.3, 0.12, 0.2]) // pivot
  for (const z of [-0.2, 0.2]) for (const x of [-0.35, 0.35]) wheel(M.rubber, [x, -0.14, z], 0.08, 0.05, 12)
}

// ── Inside (Stage 3), seen through the glass ────────────────────────────────────────────────
// Photo 24: individual black seats with orange accents along both long walls (the lettered faces),
// a back-to-back row in the middle, a dark floor with ski slots, grab poles by the doors, a light
// strip around the ceiling and two info screens. 8 + 8 wall seats and 5 + 5 centre seats = 26.
{
  const FLOOR = Y0 + 0.24, CEIL = YT - 0.08
  const IX = HX - 0.16, IZ = HZ - 0.16 // inner half-sizes
  box(M.dark, [0, FLOOR - 0.03, 0], [2 * IX, 0.06, 2 * IZ]) // floor
  box(M.lining, [0, CEIL + 0.02, 0], [2 * (IX - 0.25), 0.04, 2 * (IZ - 0.25)]) // ceiling panel
  // Indirect light strip around the ceiling panel.
  for (const sx of [-1, 1]) box(M.light, [sx * (IX - 0.27), CEIL, 0], [0.05, 0.03, 2 * (IZ - 0.3)])
  for (const sz of [-1, 1]) box(M.light, [0, CEIL, sz * (IZ - 0.27)], [2 * (IX - 0.3), 0.03, 0.05])
  // Info screens on the ceiling, one facing each way.
  if (CFG.screens) for (const sx of [-1, 1]) {
    box(M.lining, [sx * 0.25, CEIL - 0.12, 0], [0.06, 0.32, 0.55])
    box(M.screen, [sx * 0.285, CEIL - 0.12, 0], [0.012, 0.26, 0.48])
  }
  /** A run of `n` seats along Z at x = xc, backs towards `back` (±1 in X), from z0 to z1. */
  const seats = (xc, back, z0, z1, n) => {
    const SH = 0.44, SD = 0.46, BH = 0.52 // seat height, depth, backrest height
    const w = (z1 - z0) / n
    for (let i = 0; i < n; i++) {
      const zc = z0 + w * (i + 0.5), sw = w - 0.04
      box(M.seat, [xc, FLOOR + SH - 0.07, zc], [SD, 0.14, sw]) // cushion
      box(M.accent, [xc - back * (SD / 2 - 0.02), FLOOR + SH - 0.08, zc], [0.04, 0.1, sw * 0.9]) // orange front edge
      box(M.seat, [xc + back * (SD / 2 - 0.05), FLOOR + SH + BH / 2, zc], [0.1, BH, sw]) // backrest
      box(M.accent, [xc + back * (SD / 2 - 0.105), FLOOR + SH + BH * 0.55, zc + sw * 0.32], [0.015, BH * 0.7, 0.05]) // orange flash
    }
    // Plinth under the run, and the ski slots in the floor in front of each seat.
    box(M.dark, [xc + back * 0.05, FLOOR + (SH - 0.14) / 2, (z0 + z1) / 2], [SD - 0.12, SH - 0.14, z1 - z0])
    for (let i = 0; i < n; i++) box(M.rubber, [xc - back * (SD / 2 + 0.16), FLOOR + 0.003, z0 + w * (i + 0.5)], [0.05, 0.01, 0.3])
  }
  const WX = IX - 0.25 // wall-row seat centre
  seats(WX, 1, -IZ + 0.1, IZ - 0.1, CFG.wallSeats)
  seats(-WX, -1, -IZ + 0.1, IZ - 0.1, CFG.wallSeats)
  if (CFG.centreSeats) {
    seats(0.25, -1, -1.15, 1.15, CFG.centreSeats) // centre row: two runs back to back
    seats(-0.25, 1, -1.15, 1.15, CFG.centreSeats)
  }
  // Grab poles at the ends of the centre row, by the doors, with a T handle (photo 24).
  if (CFG.poles) for (const sz of [-1, 1]) {
    beam(M.trim, [0, FLOOR, sz * 1.3], [0, CEIL, sz * 1.3], 0.045)
    beam(M.trim, [-0.22, FLOOR + 1.55, sz * 1.3], [0.22, FLOOR + 1.55, sz * 1.3], 0.035)
  }
}

// ── Write the GLB ───────────────────────────────────────────────────────────────────────────
function writeGlb(file) {
  const chunks = [], views = [], accessors = [], gltfPrims = []
  let offset = 0
  const add = (arr, target) => {
    const buf = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength)
    views.push({ buffer: 0, byteOffset: offset, byteLength: buf.length, target })
    chunks.push(buf, Buffer.alloc((4 - (buf.length % 4)) % 4)); offset += buf.length + ((4 - (buf.length % 4)) % 4)
    return views.length - 1
  }
  let tris = 0
  prims.forEach((P, m) => {
    if (!P.idx.length) return
    // Make every triangle face the way its vertex normals point (wheels are built either way).
    for (let t = 0; t < P.idx.length; t += 3) {
      const [a, b, c] = [P.idx[t], P.idx[t + 1], P.idx[t + 2]]
      const pa = P.pos.slice(a * 3, a * 3 + 3), n = crs(sub(P.pos.slice(b * 3, b * 3 + 3), pa), sub(P.pos.slice(c * 3, c * 3 + 3), pa))
      const vn = [0, 1, 2].map((k) => P.nrm[a * 3 + k] + P.nrm[b * 3 + k] + P.nrm[c * 3 + k])
      if (n[0] * vn[0] + n[1] * vn[1] + n[2] * vn[2] < 0) { P.idx[t + 1] = c; P.idx[t + 2] = b }
    }
    const pos = new Float32Array(P.pos), nrm = new Float32Array(P.nrm)
    const idx = P.pos.length / 3 < 65536 ? new Uint16Array(P.idx) : new Uint32Array(P.idx)
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], pos[i + k]); max[k] = Math.max(max[k], pos[i + k]) }
    const a0 = accessors.length
    accessors.push({ bufferView: add(pos, 34962), componentType: 5126, count: pos.length / 3, type: 'VEC3', min, max })
    accessors.push({ bufferView: add(nrm, 34962), componentType: 5126, count: nrm.length / 3, type: 'VEC3' })
    accessors.push({ bufferView: add(idx, 34963), componentType: idx instanceof Uint16Array ? 5123 : 5125, count: idx.length, type: 'SCALAR' })
    const attributes = { POSITION: a0, NORMAL: a0 + 1 }
    if (MATERIALS[m].tex !== undefined) {
      attributes.TEXCOORD_0 = accessors.length
      accessors.push({ bufferView: add(new Float32Array(P.uv), 34962), componentType: 5126, count: P.uv.length / 2, type: 'VEC2' })
    }
    gltfPrims.push({ attributes, indices: a0 + 2, material: m })
    tris += idx.length / 3
  })
  const gltf = {
    asset: { version: '2.0', generator: 'firn build-atria' },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'atria' }],
    meshes: [{ primitives: gltfPrims }],
    materials: MATERIALS.map((m) => ({
      name: m.name,
      pbrMetallicRoughness: { baseColorFactor: [...m.color, m.alpha ?? 1], metallicFactor: m.metal, roughnessFactor: m.rough, ...(m.tex !== undefined ? { baseColorTexture: { index: m.tex } } : {}) },
      ...(m.alpha ? { alphaMode: 'BLEND' } : {}),
      ...(m.mask ? { alphaMode: 'MASK', alphaCutoff: 0.5 } : {}),
      ...(m.emissive ? { emissiveFactor: m.emissive } : {}),
      ...(m.double ? { doubleSided: true } : {}),
    })),
    accessors, bufferViews: views, buffers: [{ byteLength: offset }],
  }
  if (TEXTURES.length) {
    gltf.images = TEXTURES.map((b) => ({ bufferView: add(b, undefined), mimeType: 'image/png' }))
    gltf.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }]
    gltf.textures = TEXTURES.map((_, k) => ({ sampler: 0, source: k }))
    gltf.buffers[0].byteLength = offset
  }
  let json = Buffer.from(JSON.stringify(gltf)); json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)])
  const bin = Buffer.concat(chunks)
  const head = Buffer.alloc(12); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8)
  const ch = (b, t) => { const h = Buffer.alloc(8); h.writeUInt32LE(b.length, 0); h.writeUInt32LE(t, 4); return Buffer.concat([h, b]) }
  fs.writeFileSync(file, Buffer.concat([head, ch(json, 0x4e4f534a), ch(bin, 0x004e4942)]))
  return tris
}
const TEXTURES = MATERIALS.some((m) => m.tex !== undefined && prims[M[m.name]].idx.length) ? [(await eigerExpressDecal()).png] : []
const file = path.join(OUT, CFG.file)
const tris = writeGlb(file)
console.log(`${CFG.file} ${tris} triangles, ${(fs.statSync(file).size / 1024).toFixed(0)} KB`)
