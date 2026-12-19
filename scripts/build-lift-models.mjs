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

/** Unit pylon tube: radius 1, from y = 0 to y = 1, scaled per pylon by the app. */
function pylonTube() {
  const m = new Mesh()
  m.cylinder([0, 0.5, 0], 1, 1, 'y', C.steel, 16, 0.72)
  return m
}

/** Pylon head: crossarm with sheave trains under each cable, and a catwalk. */
function pylonHead(gauge, armDepth, sheaveLen, wheels) {
  const m = new Mesh()
  const w = gauge + 1.0
  m.box([0, 0, 0], [armDepth, 0.55, w], C.steel)
  m.box([0, -0.75, 0], [armDepth + 0.6, 0.08, w - 0.4], C.steelDark) // catwalk
  for (const z of [-gauge / 2, gauge / 2]) {
    m.box([0, 0.2, z], [sheaveLen, 0.18, 0.3], C.steelDark)
    for (let i = 0; i < wheels; i++) {
      const x = -sheaveLen / 2 + (sheaveLen / wheels) * (i + 0.5)
      m.cylinder([x, 0.35, z], 0.22, 0.14, 'z', C.wheel, 12)
    }
  }
  return m
}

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
  writeGlb('head-chair', pylonHead(5.0, 0.7, 3.2, 6)),
  writeGlb('head-gondola', pylonHead(6.2, 0.9, 4.2, 8)),
  writeGlb('head-drag', pylonHead(2.6, 0.4, 1.4, 3)),
  writeGlb('head-cablecar', pylonHead(10, 1.6, 6.0, 8)),
  writeGlb('head-3s', pylonHead(8.4, 1.6, 6.5, 10)),
  writeGlb('chair', chair()),
  writeGlb('gondola', gondola(1)),
  writeGlb('gondola-3s', gondola(1.75, C.silver)),
  writeGlb('cablecar', cableCar()),
  writeGlb('tbar', tbar()),
]
for (const r of results) console.log(`${r.name.padEnd(14)} ${String(r.tris).padStart(5)} triangles  ${(r.bytes / 1024).toFixed(1)} KB`)
