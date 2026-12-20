// The Terminal block's surroundings (Stage 5): roads with kerbs and markings, the railway and
// station platform, the Schwarze Lütschine's water, riverside railings, street lamps and winter
// snow banks. Called from build-model.mjs with its geometry helpers.
//
// Heights come from data/terminal/ground.json: the map's own terrain, sampled on a 1 m grid in the
// browser, so everything sits exactly on the ground the map draws (builder heights = map heights).
// Lines come from swissTLM3D (roads, railway, river) and the aerial photo (forecourt edge, river wall).
// Widths, spacings and heights not in any dataset are estimates.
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

export function buildSurroundings({ tri, box, beam, local, M, setFar }) {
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

  // ── Roads (swissTLM3D: objektart 9 = 8 m road, 10 = 6 m, 11 = 4 m, 15/16 = paths) ──────────
  const WIDTH = { 9: 7, 10: 5.5, 11: 4, 15: 1.8, 16: 1.6 }
  const roads = readLines('tlm-ch.swisstopo.swisstlm3d-strassen.json')
  const lampSpots = []
  for (const r of roads) {
    const w = WIDTH[r.props.objektart]
    if (!w) continue
    const path = r.props.objektart >= 15
    for (const pts of clipDense(r.pts, 2)) {
      if (path) { band(M.path, pts, -w / 2, w / 2, 0.1); continue }
      // Asphalt just above the map's own (painted) road, kerbs either side, a snow bank in winter.
      const lift = r.props.objektart === 9 ? 0.16 : 0.15
      band(M.asphalt, pts, -w / 2, w / 2, lift)
      setFar(false)
      strip(M.concrete, pts, w / 2, w / 2 + 0.2, lift + 0.13)
      strip(M.concrete, pts, -w / 2 - 0.2, -w / 2, lift + 0.13)
      strip(M.snowBank, pts, w / 2 + 0.25, w / 2 + 1.3, 0.55)
      strip(M.snowBank, pts, -w / 2 - 1.3, -w / 2 - 0.25, 0.55)
      // Dashed centre line on the main road: 3 m dash, 6 m gap.
      const s = lengths(pts)
      if (r.props.objektart === 9) {
        for (let d = 2; d + 3 < s[s.length - 1]; d += 9) {
          const a = at(pts, s, d), b = at(pts, s, d + 3)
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
  // ── Schwarze Lütschine: water surface along the swissTLM3D centre line ────────────────────────
  const rivers = readLines('tlm-ch.swisstopo.swisstlm3d-gewaessernetz.json').filter((r) => r.props.name === 'Schwarze Lütschine')
  for (const r of rivers) {
    for (const pts of clipDense(r.pts, 2)) {
      const nr = normals(pts)
      // Water level: the lowest ground across the bed (±7 m), plus 0.3 m, then smoothed and made
      // to fall downstream (west) only.
      let z = pts.map((p, i) => { let m = 1e9; for (let d = -7; d <= 7; d += 1) { const q = off(p, nr[i], d); m = Math.min(m, ground(q[0], q[1])) } return m + 0.3 })
      for (let pass = 0; pass < 3; pass++) z = z.map((_, i) => { let t = 0, c = 0; for (let k = i - 4; k <= i + 4; k++) if (z[k] !== undefined) { t += z[k]; c++ } return t / c })
      const westward = pts[pts.length - 1][0] < pts[0][0]
      const order = westward ? [...z.keys()] : [...z.keys()].reverse()
      for (let k = 1; k < order.length; k++) z[order[k]] = Math.min(z[order[k]], z[order[k - 1]])
      // Water as wide as where the bed lies below the water level, up to 9 m each way.
      const half = pts.map((p, i) => {
        const reach = (sgn) => { let d = 1; while (d < 9) { const q = off(p, nr[i], sgn * (d + 0.5)); if (ground(q[0], q[1]) > z[i] + 0.15) break; d += 0.5 } return d + 0.4 }
        return [reach(-1), reach(1)]
      })
      // Smooth the edges along the river (a ragged edge reads as noise).
      for (let pass = 0; pass < 4; pass++) for (const side of [0, 1]) {
        const h = half.map((x) => x[side])
        h.forEach((_, i) => { let t = 0, c = 0; for (let k = i - 3; k <= i + 3; k++) if (h[k] !== undefined) { t += h[k]; c++ } half[i][side] = t / c })
      }
      for (let i = 0; i < pts.length - 1; i++) {
        const q = [off(pts[i], nr[i], -half[i][0]), off(pts[i], nr[i], half[i][1]), off(pts[i + 1], nr[i + 1], half[i + 1][1]), off(pts[i + 1], nr[i + 1], -half[i + 1][0])]
        const zz = [z[i], z[i], z[i + 1], z[i + 1]]
        const v = q.map(([e, n], k) => L(e, n, zz[k]))
        tri(M.water, v[0], v[2], v[1]); tri(M.water, v[0], v[3], v[2])
      }
    }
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
