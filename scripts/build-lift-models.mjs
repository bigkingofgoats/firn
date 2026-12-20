// Builds the 3D lift models (pylons, cabins, chairs, T-bars) as small glTF binaries in
// public/models/lifts. Run: npm run models:lifts
//
// Conventions (glTF is Y-up): +X = direction of travel, +Y = up, +Z = sideways. Cabins have their
// origin at the cable grip, so the app places them straight on the cable. Pylon heads have their
// origin at the top of the tube; the cables run 0.5 m above it. Colours are vertex colours, so
// every model is one material and one draw call.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, 'public', 'models', 'lifts')

// sRGB hex → linear RGB (glTF vertex colours are linear).
const lin = (hex) => {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
}

const C = {
  steel: lin('#8e959e'),
  steelDark: lin('#4a5058'),
  graphite: lin('#2a2e35'),
  glass: lin('#1b2632'),
  cushion: lin('#2f4f7a'),
  gondola: lin('#c23b2e'),
  roof: lin('#d9dce0'),
  silver: lin('#d3d7dc'),
  red: lin('#c62f2a'),
  wheel: lin('#1e2126'),
  yellow: lin('#e0b13a'),
  galv: lin('#a9afb5'), // galvanised steel (3S towers)
  concrete: lin('#b9b6ae'),
  grating: lin('#5d636b'),
  sheave: lin('#c8352b'), // red sheave flanges, as on most Swiss lift heads
  white: lin('#eceff1'),
}

class Mesh {
  constructor() {
    this.pos = []
    this.nrm = []
    this.col = []
    this.idx = []
  }
  vert(p, n, c) {
    this.pos.push(...p)
    this.nrm.push(...n)
    this.col.push(...c, 1)
    return this.pos.length / 3 - 1
  }
  /** Axis-aligned box from its centre and full size. */
  box([cx, cy, cz], [sx, sy, sz], color) {
    const h = [sx / 2, sy / 2, sz / 2]
    const faces = [
      [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
      [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
      [[0, 1, 0], [0, 0, 1], [1, 0, 0]],
      [[0, -1, 0], [0, 0, -1], [1, 0, 0]],
      [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
      [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
    ]
    for (const [n, u, v] of faces) {
      const corner = (a, b) =>
        [0, 1, 2].map((k) => [cx, cy, cz][k] + (n[k] + u[k] * a + v[k] * b) * h[k])
      const i0 = this.vert(corner(-1, -1), n, color)
      const i1 = this.vert(corner(1, -1), n, color)
      const i2 = this.vert(corner(1, 1), n, color)
      const i3 = this.vert(corner(-1, 1), n, color)
      // Winding: counter-clockwise seen from outside.
      const cross = [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
      ]
      const same = cross[0] * n[0] + cross[1] * n[1] + cross[2] * n[2] > 0
      if (same) this.idx.push(i0, i1, i2, i0, i2, i3)
      else this.idx.push(i0, i2, i1, i0, i3, i2)
    }
  }
  /** Square beam of width w (and depth d) between two points, any direction. */
  beam(a, b, w, color, d = w) {
    const dir = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const L = Math.hypot(...dir) || 1
    const t = dir.map((v) => v / L)
    const ref = Math.abs(t[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]
    const cr = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]]
    const nz = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l) }
    const u = nz(cr(t, ref))
    const v = nz(cr(u, t))
    const off = (p, su, sv) => [0, 1, 2].map((k) => p[k] + u[k] * su * w / 2 + v[k] * sv * d / 2)
    const A = [off(a, -1, -1), off(a, 1, -1), off(a, 1, 1), off(a, -1, 1)]
    const B = [off(b, -1, -1), off(b, 1, -1), off(b, 1, 1), off(b, -1, 1)]
    const sides = [[0, 1, v.map((x) => -x)], [1, 2, u], [2, 3, v], [3, 0, u.map((x) => -x)]]
    for (const [i, j, n] of sides) {
      const q = [A[i], A[j], B[j], B[i]].map((p) => this.vert(p, n, color))
      this.idx.push(q[0], q[1], q[2], q[0], q[2], q[3])
    }
    for (const [R, n] of [[A, t.map((x) => -x)], [B, t]]) {
      const q = R.map((p) => this.vert(p, n, color))
      this.idx.push(q[0], q[1], q[2], q[0], q[2], q[3])
    }
  }
  /** Cylinder along an axis ('x' | 'y' | 'z'), from its centre, radius and length. */
  cylinder(center, radius, length, axis, color, seg = 14, r2 = radius) {
    const ax = { x: 0, y: 1, z: 2 }[axis]
    const a1 = (ax + 1) % 3
    const a2 = (ax + 2) % 3
    const ring = (t, r) =>
      Array.from({ length: seg }, (_, i) => {
        const ang = (i / seg) * Math.PI * 2
        const p = [...center]
        p[ax] += t * length / 2
        p[a1] += Math.cos(ang) * r
        p[a2] += Math.sin(ang) * r
        const n = [0, 0, 0]
        n[a1] = Math.cos(ang)
        n[a2] = Math.sin(ang)
        return { p, n }
      })
    const bot = ring(-1, radius)
    const top = ring(1, r2)
    const base = this.pos.length / 3
    for (let i = 0; i < seg; i++) {
      this.vert(bot[i].p, bot[i].n, color)
      this.vert(top[i].p, top[i].n, color)
    }
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg
      const b0 = base + i * 2
      const t0 = b0 + 1
      const b1 = base + j * 2
      const t1 = b1 + 1
      this.idx.push(b0, b1, t1, b0, t1, t0)
    }
    // Caps.
    for (const [t, r, sign] of [[-1, radius, -1], [1, r2, 1]]) {
      const n = [0, 0, 0]
      n[ax] = sign
      const c = [...center]
      c[ax] += t * length / 2
      const ci = this.vert(c, n, color)
      const rim = ring(t, r).map(({ p }) => this.vert(p, n, color))
      for (let i = 0; i < seg; i++) {
        const j = (i + 1) % seg
        if (sign > 0) this.idx.push(ci, rim[j], rim[i])
        else this.idx.push(ci, rim[i], rim[j])
      }
    }
  }
}

// Fix the winding of cylinder sides so they face outwards for every axis (the ring orientation
// depends on the axis), by checking each triangle against its vertex normals.
function fixWinding(m) {
  const P = m.pos
  const N = m.nrm
  for (let t = 0; t < m.idx.length; t += 3) {
    const [a, b, c] = [m.idx[t], m.idx[t + 1], m.idx[t + 2]]
    const e1 = [0, 1, 2].map((k) => P[b * 3 + k] - P[a * 3 + k])
    const e2 = [0, 1, 2].map((k) => P[c * 3 + k] - P[a * 3 + k])
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]
    const vn = [0, 1, 2].map((k) => N[a * 3 + k] + N[b * 3 + k] + N[c * 3 + k])
    if (n[0] * vn[0] + n[1] * vn[1] + n[2] * vn[2] < 0) {
      m.idx[t + 1] = c
      m.idx[t + 2] = b
    }
  }
}

function writeGlb(name, mesh) {
  fixWinding(mesh)
  const pos = new Float32Array(mesh.pos)
  const nrm = new Float32Array(mesh.nrm)
  const col = new Float32Array(mesh.col)
  const idx = new Uint32Array(mesh.idx)
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < pos.length; i += 3)
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], pos[i + k])
      max[k] = Math.max(max[k], pos[i + k])
    }
  const parts = [pos, nrm, col, idx].map((a) => Buffer.from(a.buffer))
  const views = []
  let offset = 0
  for (const p of parts) {
    views.push({ buffer: 0, byteOffset: offset, byteLength: p.length })
    offset += p.length
  }
  const n = pos.length / 3
  const gltf = {
    asset: { version: '2.0', generator: 'firn build-lift-models' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name }],
    meshes: [
      {
        primitives: [
          { attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3, material: 0 },
        ],
      },
    ],
    materials: [
      {
        pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0.15, roughnessFactor: 0.6 },
      },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: n, type: 'VEC3', min, max },
      { bufferView: 1, componentType: 5126, count: n, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: n, type: 'VEC4' },
      { bufferView: 3, componentType: 5125, count: idx.length, type: 'SCALAR' },
    ],
    bufferViews: views.map((v, i) => ({ ...v, target: i === 3 ? 34963 : 34962 })),
    buffers: [{ byteLength: offset }],
  }
  let json = Buffer.from(JSON.stringify(gltf))
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)])
  const bin = Buffer.concat(parts)
  const binPad = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)])
  const header = Buffer.alloc(12)
  header.writeUInt32LE(0x46546c67, 0)
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(12 + 8 + json.length + 8 + binPad.length, 8)
  const chunk = (buf, type) => {
    const h = Buffer.alloc(8)
    h.writeUInt32LE(buf.length, 0)
    h.writeUInt32LE(type, 4)
    return Buffer.concat([h, buf])
  }
  const glb = Buffer.concat([header, chunk(json, 0x4e4f534a), chunk(binPad, 0x004e4942)])
  fs.writeFileSync(path.join(OUT, `${name}.glb`), glb)
  return { name, bytes: glb.length, tris: idx.length / 3 }
}

// ── Models ─────────────────────────────────────────────────────────────────────────────

/**
 * Unit pylon tube: radius 1, from y = 0 to y = 1, scaled per pylon by the app (x, z by the tube
 * radius, y by the height). Tapered shaft with two bolted flange joints, and a ladder up the back
 * (rails and rungs; sizes in tube radii, so they suit tubes of 0.35–0.5 m).
 */
function pylonTube() {
  const m = new Mesh()
  m.cylinder([0, 0.5, 0], 1, 1, 'y', C.steel, 18, 0.72)
  for (const y of [0.34, 0.67]) {
    const r = 1 - 0.28 * y
    m.cylinder([0, y, 0], r * 1.14, 0.012, 'y', C.steel, 18) // flange joint
  }
  // Ladder on the downhill side (-X), from 2.5 % up to the head.
  const lx = -1.32, lz = 0.42
  for (const z of [-lz, lz]) m.beam([lx, 0.025, z], [lx * 0.75, 0.985, z * 0.85], 0.09, C.steelDark, 0.05)
  for (let i = 0; i < 46; i++) {
    const y = 0.04 + i * 0.0205
    const x = lx + (lx * 0.75 - lx) * (y - 0.025) / 0.96
    m.box([x, y, 0], [0.06, 0.004, 2 * lz * (1 - 0.15 * y)], C.steelDark)
  }
  // Stand-offs holding the ladder to the tube.
  for (const y of [0.1, 0.4, 0.7, 0.95]) m.box([(lx * (1 - 0.25 * y) - (1 - 0.28 * y)) / 2 + (1 - 0.28 * y) / 2 - 0.15, y, 0], [0.35, 0.006, 0.1], C.steelDark)
  return m
}

/** Pylon foundation, placed at the ground: concrete plinth and the bolted base flange. x, z in tube radii, y in metres. */
function pylonBase() {
  const m = new Mesh()
  m.box([0, -0.2, 0], [3.6, 1.0, 3.6], C.concrete) // plinth, 0.3 m above ground
  m.cylinder([0, 0.36, 0], 1.45, 0.12, 'y', C.steel, 18) // base flange
  for (let i = 0; i < 12; i++) { // anchor bolts
    const a = (i / 12) * Math.PI * 2
    m.cylinder([Math.cos(a) * 1.28, 0.47, Math.sin(a) * 1.28], 0.06, 0.12, 'y', C.steelDark, 6)
  }
  // Gussets between flange and tube.
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4
    m.beam([Math.cos(a) * 1.4, 0.42, Math.sin(a) * 1.4], [Math.cos(a) * 1.0, 0.95, Math.sin(a) * 1.0], 0.06, C.steel, 0.3)
  }
  return m
}

/**
 * Pylon head (origin at the top of the tube, ropes 0.5 m above): a tapered box crossarm on a
 * cap, a sheave train under each rope (wheels in pairs on rocking balancers, red flanges), a
 * grated catwalk with handrails along both sides of the arm, and a small lifting davit.
 */
function pylonHead(gauge, armDepth, sheaveLen, wheels, rich = true) {
  const m = new Mesh()
  const w = gauge + 1.0
  m.cylinder([0, -0.35, 0], armDepth * 0.42, 0.7, 'y', C.steel, 14) // cap on the tube
  m.box([0, 0, 0], [armDepth, 0.55, w * 0.45], C.steel) // deep middle of the arm
  for (const sz of [-1, 1]) {
    // Arm tapering out to the rope ends.
    m.beam([0, 0, sz * w * 0.2], [0, 0.05, sz * w / 2], armDepth * 0.75, C.steel, 0.42)
    const z = sz * gauge / 2
    // Sheave train: carrier beam, balancers, wheel pairs.
    m.box([0, 0.12, z], [sheaveLen, 0.14, 0.12], C.steelDark)
    const pairs = Math.max(1, Math.round(wheels / 2))
    for (let i = 0; i < pairs; i++) {
      const x = -sheaveLen / 2 + (sheaveLen / pairs) * (i + 0.5)
      m.box([x, 0.24, z], [sheaveLen / pairs * 0.8, 0.08, 0.16], C.steelDark) // balancer
      for (const dx of [-0.25, 0.25]) {
        const wx = x + dx * sheaveLen / pairs * 1.1
        m.cylinder([wx, 0.36, z], 0.17, 0.06, 'z', C.wheel, 12) // rubber-lined wheel
        if (rich) for (const fz of [-0.05, 0.05]) m.cylinder([wx, 0.36, z + fz], 0.2, 0.025, 'z', C.sheave, 12) // red flanges
      }
    }
    if (!rich) continue
    // Catwalk along the arm on the uphill and downhill side, with handrails.
    for (const sx of [-1, 1]) {
      const cx = sx * (armDepth / 2 + 0.35)
      m.box([cx, -0.3, sz * w * 0.27], [0.6, 0.05, w * 0.5], C.grating)
      const rx = sx * (armDepth / 2 + 0.63)
      for (let k = 0; k <= 4; k++) m.box([rx, 0.22, sz * (0.2 + k * (w * 0.5 - 0.3) / 4)], [0.04, 1.0, 0.04], C.yellow) // posts
      m.box([rx, 0.7, sz * w * 0.27], [0.04, 0.04, w * 0.5], C.yellow) // top rail
      m.box([rx, 0.22, sz * w * 0.27], [0.03, 0.03, w * 0.5], C.yellow) // knee rail
    }
    // Rope catchers outside the sheaves.
    m.beam([0, 0.0, z + sz * 0.25], [0, 0.55, z + sz * 0.32], 0.08, C.steelDark)
  }
  if (rich) {
    // Lifting davit over the middle.
    m.box([0, 0.9, 0], [0.12, 1.3, 0.12], C.yellow)
    m.box([0, 1.5, gauge * 0.22], [0.1, 0.1, gauge * 0.44], C.yellow)
  }
  return m
}

/**
 * Eiger Express tower: square, tapering galvanised lattice on four legs, built 60 m tall and
 * scaled to each tower's height by the app (y only). Origin at the ground, top at y = 60.
 * Bays with X-bracing on all four faces and horizontal struts; concrete footings under the legs.
 */
const TOWER3S_H = 60
function tower3s() {
  const m = new Mesh()
  const H = TOWER3S_H, b = 3.4, t = 1.5, bays = 9
  const half = (y) => b + (t - b) * (y / H)
  // Bays get shorter towards the top.
  const ys = Array.from({ length: bays + 1 }, (_, i) => H * (1 - (1 - i / bays) ** 1.25))
  const P = (sx, sz, y) => [sx * half(y), y, sz * half(y)]
  const corners = [[1, 1], [1, -1], [-1, -1], [-1, 1]]
  for (const [sx, sz] of corners) {
    m.beam(P(sx, sz, -0.3), P(sx, sz, H), 0.42, C.galv) // legs
    m.box([sx * b, -0.6, sz * b], [1.6, 1.4, 1.6], C.concrete) // footings
  }
  for (let i = 0; i < bays; i++) {
    const y0 = ys[i], y1 = ys[i + 1]
    for (let k = 0; k < 4; k++) {
      const [ax, az] = corners[k], [bx, bz] = corners[(k + 1) % 4]
      m.beam(P(ax, az, y1), P(bx, bz, y1), 0.2, C.galv) // horizontal strut
      m.beam(P(ax, az, y0), P(bx, bz, y1), 0.14, C.galv) // X-bracing
      m.beam(P(bx, bz, y0), P(ax, az, y1), 0.14, C.galv)
    }
    // Plan bracing every other bay.
    if (i % 2 === 1) { m.beam(P(1, 1, y1), P(-1, -1, y1), 0.12, C.galv); m.beam(P(1, -1, y1), P(-1, 1, y1), 0.12, C.galv) }
  }
  // Ladder up one face (rails only; rungs would stretch with the height scaling).
  for (const z of [-0.25, 0.25]) m.beam([-(b + 0.25), 0, z], [-(t + 0.25), H, z], 0.07, C.steelDark)
  return m
}

/**
 * Eiger Express tower head (origin = the app's head point, track ropes 0.5 m above): a deep lattice
 * crossarm across the top of the tower, long track-rope saddles for the two track ropes on each
 * side, a haul-rope sheave train between them, platforms with handrails, and the red aviation ball.
 */
function head3s() {
  const m = new Mesh()
  const g = 8.4 / 2, tr = 0.3, w = g + 1.4
  // Crossarm: two lattice chords (top and bottom), with verticals and diagonals.
  for (const sx of [-0.9, 0.9]) {
    m.beam([sx, -0.2, -w], [sx, -0.2, w], 0.3, C.galv)
    m.beam([sx, -1.7, -t3(w)], [sx, -1.7, t3(w)], 0.3, C.galv)
    for (let i = -4; i <= 4; i++) {
      const z = (i / 4) * t3(w)
      m.beam([sx, -1.7, z], [sx, -0.2, z * w / t3(w)], 0.14, C.galv)
      if (i < 4) m.beam([sx, -1.7, z], [sx, -0.2, ((i + 1) / 4) * w], 0.1, C.galv)
    }
  }
  for (let i = -4; i <= 4; i++) m.beam([-0.9, -0.2, (i / 4) * w], [0.9, -0.2, (i / 4) * w], 0.12, C.galv) // cross ties
  // Connection to the tower top (half-width 1.5 m).
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) m.beam([sx * 1.5, -3.2, sz * 1.5], [sx * 0.9, -1.7, sz * 1.5], 0.3, C.galv)
  for (const sz of [-1, 1]) {
    const z = sz * g
    // Saddle support frame and the two long track-rope saddles (curved shoes, ≈ 7 m).
    m.box([0, 0.0, z], [1.2, 0.3, 1.2], C.steelDark)
    for (const o of [-tr, tr]) {
      const N = 8, L = 7.0
      for (let i = 0; i < N; i++) {
        const x0 = -L / 2 + (L * i) / N, x1 = -L / 2 + (L * (i + 1)) / N
        const y = (x) => 0.38 - 0.012 * x * x // gentle curve, rope bears on the top
        m.beam([x0, y(x0), z + o], [x1, y(x1), z + o], 0.14, C.galv, 0.22)
      }
      m.beam([-2.6, 0.0, z + o], [2.6, 0.0, z + o], 0.1, C.steelDark) // stays to the frame
    }
    // Haul-rope sheave train between the track ropes, 0.32 m lower.
    m.box([0, 0.0, z], [2.6, 0.12, 0.12], C.steelDark)
    for (let i = 0; i < 4; i++) {
      const x = -1.05 + i * 0.7
      m.cylinder([x, 0.06, z], 0.16, 0.06, 'z', C.wheel, 12)
      for (const fz of [-0.045, 0.045]) m.cylinder([x, 0.06, z + fz], 0.19, 0.02, 'z', C.sheave, 12)
    }
    // Platform under each saddle, with handrails on the outside.
    m.box([0, -0.25, z], [4.2, 0.06, 1.8], C.grating)
    for (const sx of [-1, 1]) m.box([sx * 2.1, 0.3, z], [0.04, 1.1, 1.8], C.yellow)
    m.box([0, 0.85, z + sz * 0.9], [4.2, 0.04, 0.04], C.yellow)
    m.box([0, 0.3, z + sz * 0.9], [4.2, 0.03, 0.03], C.yellow)
    for (let k = 0; k <= 4; k++) m.box([-2.1 + k * 1.05, 0.3, z + sz * 0.9], [0.04, 1.1, 0.04], C.yellow)
  }
  // Aviation mast with the red ball in the middle.
  m.beam([0, -0.2, 0], [0, 3.2, 0], 0.12, C.galv)
  m.cylinder([0, 3.5, 0], 0.4, 0.8, 'y', C.red, 12, 0.4)
  m.cylinder([0, 3.1, 0], 0.4, 0.8, 'y', C.red, 12, 0.05)
  return m
}
function t3(w) { return w * 0.55 }

function chair() {
  const m = new Mesh()
  m.box([0, -0.12, 0], [0.55, 0.3, 0.3], C.steelDark) // grip
  m.box([0, -1.25, 0], [0.11, 2.3, 0.11], C.steel) // hanger
  m.box([-0.28, -2.35, 0], [0.09, 0.09, 2.3], C.steel) // top bar
  for (const z of [-1.12, 1.12]) {
    m.box([-0.28, -2.7, z], [0.08, 0.75, 0.08], C.steel) // side frames
    m.box([0.02, -2.72, z], [0.62, 0.06, 0.07], C.steel) // armrests
  }
  m.box([0.05, -3.02, 0], [0.62, 0.12, 2.24], C.cushion) // seat
  m.box([-0.27, -2.7, 0], [0.12, 0.6, 2.2], C.cushion) // backrest
  m.box([0.32, -2.3, 0], [0.06, 0.06, 2.24], C.graphite) // safety bar, raised
  for (const z of [-0.6, 0.6]) m.box([0.48, -3.15, z], [0.06, 0.5, 0.06], C.graphite)
  m.box([0.52, -3.4, 0], [0.18, 0.05, 1.7], C.graphite) // footrest
  return m
}

/** Gondola cabin; `s` scales the cabin body (3S cabins are larger). */
function gondola(s = 1, bodyColor = C.gondola) {
  const m = new Mesh()
  const L = 1.9 * s
  const W = 1.8 * s
  const top = -1.8 * Math.sqrt(s)
  m.box([0, -0.15, 0], [0.8 * s, 0.32, 0.4 * s], C.steelDark) // grip / carriage
  m.box([0, (top - 0.15) / 2, 0], [0.1, -top - 0.15, 0.1], C.steel) // hanger
  m.box([0, top + 0.05, 0], [0.12, 0.12, 0.9 * s], C.steel)
  const H = 2.3 * s
  m.box([0, top - 0.12, 0], [L + 0.05, 0.24, W + 0.05], C.roof) // roof
  m.box([0, top - 0.24 - 0.42 * H / 2, 0], [L - 0.04, 0.42 * H, W - 0.04], C.glass) // windows
  const lowerH = H - 0.24 - 0.42 * H
  m.box([0, top - 0.24 - 0.42 * H - lowerH / 2, 0], [L, lowerH, W], bodyColor) // body
  m.box([0, top - H - 0.03, 0], [L - 0.1, 0.06, W - 0.1], C.graphite) // floor
  return m
}

function cableCar() {
  const m = new Mesh()
  m.box([0, -0.3, 0], [4.6, 0.7, 1.3], C.steelDark) // carriage
  for (const x of [-1.6, -0.55, 0.55, 1.6]) m.cylinder([x, 0.05, 0], 0.3, 1.45, 'z', C.wheel, 12)
  for (const x of [-1.3, 1.3]) m.box([x, -2.3, 0], [0.18, 3.6, 0.18], C.steel) // hanger arms
  m.box([0, -4.05, 0], [3.0, 0.2, 0.3], C.steel)
  m.box([0, -4.3, 0], [7.2, 0.4, 3.3], C.silver) // roof
  m.box([0, -5.15, 0], [7.0, 1.3, 3.1], C.glass) // windows
  m.box([0, -5.9, 0], [7.1, 0.22, 3.2], C.red) // stripe
  m.box([0, -6.5, 0], [7.1, 1.0, 3.2], C.silver) // body
  return m
}

function tbar() {
  const m = new Mesh()
  m.box([0, -0.3, 0], [0.3, 0.6, 0.25], C.graphite) // spring box
  m.box([0, -3.1, 0], [0.06, 5.0, 0.06], C.steel) // pole
  m.box([0, -5.65, 0], [0.09, 0.09, 1.15], C.graphite) // T-bar
  m.box([0, -5.6, 0], [0.12, 0.25, 0.12], C.yellow)
  return m
}

// ── Write ──────────────────────────────────────────────────────────────────────────────

fs.mkdirSync(OUT, { recursive: true })
const results = [
  writeGlb('pylon-tube', pylonTube()),
  writeGlb('pylon-base', pylonBase()),
  writeGlb('tower-3s', tower3s()),
  writeGlb('head-chair', pylonHead(5.0, 0.7, 3.2, 6)),
  writeGlb('head-gondola', pylonHead(6.2, 0.9, 4.2, 8)),
  writeGlb('head-gondola-f', pylonHead(5.6, 0.85, 4.0, 8)),
  writeGlb('head-drag', pylonHead(2.6, 0.4, 1.4, 3, false)),
  writeGlb('head-cablecar', pylonHead(10, 1.6, 6.0, 8)),
  writeGlb('head-3s', head3s()),
  writeGlb('chair', chair()),
  writeGlb('gondola', gondola(1)),
  writeGlb('cablecar', cableCar()),
  writeGlb('tbar', tbar()),
]
for (const r of results) console.log(`${r.name.padEnd(14)} ${String(r.tris).padStart(5)} triangles  ${(r.bytes / 1024).toFixed(1)} KB`)
