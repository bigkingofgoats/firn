// The Terminal block's surroundings (Stage 5): roads with kerbs and markings, the railway and
// station platform, the Schwarze Lütschine's water, riverside railings, street lamps and winter
// snow banks. Called from build-model.mjs with its geometry helpers.
//
// Heights come from data/terminal/ground.json: the map's own terrain, sampled on a 1 m grid in the
// browser, so everything sits exactly on the ground the map draws (builder heights = map heights).
// Lines come from swissTLM3D (roads, railway, river) and the aerial photo (forecourt edge, river wall).
// Widths, spacings and heights not in any dataset are estimates.
// The ground pass adds what swissTLM3D lacks, traced on swisstopo's aerial photo: the river's water
// edges and rocky banks (trace-river.mjs → river.json), and paved areas, car-park bays, painted
// lines, zebra crossings and the garage entrance (trace-ground.mjs → ground-features.json).
import fs from 'node:fs'

const G = JSON.parse(fs.readFileSync('data/terminal/ground.json'))
/** Map ground height (m) at an LV95 point, bilinear on the sampled grid. */
export function ground(e, n) {
  const x = Math.min(Math.max((e - G.e0) / G.step, 0), G.w - 1.001)
  const y = Math.min(Math.max((n - G.n0) / G.step, 0), G.h - 1.001)
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j
  const Z = (a, b) => G.z[b * G.w + a]
  return Z(i, j) * (1 - fx) * (1 - fy) + Z(i + 1, j) * fx * (1 - fy) + Z(i, j + 1) * (1 - fx) * fy + Z(i + 1, j + 1) * fx * fy
}

// Block covered (LV95): the sampled grid, less a margin.
const BOX = { e0: G.e0 + 4, n0: G.n0 + 4, e1: G.e0 + G.w - 5, n1: G.n0 + G.h - 5 }
const inBox = ([e, n]) => e > BOX.e0 && e < BOX.e1 && n > BOX.n0 && n < BOX.n1

const readLines = (file) => {
  const j = JSON.parse(fs.readFileSync(`data/terminal/${file}`))
  const seen = new Set()
  const out = []
  for (const r of j.results ?? j.features) {
    const c = r.geometry.paths ?? r.geometry.coordinates
    for (const L of Array.isArray(c[0][0]) ? c : [c]) {
      const key = JSON.stringify(L.slice(0, 2))
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ props: r.properties ?? r.attributes, pts: L.map((p) => [p[0], p[1]]) })
    }
  }
  return out
}

/** Splits a polyline into pieces inside the block, densified to at most `step` m. */
function clipDense(pts, step = 2) {
  const pieces = []
  let cur = []
  for (let i = 0; i < pts.length - 1; i++) {
    const [a, b] = [pts[i], pts[i + 1]]
    const L = Math.hypot(b[0] - a[0], b[1] - a[1])
    const k = Math.max(1, Math.ceil(L / step))
    for (let s = i === 0 ? 0 : 1; s <= k; s++) {
      const p = [a[0] + ((b[0] - a[0]) * s) / k, a[1] + ((b[1] - a[1]) * s) / k]
      if (inBox(p)) cur.push(p)
      else if (cur.length) { if (cur.length > 1) pieces.push(cur); cur = [] }
    }
  }
  if (cur.length > 1) pieces.push(cur)
  return pieces
}

/** Unit normals (to the left) at each vertex of a polyline. */
function normals(pts) {
  return pts.map((_, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)]
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1
    return [-dy / l, dx / l]
  })
}
const off = (p, nrm, d) => [p[0] + nrm[0] * d, p[1] + nrm[1] * d]
const lengths = (pts) => { const s = [0]; for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); return s }
/** Point and normal at distance d along a polyline. */
function at(pts, s, d) {
  let i = 0
  while (i < pts.length - 2 && s[i + 1] < d) i++
  const t = Math.min(1, Math.max(0, (d - s[i]) / (s[i + 1] - s[i] || 1)))
  const a = pts[i], b = pts[i + 1]
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], t: [(b[0] - a[0]) / l, (b[1] - a[1]) / l], n: [-(b[1] - a[1]) / l, (b[0] - a[0]) / l] }
}

const GF = JSON.parse(fs.readFileSync('data/terminal/ground-features.json'))
const RIVER = JSON.parse(fs.readFileSync('data/terminal/river.json'))
/** Even-odd point-in-polygon. */
const inPoly = (poly, [e, n]) => {
  let c = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++)
    if ((poly[i][1] > n) !== (poly[j][1] > n) && e < ((poly[j][0] - poly[i][0]) * (n - poly[i][1])) / (poly[j][1] - poly[i][1]) + poly[i][0]) c = !c
  return c
}
const inPaved = (p) => GF.paved.some((poly) => inPoly(poly, p))
/** Ear-clipping triangulation of a simple polygon (LV95 points); returns index triples. */
function earcut(poly) {
  const area = poly.reduce((a, p, i) => { const q = poly[(i + 1) % poly.length]; return a + p[0] * q[1] - q[0] * p[1] }, 0)
  const idx = poly.map((_, i) => i)
  if (area < 0) idx.reverse()
  const out = []
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  let guard = 0
  while (idx.length > 3 && guard++ < 10000) {
    let cut = false
    for (let k = 0; k < idx.length; k++) {
      const [ia, ib, ic] = [idx[(k + idx.length - 1) % idx.length], idx[k], idx[(k + 1) % idx.length]]
      const [a, b, c] = [poly[ia], poly[ib], poly[ic]]
      if (cross(a, b, c) <= 0) continue
      const inside = idx.some((j) => j !== ia && j !== ib && j !== ic && cross(a, b, poly[j]) > 0 && cross(b, c, poly[j]) > 0 && cross(c, a, poly[j]) > 0)
      if (inside) continue
      out.push([ia, ib, ic]); idx.splice(k, 1); cut = true; break
    }
    if (!cut) break
  }
  if (idx.length === 3) out.push(idx)
  return out
}
/** Splits a triangle until no edge is longer than `max` m. */
function subdivide([a, b, c], max, out) {
  const d = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1])
  const L = [d(a, b), d(b, c), d(c, a)], m = Math.max(...L)
  if (m <= max) { out.push([a, b, c]); return }
  const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
  if (m === L[0]) { const x = mid(a, b); subdivide([a, x, c], max, out); subdivide([x, b, c], max, out) }
  else if (m === L[1]) { const x = mid(b, c); subdivide([a, b, x], max, out); subdivide([a, x, c], max, out) }
  else { const x = mid(c, a); subdivide([a, b, x], max, out); subdivide([x, b, c], max, out) }
}

export function buildSurroundings({ tri, triUv, box, beam, local, M, setFar, foamAt, footprints }) {
  const L = (e, n, z) => local([e, n, z])
  /** A band between offsets d0 and d1 along a polyline, lifted h above the ground (or at zFn). */
  function band(mat, pts, d0, d1, h, zFn) {
    const nr = normals(pts)
    for (let i = 0; i < pts.length - 1; i++) {
      const q = [[i, d0], [i, d1], [i + 1, d1], [i + 1, d0]].map(([k, d]) => {
        const p = off(pts[k], nr[k], d)
        return L(p[0], p[1], zFn ? zFn(k, d) : ground(p[0], p[1]) + h)
      })
      tri(mat, q[0], q[2], q[1]); tri(mat, q[0], q[3], q[2])
    }
  }
  /** A raised strip (kerb, wall) along a polyline between offsets d0, d1: top at ground + h. */
  function strip(mat, pts, d0, d1, h, base = -0.3) {
    const nr = normals(pts)
    for (let i = 0; i < pts.length - 1; i++) {
      const c = (k, d, top) => { const p = off(pts[k], nr[k], d); return L(p[0], p[1], ground(p[0], p[1]) + (top ? h : base)) }
      box(mat, [c(i, d0, 0), c(i, d1, 0), c(i + 1, d1, 0), c(i + 1, d0, 0), c(i, d0, 1), c(i, d1, 1), c(i + 1, d1, 1), c(i + 1, d0, 1)])
    }
  }

  /** A polygon draped on the ground, h above it (triangles of at most 2 m). */
  function drape(mat, poly, h) {
    for (const [i, j, k] of earcut(poly)) {
      const parts = []
      subdivide([poly[i], poly[j], poly[k]], 2, parts)
      for (const t of parts) {
        const v = t.map(([e, n]) => L(e, n, ground(e, n) + h))
        tri(mat, v[0], v[2], v[1])
      }
    }
  }
  /** A painted line along a polyline, `w` m wide, solid or dashed [on, off]. */
  function paint(mat, pts, w, dash, h = 0.19) {
    const dense = []
    for (let i = 0; i < pts.length - 1; i++) {
      const [a, b] = [pts[i], pts[i + 1]], Lg = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.max(1, Math.ceil(Lg / 0.5))
      for (let s = i === 0 ? 0 : 1; s <= k; s++) dense.push([a[0] + ((b[0] - a[0]) * s) / k, a[1] + ((b[1] - a[1]) * s) / k])
    }
    const s = lengths(dense), total = s[s.length - 1]
    const runs = dash ? [] : [[0, total]]
    if (dash) for (let d = 0; d < total; d += dash[0] + dash[1]) runs.push([d, Math.min(total, d + dash[0])])
    for (const [d0, d1] of runs) {
      for (let d = d0; d < d1 - 1e-3; d += 0.5) {
        const a = at(dense, s, d), b = at(dense, s, Math.min(d1, d + 0.5))
        const q = [off(a.p, a.n, -w / 2), off(a.p, a.n, w / 2), off(b.p, b.n, w / 2), off(b.p, b.n, -w / 2)].map(([e, n]) => L(e, n, ground(e, n) + h))
        tri(mat, q[0], q[2], q[1]); tri(mat, q[0], q[3], q[2])
      }
    }
  }

  // ── Paved areas, car parks and their markings (aerial photo) ──────────────────────────────────
  for (const poly of GF.paved) drape(M.asphalt, poly, 0.14)
  setFar(false)
  for (const l of GF.lines) paint(l.c === 'yellow' ? M.yellowMarking : M.marking, l.p, l.w, l.dash)
  // Lane arrows: a 0.15 m shaft and a 0.6 m head, pointing from base to tip.
  for (const [base, tip] of GF.arrows) {
    const d = [tip[0] - base[0], tip[1] - base[1]], Lg = Math.hypot(...d), t = [d[0] / Lg, d[1] / Lg], n = [-t[1], t[0]]
    const P = (u, v) => { const e = base[0] + t[0] * u + n[0] * v, nn = base[1] + t[1] * u + n[1] * v; return L(e, nn, ground(e, nn) + 0.19) }
    const sh = Lg - 1.2
    tri(M.marking, P(0, -0.08), P(sh, 0.08), P(sh, -0.08)); tri(M.marking, P(0, -0.08), P(0, 0.08), P(sh, 0.08))
    tri(M.marking, P(sh, -0.35), P(Lg, 0), P(sh, 0.35))
  }
  // Zebra crossings: 0.5 m yellow bars, 0.5 m apart, `len` m long along the road.
  for (const { ab: [a, b], len } of GF.zebras) {
    const d = [b[0] - a[0], b[1] - a[1]], Lg = Math.hypot(...d), t = [d[0] / Lg, d[1] / Lg], n = [-t[1], t[0]]
    for (let u = 0.25; u + 0.5 <= Lg; u += 1) {
      const P = (uu, v) => { const e = a[0] + t[0] * uu + n[0] * v, nn = a[1] + t[1] * uu + n[1] * v; return L(e, nn, ground(e, nn) + 0.19) }
      tri(M.yellowMarking, P(u, -len / 2), P(u + 0.5, len / 2), P(u + 0.5, -len / 2)); tri(M.yellowMarking, P(u, -len / 2), P(u, len / 2), P(u + 0.5, len / 2))
    }
  }
  // Garage entrance (photo m6, aerial photo): two bays under the first deck at the street side's
  // east end, 24 m wide and 3.5 m high, a concrete column between them and two more inside, a ticket
  // column and a red-and-white barrier per lane. Garage frame: u east along it, v north from its
  // middle (plan.parkingGarage.roof); the street face is at v = 27.2. Depth of 14.5 m: estimate.
  {
    const GC = [2644592.4, 1163799], GU = [0.8821, -0.471], GV = [0.471, 0.8821]
    const at = (u, v) => [GC[0] + GU[0] * u + GV[0] * v, GC[1] + GU[1] * u + GV[1] * v]
    const P = (u, v, z) => { const [e, n] = at(u, v); return L(e, n, z) }
    const U0 = 41, U1 = 64.7, V0 = 27.2, VB = 12.7, TOP = 943.5
    const fl = (u, v) => ground(...at(u, v)) + 0.08 // floor: the ground (the map's terrain is cut out here)
    const bx = (mat, u0, u1, v0, v1, z0, z1) => box(mat, [P(u0, v0, z0), P(u1, v0, z0), P(u1, v1, z0), P(u0, v1, z0), P(u0, v0, z1), P(u1, v0, z1), P(u1, v1, z1), P(u0, v1, z1)])
    const quad = (mat, a, b, c, d) => { tri(mat, a, b, c); tri(mat, a, c, d) }
    for (let u = U0; u < U1 - 1e-6; u += 1) for (let v = VB; v < V0 + 0.6 - 1e-6; v += 1) {
      const u1 = Math.min(U1, u + 1), v1 = Math.min(V0 + 0.6, v + 1)
      quad(M.asphalt, P(u, v, fl(u, v)), P(u1, v, fl(u1, v)), P(u1, v1, fl(u1, v1)), P(u, v1, fl(u, v1)))
    }
    quad(M.interior, P(U0, VB, TOP), P(U1, VB, TOP), P(U1, V0, TOP), P(U0, V0, TOP))
    const zb = Math.min(fl(U0, VB), fl(U1, VB)) - 0.2
    quad(M.shadow, P(U0, VB, zb), P(U1, VB, zb), P(U1, VB, TOP), P(U0, VB, TOP))
    for (const u of [U0, U1]) quad(M.concrete, P(u, VB, zb), P(u, V0, zb), P(u, V0, TOP), P(u, VB, TOP))
    bx(M.concrete, U0, U1, V0 - 0.25, V0 + 0.15, TOP - 0.6, TOP + 0.05) // lintel
    for (const [u, v] of [[52.85, 26.7], [46.9, 19.4], [58.8, 19.4]]) bx(M.concrete, u - 0.25, u + 0.25, v - 0.25, v + 0.25, fl(u, v) - 0.2, TOP)
    setFar(false)
    // Lanes: in (east bay) and out (west bay); island, ticket column and barrier on the lane's left.
    for (const [uc, dir] of [[46.9, 1], [58.8, -1]]) {
      const z = fl(uc, 24)
      bx(M.concrete, uc - 0.45, uc + 0.45, 22.6, 25.6, z - 0.1, z + 0.15)
      bx(M.machine, uc - 0.2, uc + 0.2, 24.9, 25.3, z + 0.15, z + 1.45)
      bx(M.light, uc - 0.16, uc + 0.16, 25.31, 25.33, z + 1.0, z + 1.3) // ticket screen
      bx(M.fascia, uc - 0.17, uc + 0.17, 23.3, 23.65, z + 0.15, z + 1.15)
      for (let k = 0; k < 8; k++) {
        const a = uc + dir * (0.2 + k * 0.6), b = a + dir * 0.6
        bx(k % 2 ? M.marking : M.barrierRed, Math.min(a, b), Math.max(a, b), 23.43, 23.52, z + 0.98, z + 1.07)
      }
    }
    // Yellow height-limit bar across the opening, and ceiling lights.
    bx(M.yellowMarking, U0 + 0.3, U1 - 0.3, V0 + 0.2, V0 + 0.3, TOP - 0.95, TOP - 0.8)
    for (let u = U0 + 3; u < U1 - 1; u += 6) for (const v of [16, 22])
      quad(M.light, P(u - 1.2, v - 0.1, TOP - 0.02), P(u + 1.2, v - 0.1, TOP - 0.02), P(u + 1.2, v + 0.1, TOP - 0.02), P(u - 1.2, v + 0.1, TOP - 0.02))
    // Lane arrows painted inside, pointing in (east bay) and out (west bay).
    for (const [uc, dir] of [[58.8 + 2.6, -1], [46.9 - 2.6, 1]]) {
      const v0 = dir < 0 ? 26 : 16, v1 = dir < 0 ? 16 : 26, sgn = Math.sign(v1 - v0)
      const z = (v) => fl(uc, v) + 0.015
      quad(M.marking, P(uc - 0.08, v0, z(v0)), P(uc + 0.08, v0, z(v0)), P(uc + 0.08, v1 - sgn * 1.2, z(v1)), P(uc - 0.08, v1 - sgn * 1.2, z(v1)))
      tri(M.marking, P(uc - 0.35, v1 - sgn * 1.2, z(v1)), P(uc + 0.35, v1 - sgn * 1.2, z(v1)), P(uc, v1, z(v1)))
    }
  }
  setFar(true)

  // ── Roads (swissTLM3D: objektart 9 = 8 m road, 10 = 6 m, 11 = 4 m, 15/16 = paths) ──────────
  const WIDTH = { 9: 7, 10: 5.5, 11: 4, 15: 1.8, 16: 1.6 }
  const roads = readLines('tlm-ch.swisstopo.swisstlm3d-strassen.json')
  const lampSpots = [], clearSegs = [] // [a, b, half-width] where the snow layer stays off
  for (const r of roads) {
    const w = WIDTH[r.props.objektart]
    if (!w) continue
    const path = r.props.objektart >= 15
    for (const pts of clipDense(r.pts, 2)) {
      for (let i = 0; i < pts.length - 1; i++) clearSegs.push([pts[i], pts[i + 1], w / 2 + (path ? 0.15 : 0.25), path ? 0 : 1])
      if (path) { band(M.path, pts, -w / 2, w / 2, 0.1); continue }
      // Asphalt just above the map's own (painted) road, kerbs either side, a snow bank in winter.
      const lift = r.props.objektart === 9 ? 0.16 : 0.15
      band(M.asphalt, pts, -w / 2, w / 2, lift)
      setFar(false)
      // Kerbs 12 cm wide, 10 cm above the asphalt; none (and no snow banks) inside a traced paved
      // area, where swissTLM3D's centre line is not the road's real middle.
      const nrK = normals(pts)
      for (let i = 0; i < pts.length - 1; i++) {
        const seg = [pts[i], pts[i + 1]]
        for (const sd of [1, -1]) {
          const mid = off([(seg[0][0] + seg[1][0]) / 2, (seg[0][1] + seg[1][1]) / 2], nrK[i], sd * (w / 2 + 0.06))
          if (inPaved(mid)) continue
          strip(M.concrete, seg, sd > 0 ? w / 2 : -w / 2 - 0.12, sd > 0 ? w / 2 + 0.12 : -w / 2, lift + 0.1)
          strip(M.snowBank, seg, sd > 0 ? w / 2 + 0.2 : -w / 2 - 1.25, sd > 0 ? w / 2 + 1.25 : -w / 2 - 0.2, 0.55)
        }
      }
      // Dashed centre line on two-lane roads: 3 m dash, 6 m gap.
      const s = lengths(pts)
      if (r.props.objektart === 9 || r.props.objektart === 10) {
        for (let d = 2; d + 3 < s[s.length - 1]; d += 9) {
          const a = at(pts, s, d), b = at(pts, s, d + 3)
          if (inPaved(a.p) || inPaved(b.p)) continue
          const q = [off(a.p, a.n, -0.06), off(a.p, a.n, 0.06), off(b.p, b.n, 0.06), off(b.p, b.n, -0.06)].map(([e, n]) => L(e, n, ground(e, n) + lift + 0.015))
          tri(M.marking, q[0], q[2], q[1]); tri(M.marking, q[0], q[3], q[2])
        }
      }
      setFar(true)
      // Street lamps every 28 m on the left side.
      for (let d = 10; d < s[s.length - 1] - 4; d += 28) {
        const a = at(pts, s, d)
        lampSpots.push({ p: off(a.p, a.n, w / 2 + 0.9), arm: [-a.n[0], -a.n[1]] })
      }
    }
  }

  // ── Railway (swissTLM3D, metre gauge) and the Grindelwald Terminal platform ───────────────────
  const rails = readLines('tlm-ch.swisstopo.swisstlm3d-eisenbahnnetz.json')
  for (const r of rails) {
    for (const raw of clipDense(r.pts, 1.5)) {
      for (let i = 0; i < raw.length - 1; i++) clearSegs.push([raw[i], raw[i + 1], raw[i][0] > 2644225 && raw[i][0] < 2644375 ? 7.2 : 2.6, 0])
      // A smooth track bed: ground along the centre line, averaged over ±6 m.
      const s0 = lengths(raw)
      const zc = raw.map(([e, n]) => ground(e, n))
      const z = zc.map((_, i) => { let t = 0, c = 0; for (let k = 0; k < raw.length; k++) if (Math.abs(s0[k] - s0[i]) <= 6) { t += zc[k]; c++ } return t / c })
      const zAt = (k) => z[k]
      band(M.ballast, raw, -1.6, 1.6, 0, (k) => zAt(k) + 0.25)
      band(M.ballast, raw, 1.6, 2.4, 0, (k, d) => (d < 2 ? zAt(k) + 0.25 : Math.min(zAt(k) + 0.25, ground(...off(raw[k], normals(raw)[k], 2.4)) + 0.02)))
      band(M.ballast, raw, -2.4, -1.6, 0, (k, d) => (d > -2 ? zAt(k) + 0.25 : Math.min(zAt(k) + 0.25, ground(...off(raw[k], normals(raw)[k], -2.4)) + 0.02)))
      const s = s0
      const zLen = (d) => { let i = 0; while (i < s.length - 2 && s[i + 1] < d) i++; const t = (d - s[i]) / (s[i + 1] - s[i] || 1); return z[i] + (z[i + 1] - z[i]) * Math.min(1, Math.max(0, t)) }
      setFar(false)
      // Concrete sleepers every 0.65 m.
      for (let d = 0.3; d < s[s.length - 1]; d += 0.65) {
        const a = at(raw, s, d), zz = zLen(d) + 0.25
        const c = (u, v, h) => { const p = [a.p[0] + a.t[0] * u + a.n[0] * v, a.p[1] + a.t[1] * u + a.n[1] * v]; return L(p[0], p[1], zz + h) }
        box(M.concrete, [c(-0.12, -1, 0), c(0.12, -1, 0), c(0.12, 1, 0), c(-0.12, 1, 0), c(-0.12, -1, 0.14), c(0.12, -1, 0.14), c(0.12, 1, 0.14), c(-0.12, 1, 0.14)])
      }
      // Two rails, 1 m gauge.
      for (const side of [-0.53, 0.53]) {
        const nr = normals(raw)
        for (let i = 0; i < raw.length - 1; i++) {
          const p = off(raw[i], nr[i], side), q = off(raw[i + 1], nr[i + 1], side)
          beam(M.steel, L(p[0], p[1], z[i] + 0.25 + 0.14 + 0.07), L(q[0], q[1], z[i + 1] + 0.25 + 0.14 + 0.07), 0.08)
        }
      }
      setFar(true)
      // Platform and canopy on the Terminal (south) side, where the aerial photo shows the station
      // roof: LV95 east 2644230 to 2644370 (length from the photo; width and heights estimated).
      const nr = normals(raw)
      const sel = raw.map((p, i) => i).filter((i) => raw[i][0] > 2644230 && raw[i][0] < 2644370)
      if (sel.length > 2) {
        const pts = sel.map((i) => raw[i]), zs = sel.map((i) => z[i] + 0.25 + 0.14 + 0.07)
        // The track runs east-west; south is to the right of an eastward line (negative normal).
        const south = nr[sel[0]][1] > 0 ? -1 : 1
        const ps = pts.map((p, k) => ({ p, n: nr[sel[k]], z: zs[k] }))
        // Platform slab: edge 1.4 m from the track centre, 5 m wide, top 0.35 m above the rail.
        for (let k = 0; k < ps.length - 1; k++) {
          const c = (q, d, h) => { const pp = off(q.p, q.n, south * d); return L(pp[0], pp[1], h) }
          const A = ps[k], B = ps[k + 1]
          box(M.concrete, [c(A, 1.4, A.z - 0.6), c(A, 6.4, A.z - 0.6), c(B, 6.4, B.z - 0.6), c(B, 1.4, B.z - 0.6), c(A, 1.4, A.z + 0.35), c(A, 6.4, A.z + 0.35), c(B, 6.4, B.z + 0.35), c(B, 1.4, B.z + 0.35)])
          setFar(false)
          // White safety line.
          const q = [c(A, 1.75, A.z + 0.36), c(A, 1.9, A.z + 0.36), c(B, 1.9, B.z + 0.36), c(B, 1.75, B.z + 0.36)]
          tri(M.marking, q[0], q[1], q[2]); tri(M.marking, q[0], q[2], q[3])
          setFar(true)
          // Canopy: a thin roof 4.2 m over the platform, 7.5 m wide, reaching over the track.
          box(M.canopy, [c(A, -0.6, A.z + 4.2), c(A, 6.9, A.z + 4.2), c(B, 6.9, B.z + 4.2), c(B, -0.6, B.z + 4.2), c(A, -0.6, A.z + 4.45), c(A, 6.9, A.z + 4.45), c(B, 6.9, B.z + 4.45), c(B, -0.6, B.z + 4.45)])
        }
        // Columns every ~10 m down the middle of the platform, with a light under the roof.
        setFar(false)
        const s2 = lengths(pts)
        for (let d = 3; d < s2[s2.length - 1]; d += 10) {
          const a = at(pts, s2, d)
          const k = Math.min(ps.length - 1, Math.round((d / s2[s2.length - 1]) * (ps.length - 1)))
          const pp = off(a.p, a.n, south * 4.6)
          beam(M.steel, L(pp[0], pp[1], ps[k].z + 0.35), L(pp[0], pp[1], ps[k].z + 4.2), 0.25)
          const lp = off(a.p, a.n, south * 3.2)
          box(M.light, lightPanel(lp, a, ps[k].z + 4.15))
        }
      }
    }
  }
  function lightPanel(p, a, z) {
    const c = (u, v, h) => L(p[0] + a.t[0] * u + a.n[0] * v, p[1] + a.t[1] * u + a.n[1] * v, z + h)
    return [c(-0.6, -0.12, -0.06), c(0.6, -0.12, -0.06), c(0.6, 0.12, -0.06), c(-0.6, 0.12, -0.06), c(-0.6, -0.12, 0), c(0.6, -0.12, 0), c(0.6, 0.12, 0), c(-0.6, 0.12, 0)]
  }

  setFar(true)
  // ── Schwarze Lütschine: textured water between the traced edges, rapids, banks, boulders ──────
  const riverPoly = []
  {
    const R = RIVER
    const P = (i, d) => [R[i].p[0] + R[i].n[0] * d, R[i].p[1] + R[i].n[1] * d]
    // Water level per section: the map ground across the water's middle 60 %, plus 0.2 m; smoothed
    // over ±8 m and made to fall downstream (west) only.
    let z = R.map((o, i) => {
      const [d0, d1] = o.water, g = []
      for (let k = 0; k <= 8; k++) { const q = P(i, d0 + (d1 - d0) * (0.2 + 0.6 * k / 8)); g.push(ground(...q)) }
      g.sort((x, y) => x - y)
      return g[g.length >> 1] + 0.2
    })
    for (let pass = 0; pass < 3; pass++) z = z.map((_, i) => { let t = 0, c = 0; for (let k = i - 4; k <= i + 4; k++) if (z[k] !== undefined) { t += z[k]; c++ } return t / c })
    for (let i = R.length - 2; i >= 0; i--) z[i] = Math.min(z[i], z[i + 1]) // R runs west → east
    const S = (i) => i / (R.length - 1)
    // Water: 12 strips across, raised up to 0.22 m where the texture has white water (standing
    // waves over the rocks), reaching 0.5 m under the banks so no gap shows.
    const K = 12
    const wpt = (i, k) => {
      const d = R[i].water[0] - 0.5 + ((R[i].water[1] - R[i].water[0] + 1) * k) / K
      const edge = Math.min(k, K - k) / (K / 2)
      const [e, n] = P(i, d)
      // Never below the map's own river bed (rocks in it would show through), except under the banks.
      const g = ground(e, n) + 0.15, zz = g > z[i] && g < z[i] + 1.3 ? g : z[i]
      return { p: L(e, n, zz + 0.16 * foamAt(S(i), k / K) * Math.min(1, edge * 2)), uv: [S(i), k / K] }
    }
    for (let i = 0; i < R.length - 1; i++) for (let k = 0; k < K; k++) {
      const a = wpt(i, k), b = wpt(i, k + 1), c = wpt(i + 1, k + 1), d = wpt(i + 1, k)
      triUv(M.water, a.p, c.p, b.p, a.uv, c.uv, b.uv, null, null, null, true); triUv(M.water, a.p, d.p, c.p, a.uv, d.uv, c.uv, null, null, null, true)
    }
    // Banks: rock armour from the water's edge to the traced top of the bank (at least 1.2 m), in
    // four strips following the ground; a summer and a snow-covered texture (3 m per tile).
    const uvW = (e, n) => [(e - 2644000) / 3, (n - 1163000) / 3]
    for (const side of [0, 1]) {
      const sg = side ? 1 : -1
      const span = (j) => [R[j].water[side] - sg * 0.3, sg * Math.max(sg * R[j].bank[side], sg * R[j].water[side] + 1.2)]
      const bpt = (j, k) => {
        const [d0, d1] = span(j), [e, n] = P(j, d0 + ((d1 - d0) * k) / 4)
        return { p: L(e, n, k === 0 ? z[j] + 0.08 : Math.max(ground(e, n) + 0.14, z[j] + 0.08)), uv: uvW(e, n) }
      }
      for (let i = 0; i < R.length - 1; i++) for (let k = 0; k < 4; k++) {
        const a = bpt(i, k), b = bpt(i, k + 1), c = bpt(i + 1, k + 1), d = bpt(i + 1, k)
        for (const m of [M.riprap, M.riprapSnow]) { triUv(m, a.p, c.p, b.p, a.uv, c.uv, b.uv); triUv(m, a.p, d.p, c.p, a.uv, d.uv, c.uv) }
      }
    }
    for (let i = 0; i < R.length; i++) riverPoly.push(P(i, Math.min(R[i].bank[0], R[i].water[0] - 1.2) - 0.3))
    for (let i = R.length - 1; i >= 0; i--) riverPoly.push(P(i, Math.max(R[i].bank[1], R[i].water[1] + 1.2) + 0.3))

    // Boulders (near model only): irregular rocks from a subdivided icosahedron, flattened and
    // jittered per rock, granite-textured; in winter a snow cap on their upward faces.
    setFar(false)
    let seed = 7
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    const ico = (() => {
      const t = (1 + Math.sqrt(5)) / 2
      let v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map((p) => { const l = Math.hypot(...p); return p.map((x) => x / l) })
      let f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]]
      const cache = new Map(), mid = (a, b) => { const k = a < b ? a + '_' + b : b + '_' + a; if (!cache.has(k)) { const p = v[a].map((x, i) => (x + v[b][i]) / 2), l = Math.hypot(...p); v.push(p.map((x) => x / l)); cache.set(k, v.length - 1) } return cache.get(k) }
      f = f.flatMap(([a, b, c]) => { const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a); return [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]] })
      return { v, f }
    })()
    const boulder = (e, n, zb, r) => {
      const a = rnd() * Math.PI, c = Math.cos(a), s2 = Math.sin(a), rx = r * (0.8 + rnd() * 0.5), ry = r * (0.6 + rnd() * 0.4), h = r * (0.45 + rnd() * 0.4)
      const jit = ico.v.map(() => 0.78 + rnd() * 0.4)
      const pts = ico.v.map(([x, y, zz], k) => {
        const q = jit[k], X = x * rx * q, Y = y * ry * q, Z = Math.max(-0.35, zz) * h * q
        return [e + c * X - s2 * Y, n + s2 * X + c * Y, zb + Z]
      })
      for (const [i, j, k] of ico.f) {
        const A = pts[i], B = pts[j], C = pts[k]
        tri(M.boulder, L(...A), L(...B), L(...C))
        const nz = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]), la = Math.hypot(...[(B[1] - A[1]) * (C[2] - A[2]) - (B[2] - A[2]) * (C[1] - A[1]), (B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]), nz])
        if (la > 0 && Math.abs(nz) / la > 0.6 && Math.min(A[2], B[2], C[2]) > zb) tri(M.snowBank, L(A[0], A[1], A[2] + 0.04), L(B[0], B[1], B[2] + 0.04), L(C[0], C[1], C[2] + 0.04))
      }
    }
    for (let i = 0; i < R.length - 1; i++) {
      for (const side of [0, 1]) {
        if (rnd() < 0.4) continue
        const sg = side ? 1 : -1, w = R[i].water[side], bk = R[i].bank[side]
        const d = w + sg * (rnd() * 0.8 - 0.25) * Math.max(0.8, Math.abs(bk - w))
        const [e, n] = P(i, d)
        boulder(e, n, Math.max(z[i] - 0.15, ground(e, n) - 0.12), 0.3 + rnd() * 0.4)
      }
      if (i % 4 === 0 && rnd() < 0.65) {
        const [d0, d1] = R[i].water, d = d0 + (d1 - d0) * (0.12 + rnd() * 0.76), [e, n] = P(i, d)
        boulder(e, n, z[i] - 0.35, 0.4 + rnd() * 0.45)
      }
    }
    setFar(true)
  }

  // ── Winter: a textured snow layer over the ground around the Terminal (near model only) ─────────
  // Everywhere within 60 m of the line from the Männlichen hall to the garage entrance, fading out
  // (vertex alpha) by 100 m; not on roads, paths, the railway and platform, paved areas, the river
  // and its banks, or inside the Terminal and garage. Greyer near roads (plough spray).
  {
    setFar(false)
    const A = [2644395, 1163892], B = [2644655, 1163778], AB = [B[0] - A[0], B[1] - A[1]], ab2 = AB[0] ** 2 + AB[1] ** 2
    const distLine = ([e, n]) => { const t = Math.max(0, Math.min(1, ((e - A[0]) * AB[0] + (n - A[1]) * AB[1]) / ab2)); return Math.hypot(e - A[0] - t * AB[0], n - A[1] - t * AB[1]) }
    const segD = ([e, n], [a, b]) => { const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((e - a[0]) * dx + (n - a[1]) * dy) / l2)); return Math.hypot(e - a[0] - t * dx, n - a[1] - t * dy) }
    const near = clearSegs.filter(([a, b]) => Math.min(distLine(a), distLine(b)) < 130)
    const feet = footprints.map((r) => r.map(([e, n]) => [e, n]))
    const blocked = (p) => {
      if (inPaved(p) || inPoly(riverPoly, p) || feet.some((r) => inPoly(r, p))) return true
      for (const [a, b, hw] of near) if (segD(p, [a, b]) < hw) return true
      return false
    }
    const roadDist = (p) => { let m = 99; for (const [a, b, hw, road] of near) if (road) m = Math.min(m, segD(p, [a, b]) - hw); return m }
    const vtx = (e, n) => {
      const al = Math.max(0, Math.min(1, (100 - distLine([e, n])) / 40)), rd = roadDist([e, n])
      const dirt = rd < 4 ? 0.12 * (1 - rd / 4) : 0
      return { p: L(e, n, ground(e, n) + 0.2), uv: [(e - 2644000) / 8, (n - 1163000) / 8], c: [1 - dirt, 1 - dirt * 1.1, 1 - dirt * 1.35, al] }
    }
    const emit = (e0, n0, sz) => {
      const v = [vtx(e0, n0), vtx(e0 + sz, n0), vtx(e0 + sz, n0 + sz), vtx(e0, n0 + sz)]
      if (v.every((q) => q.c[3] <= 0)) return
      triUv(M.groundSnow, v[0].p, v[1].p, v[2].p, v[0].uv, v[1].uv, v[2].uv, v[0].c, v[1].c, v[2].c)
      triUv(M.groundSnow, v[0].p, v[2].p, v[3].p, v[0].uv, v[2].uv, v[3].uv, v[0].c, v[2].c, v[3].c)
    }
    const cell = (e0, n0, sz) => {
      const probes = [[e0, n0], [e0 + sz, n0], [e0 + sz, n0 + sz], [e0, n0 + sz], [e0 + sz / 2, n0 + sz / 2]]
      const bl = probes.map(blocked), nb = bl.filter(Boolean).length
      if (nb === 5) return
      if (nb === 0) return emit(e0, n0, sz)
      if (sz <= 0.5) { if (!bl[4]) emit(e0, n0, sz); return }
      const h = sz / 2
      for (const [de, dn] of [[0, 0], [h, 0], [0, h], [h, h]]) cell(e0 + de, n0 + dn, h)
    }
    let cells = 0
    for (let e = 2644280; e < 2644770; e += 2) for (let n = 1163680; n < 1164000; n += 2) {
      if (distLine([e + 1, n + 1]) > 101.5) continue
      if (e < G.e0 + 1 || n < G.n0 + 1 || e > G.e0 + G.w - 3 || n > G.n0 + G.h - 3) continue
      cell(e, n, 2); cells++
    }
    setFar(true)
  }

  // ── Forecourt retaining wall (aerial photo) and riverside railing ─────────────────────────────
  const wall = [[2644406.4, 1163921], [2644367.5, 1163933.3], [2644362.5, 1163913.3], [2644357.9, 1163909.3], [2644357, 1163896]]
  {
    const pts = clipDense(wall, 1)[0]
    const nr = normals(pts)
    // Top at the meadow behind (2 m outside), foot at the forecourt (1 m inside), 0.3 m thick.
    for (let i = 0; i < pts.length - 1; i++) {
      const c = (k, d, top) => {
        const p = off(pts[k], nr[k], d)
        const out = off(pts[k], nr[k], 2.5), inn = off(pts[k], nr[k], -1.5)
        return L(p[0], p[1], top ? Math.max(ground(out[0], out[1]), ground(inn[0], inn[1])) + 0.9 : ground(inn[0], inn[1]) - 0.3)
      }
      box(M.concrete, [c(i, -0.15, 0), c(i, 0.15, 0), c(i + 1, 0.15, 0), c(i + 1, -0.15, 0), c(i, -0.15, 1), c(i, 0.15, 1), c(i + 1, 0.15, 1), c(i + 1, -0.15, 1)])
    }
  }
  setFar(false)
  // Along the top of the bank in front of the halls, as on the aerial photo, ending at the Eiger hall.
  const railing = [[2644358.5, 1163887], [2644384.1, 1163875.4], [2644410.6, 1163862.8], [2644436.9, 1163851.2], [2644461, 1163840.1]]
  {
    const pts = clipDense(railing, 2)[0]
    const s = lengths(pts)
    let prev = null
    for (let d = 0; d <= s[s.length - 1]; d += 2) {
      const a = at(pts, s, d)
      const z = ground(a.p[0], a.p[1])
      const top = L(a.p[0], a.p[1], z + 1.1)
      beam(M.steel, L(a.p[0], a.p[1], z), top, 0.06)
      if (prev) { beam(M.steel, prev.top, top, 0.05); beam(M.steel, prev.mid, L(a.p[0], a.p[1], z + 0.55), 0.03) }
      prev = { top, mid: L(a.p[0], a.p[1], z + 0.55) }
    }
  }

  // ── Street lamps: 6 m steel posts with a short arm over the road ──────────────────────────────
  for (const { p, arm } of lampSpots) {
    if (inPaved(p)) continue
    const z = ground(p[0], p[1])
    const top = [p[0], p[1], z + 6]
    const tip = [p[0] + arm[0] * 1.2, p[1] + arm[1] * 1.2, z + 6]
    beam(M.frame, L(p[0], p[1], z), L(...top), 0.14)
    beam(M.frame, L(...top), L(...tip), 0.08)
    const c = (u, v, h) => L(tip[0] + u, tip[1] + v, z + h)
    box(M.light, [c(-0.3, -0.12, 5.86), c(0.3, -0.12, 5.86), c(0.3, 0.12, 5.86), c(-0.3, 0.12, 5.86), c(-0.3, -0.12, 5.96), c(0.3, -0.12, 5.96), c(0.3, 0.12, 5.96), c(-0.3, 0.12, 5.96)])
  }
  return { lamps: lampSpots.length }
}
