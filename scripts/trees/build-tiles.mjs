// Packs the detected trees (data/trees/*.json, from detect.mjs) into a 3D Tiles tileset for the app:
// public/tiles/trees/tileset.json and one .glb per km square. Each .glb holds three low-poly tree
// models (spruce, larch, broadleaf), each drawn once per tree with GPU instancing
// (EXT_mesh_gpu_instancing). The quadtree's geometric errors make trees load only near the camera.
//
// Vertex colours carry the summer colour; their alpha says which part a vertex belongs to
// (0.1 trunk, 0.4 spruce, 0.7 larch, 1.0 broadleaf), so the app's shader can paint winter.
//
// Run: node scripts/trees/build-tiles.mjs
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, toWGS84 } from '../relief/common.mjs'
import { hash } from './detect.mjs'

const IN = path.join(ROOT, 'data', 'trees')
const OUT = path.join(ROOT, 'public', 'tiles', 'trees')
/** Geometric error of every inner node: trees appear within roughly 1.5 km of a node's box. */
const NODE_ERROR = 28
/** Geometric error of a km square's simple trees: the detailed ones take over within ~400 m. */
const NEAR_ERROR = 10

const lin = (hex) => {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
}
const PART = { trunk: 0.1, spruce: 0.4, larch: 0.7, broadleaf: 1.0 }
const COL = { trunk: lin('#4a3b2f'), spruce: lin('#2b4834'), larch: lin('#5e7a3d'), broadleaf: lin('#567a39') }

// ── Tree models (unit height, Y up, flat shaded) ────────────────────────────────────────
// Far: the simple low-poly shapes, one per species. Near: several detailed shapes per species
// (uneven branch tiers with drooping, serrated rims; lumpy broadleaf crowns), shaded darker
// underneath and towards the trunk so a forest reads with depth even in the flat map light.

/** Small seeded random generator, so the models are the same on every build. */
function rng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

class Mesh {
  pos = []
  nrm = []
  col = []
  tri(a, b, c, part, centre, shade = 1) {
    // Face outward from a centre point, when given.
    if (centre) {
      const n0 = [
        (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
        (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
        (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
      ]
      const out = [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3 - centre[k])
      if (n0[0] * out[0] + n0[1] * out[1] + n0[2] * out[2] < 0) [b, c] = [c, b]
    }
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]
    const l = Math.hypot(...n) || 1
    n = n.map((v) => v / l)
    for (const p of [a, b, c]) {
      this.pos.push(...p)
      this.nrm.push(...n)
      this.col.push(...COL[part].map((v) => v * shade), PART[part])
    }
  }
  /** Cone (or truncated cone with r2) from y0 to y1, with a base cap. */
  cone(y0, y1, r, seg, part, phase = 0, r2 = 0) {
    for (let i = 0; i < seg; i++) {
      const a0 = phase + (i / seg) * Math.PI * 2
      const a1 = phase + ((i + 1) / seg) * Math.PI * 2
      const b0 = [Math.cos(a0) * r, y0, Math.sin(a0) * r]
      const b1 = [Math.cos(a1) * r, y0, Math.sin(a1) * r]
      if (r2 > 0) {
        const t0 = [Math.cos(a0) * r2, y1, Math.sin(a0) * r2]
        const t1 = [Math.cos(a1) * r2, y1, Math.sin(a1) * r2]
        this.tri(b0, t1, b1, part)
        this.tri(b0, t0, t1, part)
      } else {
        this.tri(b0, [0, y1, 0], b1, part)
      }
      this.tri(b0, b1, [0, y0, 0], part) // base
    }
  }
  /** Low-poly ellipsoid crown; jitter roughens it into a lump. */
  blob(cx, cy, cz, rx, ry, part, rings = 4, seg = 7, jitter = 0, rand = Math.random) {
    const grid = []
    for (let i = 0; i <= rings; i++) {
      const row = []
      for (let j = 0; j < seg; j++) {
        const v = (i / rings) * Math.PI
        const u = (j / seg) * Math.PI * 2 + (i % 2) * (Math.PI / seg)
        const k = i === 0 || i === rings ? 1 : 1 + (rand() - 0.5) * 2 * jitter
        row.push([cx + Math.sin(v) * Math.cos(u) * rx * k, cy + Math.cos(v) * ry * k, cz + Math.sin(v) * Math.sin(u) * rx * k])
      }
      grid.push(row)
    }
    for (let i = 0; i < rings; i++)
      for (let j = 0; j < seg; j++) {
        const a = grid[i][j]
        const b = grid[i][(j + 1) % seg]
        const c = grid[i + 1][j]
        const d = grid[i + 1][(j + 1) % seg]
        // Darker towards the bottom of the crown.
        const shade = 0.62 + 0.38 * (1 - (i + 0.5) / rings)
        if (i > 0) this.tri(a, b, c, part, [cx, cy, cz], shade)
        if (i < rings - 1) this.tri(b, d, c, part, [cx, cy, cz], shade)
      }
  }
  /**
   * One conifer branch tier: a serrated skirt whose tips droop, closed underneath back to the
   * trunk. Rim points alternate between branch tips and notches.
   */
  tier(yRim, yTop, r, seg, part, rand, droop, ragged) {
    const rim = []
    const phase = rand() * Math.PI * 2
    for (let k = 0; k < seg * 2; k++) {
      const a = phase + (k / (seg * 2)) * Math.PI * 2 + (rand() - 0.5) * 0.12
      const tip = k % 2 === 0
      const rr = tip ? r * (1 - ragged * 0.5 + rand() * ragged) : r * (0.66 + rand() * 0.08)
      const y = tip ? yRim - droop * rr : yRim + 0.012
      rim.push([Math.cos(a) * rr, y, Math.sin(a) * rr])
    }
    const apex = [(rand() - 0.5) * 0.01, yTop, (rand() - 0.5) * 0.01]
    const under = [0, yRim + 0.035, 0]
    const centre = [0, (yRim + yTop) / 2 - 0.05, 0]
    for (let k = 0; k < rim.length; k++) {
      const a = rim[k]
      const b = rim[(k + 1) % rim.length]
      this.tri(apex, a, b, part, [0, yRim - 0.3, 0], 1)
      this.tri(a, b, under, part, centre, 0.42) // the shaded underside
    }
  }
}

// Far models: the simple shapes.
function spruceFar() {
  const m = new Mesh()
  m.cone(0, 0.14, 0.03, 5, 'trunk', 0, 0.025)
  m.cone(0.08, 0.56, 0.21, 7, 'spruce', 0)
  m.cone(0.33, 0.8, 0.155, 7, 'spruce', 0.4)
  m.cone(0.57, 1.0, 0.1, 6, 'spruce', 0.2)
  return m
}
function larchFar() {
  const m = new Mesh()
  m.cone(0, 0.2, 0.03, 5, 'trunk', 0, 0.025)
  m.cone(0.12, 0.72, 0.17, 7, 'larch', 0)
  m.cone(0.46, 1.0, 0.11, 6, 'larch', 0.3)
  return m
}
function broadleafFar() {
  const m = new Mesh()
  m.cone(0, 0.45, 0.04, 5, 'trunk', 0, 0.03)
  m.blob(0, 0.66, 0, 0.31, 0.33, 'broadleaf')
  return m
}

// Near models.
function spruceNear(seed) {
  const rand = rng(seed)
  const m = new Mesh()
  m.cone(0, 0.2, 0.028, 6, 'trunk', 0, 0.018)
  const n = 7 + Math.floor(rand() * 3) // 7–9 tiers
  const R = 0.2 + rand() * 0.05
  const slim = 0.85 + rand() * 0.25
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1)
    const yRim = 0.07 + t * 0.78
    const r = (R * Math.pow(1 - t * 0.93, slim) + 0.018) * (0.92 + rand() * 0.16)
    const yTop = yRim + 0.17 * (1 - t * 0.45)
    m.tier(yRim, Math.min(1, yTop), r, 9, 'spruce', rand, 0.22, 0.3)
  }
  m.cone(0.9, 1.0, 0.025, 5, 'spruce', rand()) // leader shoot
  return m
}
function larchNear(seed) {
  const rand = rng(seed)
  const m = new Mesh()
  m.cone(0, 0.55, 0.03, 6, 'trunk', 0, 0.012) // trunk shows between the open tiers
  const n = 5 + Math.floor(rand() * 2)
  const R = 0.17 + rand() * 0.04
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1)
    const yRim = 0.16 + t * 0.66
    const r = (R * (1 - t * 0.85) + 0.02) * (0.85 + rand() * 0.3)
    m.tier(yRim, Math.min(1, yRim + 0.15), r, 7, 'larch', rand, 0.12, 0.55)
  }
  m.cone(0.86, 1.0, 0.022, 5, 'larch', rand())
  return m
}
function broadleafNear(seed) {
  const rand = rng(seed)
  const m = new Mesh()
  m.cone(0, 0.5, 0.042, 6, 'trunk', 0, 0.025)
  m.blob(0, 0.68, 0, 0.24, 0.24, 'broadleaf', 4, 8, 0.12, rand)
  const lumps = 4 + Math.floor(rand() * 2)
  for (let k = 0; k < lumps; k++) {
    const a = (k / lumps) * Math.PI * 2 + rand() * 0.6
    const d = 0.12 + rand() * 0.06
    const rr = 0.13 + rand() * 0.06
    m.blob(Math.cos(a) * d, 0.58 + rand() * 0.22, Math.sin(a) * d, rr, rr * 0.9, 'broadleaf', 3, 7, 0.15, rand)
  }
  return m
}

/** Model sets: index = species (0 spruce, 1 larch, 2 broadleaf), then the shapes of that species. */
const FAR = [[spruceFar()], [larchFar()], [broadleafFar()]]
const NEAR = [
  [1, 2, 3, 4].map((s) => spruceNear(100 + s)),
  [1, 2, 3].map((s) => larchNear(200 + s)),
  [1, 2, 3].map((s) => broadleafNear(300 + s)),
]

// ── Geodesy ───────────────────────────────────────────────────────────────────────────

const A = 6378137
const F = 1 / 298.257223563
const E2 = F * (2 - F)
function ecef(lonDeg, latDeg, h) {
  const lon = (lonDeg * Math.PI) / 180
  const lat = (latDeg * Math.PI) / 180
  const N = A / Math.sqrt(1 - E2 * Math.sin(lat) ** 2)
  return [(N + h) * Math.cos(lat) * Math.cos(lon), (N + h) * Math.cos(lat) * Math.sin(lon), (N * (1 - E2) + h) * Math.sin(lat)]
}
/** East-north-up frame at a point, as a column-major 4×4 matrix. */
function enuMatrix(lonDeg, latDeg, h) {
  const lon = (lonDeg * Math.PI) / 180
  const lat = (latDeg * Math.PI) / 180
  const east = [-Math.sin(lon), Math.cos(lon), 0]
  const north = [-Math.sin(lat) * Math.cos(lon), -Math.sin(lat) * Math.sin(lon), Math.cos(lat)]
  const up = [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)]
  return [...east, 0, ...north, 0, ...up, 0, ...ecef(lonDeg, latDeg, h), 1]
}
/** Metres per degree at a latitude. */
function metresPerDegree(latDeg) {
  const p = (latDeg * Math.PI) / 180
  return {
    kx: 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p),
    ky: 111132.954 - 559.822 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p),
  }
}

// ── glTF writer with GPU instancing ───────────────────────────────────────────────────

/**
 * One .glb: each model drawn once per instance. Instances are [x, y, z, quaternion, w, h, tint];
 * tint (0..65535) becomes the instance feature ID, which the app's shader turns into a colour shift.
 */
/**
 * The shapes of one model set in a shared .bin next to the tiles, so each tile only carries its
 * trees' positions and the browser loads the shapes once.
 */
function sharedModels(models, binName) {
  const chunks = []
  const parts = []
  let offset = 0
  const put = (arr) => {
    const buf = Buffer.from(new Float32Array(arr).buffer)
    const view = { byteOffset: offset, byteLength: buf.length }
    chunks.push(buf)
    offset += buf.length
    return view
  }
  for (const m of models) {
    const min = [0, 1, 2].map((k) => Math.min(...m.pos.filter((_, i) => i % 3 === k)))
    const max = [0, 1, 2].map((k) => Math.max(...m.pos.filter((_, i) => i % 3 === k)))
    parts.push({ count: m.pos.length / 3, min, max, pos: put(m.pos), nrm: put(m.nrm), col: put(m.col) })
  }
  fs.writeFileSync(path.join(OUT, binName), Buffer.concat(chunks))
  return { uri: binName, byteLength: offset, parts }
}

function writeTile(file, shared, instancesByModel) {
  const chunks = []
  const views = []
  const accessors = []
  let offset = 0
  const add = (typed, type, count, extra = {}) => {
    const buf = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength)
    const pad = (4 - (buf.length % 4)) % 4
    views.push({ buffer: 0, byteOffset: offset, byteLength: buf.length })
    chunks.push(buf, Buffer.alloc(pad))
    offset += buf.length + pad
    accessors.push({ bufferView: views.length - 1, componentType: 5126, count, type, ...extra })
    return accessors.length - 1
  }
  const ext = (view, type, count, extra = {}) => {
    views.push({ buffer: 1, ...view })
    accessors.push({ bufferView: views.length - 1, componentType: 5126, count, type, ...extra })
    return accessors.length - 1
  }
  const meshes = []
  const nodes = []
  shared.parts.forEach((m, s) => {
    const inst = instancesByModel[s]
    if (!inst.length) return
    const P = ext(m.pos, 'VEC3', m.count, { min: m.min, max: m.max })
    const N = ext(m.nrm, 'VEC3', m.count)
    const C = ext(m.col, 'VEC4', m.count)
    meshes.push({ primitives: [{ attributes: { POSITION: P, NORMAL: N, COLOR_0: C }, material: 0 }] })
    const t = new Float32Array(inst.length * 3)
    const r = new Float32Array(inst.length * 4)
    const sc = new Float32Array(inst.length * 3)
    const fid = new Float32Array(inst.length)
    inst.forEach(([x, y, z, q, w, h, tint], i) => {
      t.set([x, y, z], i * 3)
      r.set(q, i * 4)
      sc.set([w, h, w], i * 3)
      fid[i] = tint
    })
    nodes.push({
      mesh: meshes.length - 1,
      extensions: {
        EXT_mesh_gpu_instancing: {
          attributes: {
            TRANSLATION: add(t, 'VEC3', inst.length),
            ROTATION: add(r, 'VEC4', inst.length),
            SCALE: add(sc, 'VEC3', inst.length),
            _FEATURE_ID_0: add(fid, 'SCALAR', inst.length),
          },
        },
        EXT_instance_features: { featureIds: [{ featureCount: 65536, attribute: 0 }] },
      },
    })
  })
  const gltf = {
    asset: { version: '2.0', generator: 'firn trees' },
    extensionsUsed: ['EXT_mesh_gpu_instancing', 'EXT_instance_features'],
    extensionsRequired: ['EXT_mesh_gpu_instancing'],
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.95 } }],
    accessors,
    bufferViews: views,
    buffers: [{ byteLength: offset }, { uri: shared.uri, byteLength: shared.byteLength }],
  }
  let json = Buffer.from(JSON.stringify(gltf))
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)])
  const bin = Buffer.concat(chunks)
  const header = Buffer.alloc(12)
  header.writeUInt32LE(0x46546c67, 0)
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8)
  const chunk = (buf, type) => {
    const h = Buffer.alloc(8)
    h.writeUInt32LE(buf.length, 0)
    h.writeUInt32LE(type, 4)
    return Buffer.concat([h, buf])
  }
  fs.writeFileSync(file, Buffer.concat([header, chunk(json, 0x4e4f534a), chunk(bin, 0x004e4942)]))
}

// ── Tiles ─────────────────────────────────────────────────────────────────────────────

const rad = (d) => (d * Math.PI) / 180

function buildLeaf(eKm, nKm, trees) {
  // Origin: tile centre, at the mean ground height.
  const c = toWGS84(eKm * 1000 + 500, nKm * 1000 + 500)
  const h0 = trees.reduce((s, t) => s + t[2], 0) / trees.length
  const { kx, ky } = metresPerDegree(c.lat)
  const near = NEAR.flat().map(() => [])
  const far = FAR.flat().map(() => [])
  const nearFirst = [0, NEAR[0].length, NEAR[0].length + NEAR[1].length]
  let minG = Infinity
  let maxTop = -Infinity
  for (const [e, n, ground, height, sp] of trees) {
    const p = toWGS84(e, n)
    const east = (p.lon - c.lon) * kx
    const north = (p.lat - c.lat) * ky
    const drop = (east * east + north * north) / (2 * A) // earth curvature
    const up = ground - h0 - drop - 0.6 // sink the base a little under the terrain surface
    const H = (salt) => hash(Math.round(e * 10), Math.round(n * 10), salt)
    const yaw = H(11) * Math.PI * 2
    const w = height * (0.85 + H(12) * 0.3)
    // A slight lean (up to ~3°) about a random horizontal axis, after the turn about the trunk.
    const tilt = H(14) * 0.05
    const axis = H(15) * Math.PI * 2
    const qy = [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]
    const qt = [Math.cos(axis) * Math.sin(tilt / 2), 0, Math.sin(axis) * Math.sin(tilt / 2), Math.cos(tilt / 2)]
    const q = [
      qt[3] * qy[0] + qt[0] * qy[3] + qt[1] * qy[2] - qt[2] * qy[1],
      qt[3] * qy[1] - qt[0] * qy[2] + qt[1] * qy[3] + qt[2] * qy[0],
      qt[3] * qy[2] + qt[0] * qy[1] - qt[1] * qy[0] + qt[2] * qy[3],
      qt[3] * qy[3] - qt[0] * qy[0] - qt[1] * qy[1] - qt[2] * qy[2],
    ]
    const tint = Math.floor(H(16) * 65535)
    // glTF is Y-up: x = east, y = up, z = −north.
    const inst = [east, up, -north, q, w, height, tint]
    far[sp].push(inst)
    near[nearFirst[sp] + Math.floor(H(13) * NEAR[sp].length)].push(inst)
    minG = Math.min(minG, ground)
    maxTop = Math.max(maxTop, ground + height)
  }
  const name = `${eKm}-${nKm}.glb`
  const nearName = `${eKm}-${nKm}-near.glb`
  writeTile(path.join(OUT, name), SHARED.far, far)
  writeTile(path.join(OUT, nearName), SHARED.near, near)
  const sw = toWGS84(eKm * 1000, nKm * 1000)
  const ne = toWGS84(eKm * 1000 + 1000, nKm * 1000 + 1000)
  const nw = toWGS84(eKm * 1000, nKm * 1000 + 1000)
  const se = toWGS84(eKm * 1000 + 1000, nKm * 1000)
  return {
    region: [
      rad(Math.min(sw.lon, nw.lon)),
      rad(Math.min(sw.lat, se.lat)),
      rad(Math.max(ne.lon, se.lon)),
      rad(Math.max(ne.lat, nw.lat)),
      minG - 5,
      maxTop + 5,
    ],
    // The simple shapes, replaced by the detailed ones within ~400 m (High quality).
    tile: {
      boundingVolume: { region: null },
      geometricError: NEAR_ERROR,
      refine: 'REPLACE',
      transform: enuMatrix(c.lon, c.lat, h0),
      content: { uri: name },
      children: [{ boundingVolume: { region: null }, geometricError: 0, content: { uri: nearName } }],
    },
  }
}

function union(regions) {
  return [
    Math.min(...regions.map((r) => r[0])),
    Math.min(...regions.map((r) => r[1])),
    Math.max(...regions.map((r) => r[2])),
    Math.max(...regions.map((r) => r[3])),
    Math.min(...regions.map((r) => r[4])),
    Math.max(...regions.map((r) => r[5])),
  ]
}

/** Quadtree over the km squares: inner nodes have no content, only children. */
function buildTree(leaves, e0, n0, size) {
  const mine = leaves.filter((l) => l.e >= e0 && l.e < e0 + size && l.n >= n0 && l.n < n0 + size)
  if (!mine.length) return null
  if (size === 1) {
    const l = mine[0]
    l.tile.boundingVolume.region = l.region
    l.tile.children[0].boundingVolume.region = l.region
    return { node: l.tile, region: l.region }
  }
  const half = size / 2
  const kids = [
    buildTree(mine, e0, n0, half),
    buildTree(mine, e0 + half, n0, half),
    buildTree(mine, e0, n0 + half, half),
    buildTree(mine, e0 + half, n0 + half, half),
  ].filter(Boolean)
  const region = union(kids.map((k) => k.region))
  return {
    node: { boundingVolume: { region }, geometricError: NODE_ERROR, refine: 'ADD', children: kids.map((k) => k.node) },
    region,
  }
}

fs.rmSync(OUT, { recursive: true, force: true })
fs.mkdirSync(OUT, { recursive: true })
const SHARED = { far: sharedModels(FAR.flat(), 'models-far.bin'), near: sharedModels(NEAR.flat(), 'models-near.bin') }
const leaves = []
let count = 0
for (const f of fs.readdirSync(IN)) {
  const trees = JSON.parse(fs.readFileSync(path.join(IN, f), 'utf8'))
  if (!trees.length) continue
  const [e, n] = f.replace('.json', '').split('-').map(Number)
  const leaf = buildLeaf(e, n, trees)
  leaves.push({ e, n, ...leaf })
  count += trees.length
}
const e0 = Math.min(...leaves.map((l) => l.e))
const n0 = Math.min(...leaves.map((l) => l.n))
let size = 1
while (e0 + size <= Math.max(...leaves.map((l) => l.e)) || n0 + size <= Math.max(...leaves.map((l) => l.n))) size *= 2
const root = buildTree(leaves, e0, n0, size)
fs.writeFileSync(
  path.join(OUT, 'tileset.json'),
  JSON.stringify({ asset: { version: '1.1', gltfUpAxis: 'Y' }, geometricError: NODE_ERROR, root: root.node }),
)
const bytes = fs.readdirSync(OUT).reduce((s, f) => s + fs.statSync(path.join(OUT, f)).size, 0)
const tris = (set) => set.map((sp) => sp.map((m) => m.pos.length / 9).join(',')).join(' | ')
console.log(`${count} trees in ${leaves.length} tiles, ${(bytes / 1e6).toFixed(1)} MB; triangles far ${tris(FAR)}, near ${tris(NEAR)}`)
