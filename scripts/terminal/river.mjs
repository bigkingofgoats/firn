// The Schwarze Lütschine along the Terminal block, built tidy:
//  - one smooth, level water surface that falls gently downstream (west), animated in the app;
//  - rock-armoured banks as continuous sloping walls of large stones, from just under the water to
//    a smoothed top edge (the end of the bare rock traced on swisstopo's aerial photo);
//  - a dozen rounded boulders, only where the aerial photo shows real ones (rocks or standing white
//    water), set into the water or the bank.
// The map's own terrain is cut out under the channel (the convex quads in `holeQuads`, and one
// clipping polygon), so none of its bumps poke through the water or the stones.
import fs from 'node:fs'

/** Boulders read off swisstopo's aerial photo (LV95 E, N, rough radius in metres). */
const BOULDERS = [
  [2644412.5, 1163845.5, 0.5], [2644427.6, 1163845.6, 0.6], [2644433.0, 1163837.5, 0.45],
  [2644451.0, 1163828.6, 0.55], [2644477.5, 1163818.2, 0.5], [2644484.0, 1163809.0, 0.45],
  [2644527.0, 1163793.8, 0.6], [2644546.5, 1163781.5, 0.45], [2644557.5, 1163774.5, 0.5],
  [2644573.5, 1163758.5, 0.55], [2644587.0, 1163764.0, 0.45], [2644596.5, 1163749.8, 0.6],
]

const gauss = (arr, sigma) => {
  const r = Math.ceil(sigma * 2.5), w = []
  for (let k = -r; k <= r; k++) w.push(Math.exp(-(k * k) / (2 * sigma * sigma)))
  return arr.map((_, i) => {
    let t = 0, c = 0
    for (let k = -r; k <= r; k++) { const j = i + k; if (j < 0 || j >= arr.length) continue; t += arr[j] * w[k + r]; c += w[k + r] }
    return t / c
  })
}

export function buildRiver({ tri, triUv, triN, L, M, setFar, ground }) {
  const R = JSON.parse(fs.readFileSync('data/terminal/river.json'))
  const N = R.length
  // ── A smooth centre line (σ 8 m) and offsets measured from it ─────────────────────────────────
  const cx = gauss(R.map((o) => o.p[0]), 4), cy = gauss(R.map((o) => o.p[1]), 4)
  const nrm = cx.map((_, i) => {
    const a = Math.max(0, i - 1), b = Math.min(N - 1, i + 1), tx = cx[b] - cx[a], ty = cy[b] - cy[a], l = Math.hypot(tx, ty)
    let n = [-ty / l, tx / l]
    if (n[0] * R[i].n[0] + n[1] * R[i].n[1] < 0) n = [-n[0], -n[1]]
    return n
  })
  const P = (i, d) => [cx[i] + nrm[i][0] * d, cy[i] + nrm[i][1] * d]
  const reOff = (i, dRaw) => { const q = [R[i].p[0] + R[i].n[0] * dRaw, R[i].p[1] + R[i].n[1] * dRaw]; return (q[0] - cx[i]) * nrm[i][0] + (q[1] - cy[i]) * nrm[i][1] }
  // Water edges (σ 6 m) and the top of the stones (σ 8 m): side 0 south (negative), 1 north.
  const wat = [0, 1].map((s) => gauss(R.map((o, i) => reOff(i, o.water[s])), 3))
  // The stones go up to where the ground has risen 0.9 m above the water (at least 1.3 m from the
  // water's edge, at most the traced bank or 5 m), so they neither run out over flat ground nor
  // leave grass hanging over them.
  const zRough = R.map((o, i) => { const g = []; for (let k = 0; k <= 8; k++) g.push(ground(o.p[0] + o.n[0] * (o.water[0] + (o.water[1] - o.water[0]) * (0.2 + 0.6 * k / 8)), o.p[1] + o.n[1] * (o.water[0] + (o.water[1] - o.water[0]) * (0.2 + 0.6 * k / 8)))); g.sort((x, y) => x - y); return g[4] })
  const top = [0, 1].map((s) => gauss(R.map((o, i) => {
    const sg = s ? 1 : -1, w = reOff(i, o.water[s]), b = reOff(i, o.bank[s])
    const minX = 1.3, maxX = Math.min(5, Math.max(minX, sg * (b - w)))
    let x = minX
    while (x < maxX && ground(...P(i, w + sg * x)) < zRough[i] + 0.9) x += 0.25
    return w + sg * Math.min(x, maxX)
  }), 4))

  // ── Water level: the map's water surface (median across the middle 60 %), smoothed over ±20 m,
  // never rising downstream (R runs west → east, the river flows west).
  let z = R.map((_, i) => {
    const d0 = wat[0][i], d1 = wat[1][i], g = []
    for (let k = 0; k <= 12; k++) g.push(ground(...P(i, d0 + (d1 - d0) * (0.2 + 0.6 * k / 12))))
    g.sort((a, b) => a - b)
    return g[6] + 0.1
  })
  z = gauss(z, 10)
  for (let i = 1; i < N; i++) z[i] = Math.max(z[i], z[i - 1])
  z = gauss(z, 3)
  const waterZ = (e, n) => { // nearest section's level
    let best = 0, bd = Infinity
    for (let i = 0; i < N; i += 1) { const d = (e - cx[i]) ** 2 + (n - cy[i]) ** 2; if (d < bd) { bd = d; best = i } }
    return { i: best, z: z[best], off: (e - cx[best]) * nrm[best][0] + (n - cy[best]) * nrm[best][1] }
  }

  // ── Bank profile per section and side: toe 0.6 m out into the water and 0.45 m under it, top at
  // the stones' smoothed edge and the map's ground there, then a 0.6 m edge just above the terrain,
  // so the stones end in a clean line instead of grass bulging over them.
  const toe = [0, 1].map((s) => wat[s].map((w) => w - (s ? 1 : -1) * 0.6))
  const topZ = [0, 1].map((s) => gauss(top[s].map((d, i) => Math.max(ground(...P(i, d)), z[i] + 0.45)), 3).map((v, i) => Math.max(v, z[i] + 0.45)))
  const LIP = 0.6
  // The terrain is cut only between the first and last 6 sections; at the block's ends the water
  // and banks follow the map's ground a little so they meet the uncut river beyond.
  const CUT0 = 6, CUT1 = N - 7
  const endBlend = (i) => Math.min(1, Math.max(0, Math.min(i - CUT0 + 1, CUT1 + 1 - i) / 4)) // 1 where cut

  // ── Water: toe to toe plus 0.5 m under each bank, level across; UVs as the river texture's strip
  // (s along, t across the raw traced water edges, ground-textures.mjs).
  const K = 8
  const wpt = (i, k) => {
    const d0 = toe[0][i] - 0.5, d1 = toe[1][i] + 0.5, d = d0 + ((d1 - d0) * k) / K
    const [e, n] = P(i, d)
    const raw = (e - R[i].p[0]) * R[i].n[0] + (n - R[i].p[1]) * R[i].n[1]
    const t = (raw - (R[i].water[0] - 0.5)) / (R[i].water[1] - R[i].water[0] + 1)
    let zz = z[i]
    const b = endBlend(i)
    if (b < 1) { const g = ground(e, n) + 0.12; if (g > zz && g < zz + 1.3) zz = zz + (g - zz) * (1 - b) }
    return { p: L(e, n, zz), uv: [i / (N - 1), t] }
  }
  for (let i = 0; i < N - 1; i++) for (let k = 0; k < K; k++) {
    const a = wpt(i, k), b = wpt(i, k + 1), c = wpt(i + 1, k + 1), d = wpt(i + 1, k)
    triUv(M.water, a.p, c.p, b.p, a.uv, c.uv, b.uv, null, null, null, true); triUv(M.water, a.p, d.p, c.p, a.uv, d.uv, c.uv, null, null, null, true)
  }

  // ── Banks: 6 rows from the toe to the top (a straight slope with a slightly rounded shoulder),
  // then the lip. UVs in metres / 4 along each row and up the slope (the stone texture's tile).
  const ROWS = [0, 0.2, 0.4, 0.6, 0.8, 0.93, 1]
  for (const s of [0, 1]) {
    const sg = s ? 1 : -1
    const rowPt = (i, r) => {
      if (r === ROWS.length) { const d = top[s][i] + sg * LIP, [e, n] = P(i, d); return [e, n, Math.max(topZ[s][i] - 0.1, ground(e, n) + 0.1)] }
      const f = ROWS[r], d = toe[s][i] + (top[s][i] - toe[s][i]) * f
      const zt = z[i] - 0.45, zTop = topZ[s][i]
      // rounded shoulder: the last 15 % flattens towards the top
      const g = f < 0.85 ? f / 0.85 * 0.97 : 0.97 + 0.03 * Math.sin(((f - 0.85) / 0.15) * Math.PI / 2)
      let zz = zt + (zTop - zt) * g
      const b = endBlend(i)
      const [e, n] = P(i, d)
      if (b < 1 && r > 0) zz = zz * b + Math.max(ground(e, n) + 0.1, z[i] + 0.05) * (1 - b)
      return [e, n, zz]
    }
    // Arc length along each row for U, slope distance for V.
    const nr = ROWS.length + 1
    const pts = Array.from({ length: N }, (_, i) => Array.from({ length: nr }, (_, r) => rowPt(i, r)))
    const U = Array.from({ length: nr }, () => new Float64Array(N))
    for (let r = 0; r < nr; r++) for (let i = 1; i < N; i++) U[r][i] = U[r][i - 1] + Math.hypot(pts[i][r][0] - pts[i - 1][r][0], pts[i][r][1] - pts[i - 1][r][1])
    const V = pts.map((row) => { const v = [0]; for (let r = 1; r < nr; r++) v.push(v[r - 1] + Math.hypot(row[r][0] - row[r - 1][0], row[r][1] - row[r - 1][1], row[r][2] - row[r - 1][2])); return v })
    // Smooth normals (from the neighbours along and up the bank), so the slope shades evenly
    // instead of in facets; the stones' relief comes from the normal map.
    const nrmAt = (i, r) => {
      const p = (ii, rr) => pts[Math.max(0, Math.min(N - 1, ii))][Math.max(0, Math.min(nr - 1, rr))]
      const a = p(i + 1, r), b = p(i - 1, r), c = p(i, r + 1), d = p(i, r - 1)
      const u = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], v = [c[0] - d[0], c[1] - d[1], c[2] - d[2]]
      let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
      if (n[2] < 0) n = n.map((x) => -x)
      const l = Math.hypot(...n) || 1
      return n.map((x) => x / l)
    }
    const NR = pts.map((_, i) => Array.from({ length: nr }, (_, r) => nrmAt(i, r)))
    for (let i = 0; i < N - 1; i++) for (let r = 0; r < nr - 1; r++) {
      const q = (ii, rr) => ({ p: L(...pts[ii][rr]), n: NR[ii][rr], uv: [U[rr][ii] / 4, V[ii][rr] / 4] })
      const a = q(i, r), b = q(i, r + 1), c = q(i + 1, r + 1), d = q(i + 1, r)
      for (const m of [M.riprap, M.riprapSnow]) { triN(m, a.p, c.p, b.p, a.n, c.n, b.n, a.uv, c.uv, b.uv); triN(m, a.p, d.p, c.p, a.n, d.n, c.n, a.uv, d.uv, c.uv) }
    }
  }

  // ── Where the terrain is cut: convex quads every 8 m between the stones' top edges (0.15 m out,
  // inside the lip), as LV95 corners, and the same outline as one polygon.
  const holeQuads = []
  const edge = (s, i) => P(i, top[s][i] + (s ? 1 : -1) * 0.15)
  for (let a = CUT0; a < CUT1; a += 4) {
    const b = Math.min(CUT1, a + 4)
    holeQuads.push([edge(0, a), edge(0, b), edge(1, b), edge(1, a)])
  }
  const holePoly = []
  for (let i = CUT0; i <= CUT1; i++) holePoly.push(edge(0, i))
  for (let i = CUT1; i >= CUT0; i--) holePoly.push(edge(1, i))
  // Outline of water and banks (for the snow layer and the railing check).
  const riverPoly = []
  for (let i = 0; i < N; i++) riverPoly.push(P(i, top[0][i] - LIP))
  for (let i = N - 1; i >= 0; i--) riverPoly.push(P(i, top[1][i] + LIP))

  // ── Boulders (near model only): rounded river stones, smooth-shaded, granite-textured; in
  // winter a snow cap on their tops. Each sits partly under water (or bedded into the bank).
  setFar(false)
  const ico = icosphere(3)
  let seed = 41
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const lattice = (x, y, zq, k) => { let h = (x * 374761393 + y * 668265263 + zq * 1442695041 + k * 2246822519) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296 }
  const noise3 = (x, y, zq, k) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(zq), fx = x - xi, fy = y - yi, fz = zq - zi, s = (t) => t * t * (3 - 2 * t)
    let v = 0
    for (let c = 0; c < 8; c++) { const dx = c & 1, dy = (c >> 1) & 1, dz = c >> 2; v += lattice(xi + dx, yi + dy, zi + dz, k) * (dx ? s(fx) : 1 - s(fx)) * (dy ? s(fy) : 1 - s(fy)) * (dz ? s(fz) : 1 - s(fz)) }
    return v
  }
  let placed = 0
  for (const [e, n, r0] of BOULDERS) {
    const w = waterZ(e, n), i = w.i
    if (i < 2 || i > N - 3) continue
    const inWater = w.off > toe[0][i] + 0.3 && w.off < toe[1][i] - 0.3
    const r = r0 * (0.9 + rnd() * 0.25), k = placed * 7 + 3
    const ax = [r * (1.05 + rnd() * 0.2), r * (0.78 + rnd() * 0.15), r * (0.58 + rnd() * 0.12)]
    const rot = rnd() * Math.PI, c = Math.cos(rot), sn = Math.sin(rot)
    // Base: a third of its height under the water, or bedded 0.2 m into the bank's surface.
    let zb
    if (inWater) zb = w.z - ax[2] * 0.35
    else {
      const s = w.off > 0 ? 1 : 0, f = Math.min(1, Math.max(0, (w.off - toe[s][i]) / (top[s][i] - toe[s][i])))
      zb = (z[i] - 0.45) + (topZ[s][i] - z[i] + 0.45) * f - 0.2
    }
    const pos = ico.v.map(([x, y, zz]) => {
      const q = 1 + 0.16 * (noise3(x * 1.6 + k, y * 1.6, zz * 1.6, k) - 0.5) * 2 + 0.05 * (noise3(x * 4.5, y * 4.5 + k, zz * 4.5, k + 1) - 0.5) * 2
      const X = x * ax[0] * q, Y = y * ax[1] * q, Z = Math.max(-0.35, zz) * ax[2] * q
      return [e + c * X - sn * Y, n + sn * X + c * Y, zb + ax[2] * 0.35 + Z]
    })
    const vn = pos.map(() => [0, 0, 0]), ctr = [e, n, zb + ax[2] * 0.35]
    for (const [a, b, d] of ico.f) {
      const A = pos[a], B = pos[b], D = pos[d], u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], v = [D[0] - A[0], D[1] - A[1], D[2] - A[2]]
      let fn = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
      if (fn[0] * (A[0] - ctr[0]) + fn[1] * (A[1] - ctr[1]) + fn[2] * (A[2] - ctr[2]) < 0) fn = fn.map((x) => -x) // outward
      for (const j of [a, b, d]) for (let q = 0; q < 3; q++) vn[j][q] += fn[q]
    }
    const nn = vn.map((v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l) })
    // Triplanar-ish UVs: each triangle projected on the plane its normal faces most (1.5 m tile).
    const uvOf = (p, f) => { const ax2 = Math.abs(f[0]), ay = Math.abs(f[1]), az = Math.abs(f[2]); return az >= ax2 && az >= ay ? [p[0] / 1.5, p[1] / 1.5] : ax2 >= ay ? [p[1] / 1.5, p[2] / 1.5] : [p[0] / 1.5, p[2] / 1.5] }
    for (const [a, b, d] of ico.f) {
      const f = nn[a].map((x, q) => x + nn[b][q] + nn[d][q])
      triN(M.boulder, L(...pos[a]), L(...pos[b]), L(...pos[d]), nn[a], nn[b], nn[d], uvOf(pos[a], f), uvOf(pos[b], f), uvOf(pos[d], f))
      // Winter: a snow cap 4 cm thick on the faces that look up.
      if (Math.min(nn[a][2], nn[b][2], nn[d][2]) > 0.5) {
        const lift = (j) => L(pos[j][0] + nn[j][0] * 0.04, pos[j][1] + nn[j][1] * 0.04, pos[j][2] + nn[j][2] * 0.04)
        triN(M.boulderSnow, lift(a), lift(b), lift(d), nn[a], nn[b], nn[d], [0, 0], [0, 0], [0, 0])
      }
    }
    placed++
  }
  setFar(true)
  return { riverPoly, holeQuads, holePoly, boulders: placed }
}

/** Unit icosphere, `level` times subdivided. */
function icosphere(level) {
  const t = (1 + Math.sqrt(5)) / 2
  const v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map((p) => { const l = Math.hypot(...p); return p.map((x) => x / l) })
  let f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]]
  for (let l = 0; l < level; l++) {
    const cache = new Map()
    const mid = (a, b) => { const k = a < b ? a + '_' + b : b + '_' + a; if (!cache.has(k)) { const p = v[a].map((x, i) => (x + v[b][i]) / 2), ln = Math.hypot(...p); v.push(p.map((x) => x / ln)); cache.set(k, v.length - 1) } return cache.get(k) }
    f = f.flatMap(([a, b, c]) => { const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a); return [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]] })
  }
  // The icosahedron is "up" along y; turn it so z is up (the builder's frame).
  return { v: v.map(([x, y, zz]) => [x, -zz, y]), f }
}
