// Turns swissBUILDINGS3D 3.0 (data/raw/b3/*.gml, from fetch.mjs) into a 3D Tiles tileset for the
// app: public/tiles/buildings/tileset.json.
//
// Geometry: the "separate elements" variant of each building (roofs with their overhangs, and
// walls; footprints are left out, nobody sees them). Every vertex carries two extra values for the
// app's clay shader (buildingShader.ts):
//   _HAG   height above the building's lowest ground point, in metres (storeys, base shadow)
//   _INFO  x: 1 roof / 0 wall, y: a random number per building (colour and window variation),
//          z: 1 when the building is big enough to have windows drawn
//
// Tiles: one .glb per km square with every building whose centre lies in it, shown within ~4 km.
// Further out, one .glb per 4 km square with only the larger buildings stands in for them.
//
// Run: node scripts/buildings/build-tiles.mjs
import fs from 'node:fs'
import path from 'node:path'
import earcut from 'earcut'
import { ROOT, REGION_LV95, toWGS84 } from '../relief/common.mjs'
import { hash } from '../trees/detect.mjs'

const IN = path.join(ROOT, 'data', 'raw', 'b3')
const OUT = path.join(ROOT, 'public', 'tiles', 'buildings')
/** Error of a 4 km square's stand-in: the full buildings take over within ~4 km (High). */
const FAR_ERROR = 40
/** Error of the nodes above: the stand-ins show within ~20 km (High). */
const TOP_ERROR = 220
/** Buildings in the far stand-ins: at least this footprint (m²) or this tall (m). */
const FAR_MIN_AREA = 90
const FAR_MIN_HEIGHT = 9
/** Windows are drawn on buildings at least this tall (m) with at least this footprint (m²). */
const WINDOW_MIN_HEIGHT = 4.5
const WINDOW_MIN_AREA = 40

// ── Parse ─────────────────────────────────────────────────────────────────────────────

const R = REGION_LV95
/** Buildings replaced by hand-built models (scripts/terminal): left out of the tiles. */
const REPLACED = (() => {
  try { return JSON.parse(fs.readFileSync('public/models/terminal/terminal.json', 'utf8')).buildings } catch { return [] }
})()
/** Buildings by km square: key "e-n" (km) → list of { tris: { roof: [], wall: [] }, ... }. */
const byKm = new Map()
let nBuildings = 0
let nTris = 0

function polygonsIn(block) {
  const out = []
  for (const m of block.matchAll(/<gml:posList>([^<]*)<\/gml:posList>/g)) {
    const v = m[1].trim().split(/\s+/).map(Number)
    const ring = []
    for (let i = 0; i + 2 < v.length; i += 3) ring.push([v[i], v[i + 1], v[i + 2]])
    if (ring.length > 3) ring.pop() // closing point
    if (ring.length >= 3) out.push(ring)
  }
  return out
}

/** Triangulates a planar 3D ring (projected onto its dominant plane). */
function triangulate(ring) {
  if (ring.length === 3) return [ring]
  let nx = 0, ny = 0, nz = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    nx += (a[1] - b[1]) * (a[2] + b[2])
    ny += (a[2] - b[2]) * (a[0] + b[0])
    nz += (a[0] - b[0]) * (a[1] + b[1])
  }
  const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz)
  const [i0, i1] = az >= ax && az >= ay ? [0, 1] : ax >= ay ? [1, 2] : [0, 2]
  const flat = ring.flatMap((p) => [p[i0], p[i1]])
  const idx = earcut(flat)
  const tris = []
  for (let k = 0; k < idx.length; k += 3) tris.push([ring[idx[k]], ring[idx[k + 1]], ring[idx[k + 2]]])
  return tris
}

function parseSheet(file) {
  const s = fs.readFileSync(file, 'utf8')
  for (const m of s.matchAll(/<bldg:Building gml:id="([^"]+)">([\s\S]*?)<\/bldg:Building>/g)) {
    const [, id, body] = m
    if (body.includes('<gen:value>Gebaeude unsichtbar</gen:value>')) continue
    if (REPLACED.some((r) => id.endsWith(r))) continue
    const roof = []
    const wall = []
    let groundZ = Infinity
    let area = 0
    for (const sm of body.matchAll(/<bldg:(RoofSurface|WallSurface|GroundSurface)\b[^>]*>([\s\S]*?)<\/bldg:\1>/g)) {
      for (const ring of polygonsIn(sm[2])) {
        if (sm[1] === 'GroundSurface') {
          for (const p of ring) groundZ = Math.min(groundZ, p[2])
          for (const t of triangulate(ring))
            area += Math.abs((t[1][0] - t[0][0]) * (t[2][1] - t[0][1]) - (t[2][0] - t[0][0]) * (t[1][1] - t[0][1])) / 2
          continue
        }
        const list = sm[1] === 'RoofSurface' ? roof : wall
        list.push(...triangulate(ring))
      }
    }
    if (!roof.length && !wall.length) continue
    let ce = 0, cn = 0, n = 0, top = -Infinity, minZ = Infinity
    for (const t of [...roof, ...wall]) for (const p of t) { ce += p[0]; cn += p[1]; n++; top = Math.max(top, p[2]); minZ = Math.min(minZ, p[2]) }
    ce /= n
    cn /= n
    if (ce < R.e0 || ce >= R.e1 || cn < R.n0 || cn >= R.n1) continue
    if (!Number.isFinite(groundZ)) groundZ = minZ
    const height = top - groundZ
    const rand = hash(Math.round(ce), Math.round(cn), 7)
    const key = `${Math.floor(ce / 1000)}-${Math.floor(cn / 1000)}`
    if (!byKm.has(key)) byKm.set(key, [])
    byKm.get(key).push({
      id,
      roof,
      wall,
      groundZ,
      rand,
      windows: height >= WINDOW_MIN_HEIGHT && area >= WINDOW_MIN_AREA ? 1 : 0,
      far: area >= FAR_MIN_AREA || height >= FAR_MIN_HEIGHT,
      ce,
      cn,
    })
    nBuildings++
    nTris += roof.length + wall.length
  }
}

// ── Geodesy (as in the tree tiles) ────────────────────────────────────────────────────

const A = 6378137
const F = 1 / 298.257223563
const E2 = F * (2 - F)
function ecef(lonDeg, latDeg, h) {
  const lon = (lonDeg * Math.PI) / 180
  const lat = (latDeg * Math.PI) / 180
  const N = A / Math.sqrt(1 - E2 * Math.sin(lat) ** 2)
  return [(N + h) * Math.cos(lat) * Math.cos(lon), (N + h) * Math.cos(lat) * Math.sin(lon), (N * (1 - E2) + h) * Math.sin(lat)]
}
function enuMatrix(lonDeg, latDeg, h) {
  const lon = (lonDeg * Math.PI) / 180
  const lat = (latDeg * Math.PI) / 180
  const east = [-Math.sin(lon), Math.cos(lon), 0]
  const north = [-Math.sin(lat) * Math.cos(lon), -Math.sin(lat) * Math.sin(lon), Math.cos(lat)]
  const up = [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)]
  return [...east, 0, ...north, 0, ...up, 0, ...ecef(lonDeg, latDeg, h), 1]
}
function metresPerDegree(latDeg) {
  const p = (latDeg * Math.PI) / 180
  return {
    kx: 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p),
    ky: 111132.954 - 559.822 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p),
  }
}
const rad = (d) => (d * Math.PI) / 180

// ── glTF ──────────────────────────────────────────────────────────────────────────────

/** Writes one .glb holding the buildings, positioned in the ENU frame at (eC, nC, h0). */
function writeGlb(file, buildings, eC, nC, h0) {
  const c = toWGS84(eC, nC)
  const { kx, ky } = metresPerDegree(c.lat)
  const pos = []
  const hag = []
  const info = []
  const index = []
  const seen = new Map()
  let minZ = Infinity
  let maxZ = -Infinity
  const vert = (p, b, kind) => {
    const key = `${p[0].toFixed(3)},${p[1].toFixed(3)},${p[2].toFixed(3)},${kind},${b.id}`
    let i = seen.get(key)
    if (i === undefined) {
      const g = toWGS84(p[0], p[1])
      const east = (g.lon - c.lon) * kx
      const north = (g.lat - c.lat) * ky
      const up = p[2] - h0 - (east * east + north * north) / (2 * A)
      i = pos.length / 3
      pos.push(east, up, -north) // glTF is Y-up: x = east, y = up, z = −north
      hag.push(p[2] - b.groundZ)
      info.push(kind, b.rand, b.windows)
      seen.set(key, i)
      minZ = Math.min(minZ, p[2])
      maxZ = Math.max(maxZ, p[2])
    }
    return i
  }
  for (const b of buildings) {
    for (const [list, kind] of [[b.roof, 1], [b.wall, 0]])
      for (const t of list) {
        const a = vert(t[0], b, kind)
        const bb = vert(t[1], b, kind)
        const cc = vert(t[2], b, kind)
        if (a !== bb && bb !== cc && a !== cc) index.push(a, bb, cc)
      }
  }

  const chunks = []
  const views = []
  const accessors = []
  let offset = 0
  const add = (typed, type, count, componentType, extra = {}, target) => {
    const buf = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength)
    const pad = (4 - (buf.length % 4)) % 4
    views.push({ buffer: 0, byteOffset: offset, byteLength: buf.length, ...(target ? { target } : {}) })
    chunks.push(buf, Buffer.alloc(pad))
    offset += buf.length + pad
    accessors.push({ bufferView: views.length - 1, componentType, count, type, ...extra })
    return accessors.length - 1
  }
  const P = new Float32Array(pos)
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < pos.length; i++) {
    min[i % 3] = Math.min(min[i % 3], pos[i])
    max[i % 3] = Math.max(max[i % 3], pos[i])
  }
  const nv = pos.length / 3
  const big = nv > 65535
  const attributes = {
    POSITION: add(P, 'VEC3', nv, 5126, { min, max }, 34962),
    _HAG: add(new Float32Array(hag), 'SCALAR', nv, 5126, {}, 34962),
    _INFO: add(new Float32Array(info), 'VEC3', nv, 5126, {}, 34962),
  }
  const indices = add(big ? new Uint32Array(index) : new Uint16Array(index), 'SCALAR', index.length, big ? 5125 : 5123, {}, 34963)
  const gltf = {
    asset: { version: '2.0', generator: 'firn buildings' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes, indices, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.9 }, doubleSided: true }],
    accessors,
    bufferViews: views,
    buffers: [{ byteLength: offset }],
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
  return { minZ, maxZ, transform: enuMatrix(c.lon, c.lat, h0), tris: index.length / 3 }
}

/** Bounding region of an LV95 box (metres) with heights. */
function regionOf(e0, n0, e1, n1, z0, z1) {
  const sw = toWGS84(e0, n0), se = toWGS84(e1, n0), nw = toWGS84(e0, n1), ne = toWGS84(e1, n1)
  return [
    rad(Math.min(sw.lon, nw.lon)),
    rad(Math.min(sw.lat, se.lat)),
    rad(Math.max(ne.lon, se.lon)),
    rad(Math.max(ne.lat, nw.lat)),
    z0 - 5,
    z1 + 5,
  ]
}
function union(rs) {
  const lo = (k) => Math.min(...rs.map((r) => r[k]))
  const hi = (k) => Math.max(...rs.map((r) => r[k]))
  return [lo(0), lo(1), hi(2), hi(3), lo(4), hi(5)]
}

// ── Build ─────────────────────────────────────────────────────────────────────────────

const t0 = Date.now()
const sheets = fs.readdirSync(IN).filter((f) => f.endsWith('.gml'))
if (!sheets.length) throw new Error(`No .gml sheets in ${IN}: run node scripts/buildings/fetch.mjs first (it unpacks the zips)`)
for (const f of sheets) parseSheet(path.join(IN, f))
console.log(`parsed ${sheets.length} sheets: ${nBuildings} buildings, ${nTris} triangles (${((Date.now() - t0) / 1000).toFixed(0)} s)`)

fs.rmSync(OUT, { recursive: true, force: true })
fs.mkdirSync(OUT, { recursive: true })

// km leaves
const leaves = []
for (const [key, list] of byKm) {
  const [e, n] = key.split('-').map(Number)
  const h0 = list.reduce((s, b) => s + b.groundZ, 0) / list.length
  const name = `${e}-${n}.glb`
  const r = writeGlb(path.join(OUT, name), list, e * 1000 + 500, n * 1000 + 500, h0)
  leaves.push({ e, n, list, node: { boundingVolume: { region: regionOf(e * 1000, n * 1000, e * 1000 + 1000, n * 1000 + 1000, r.minZ, r.maxZ) }, geometricError: 0, transform: r.transform, content: { uri: name } } })
}

// 4 km stand-ins with the larger buildings, refined into their km leaves
const fours = new Map()
for (const l of leaves) {
  const k = `${Math.floor(l.e / 4) * 4}-${Math.floor(l.n / 4) * 4}`
  if (!fours.has(k)) fours.set(k, [])
  fours.get(k).push(l)
}
const fourNodes = []
for (const [key, ls] of fours) {
  const [e4, n4] = key.split('-').map(Number)
  const region = union(ls.map((l) => l.node.boundingVolume.region))
  const big = ls.flatMap((l) => l.list.filter((b) => b.far))
  const node = { boundingVolume: { region }, geometricError: FAR_ERROR, refine: 'REPLACE', children: ls.map((l) => l.node) }
  if (big.length) {
    const name = `far-${e4}-${n4}.glb`
    const h0 = big.reduce((s, b) => s + b.groundZ, 0) / big.length
    const r = writeGlb(path.join(OUT, name), big, e4 * 1000 + 2000, n4 * 1000 + 2000, h0)
    // A tile's transform also applies to its children, so the km leaves sit under a tile that
    // undoes it again.
    node.content = { uri: name }
    node.transform = r.transform
    node.children = [{ boundingVolume: { region }, geometricError: FAR_ERROR, refine: 'REPLACE', transform: invert(r.transform), children: ls.map((l) => l.node) }]
  }
  fourNodes.push({ e: e4 / 4, n: n4 / 4, node, region })
}

/** Inverse of a rigid column-major 4×4 transform (rotation + translation). */
function invert(m) {
  const r = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0]
  const t = [m[12], m[13], m[14]]
  const ti = [0, 1, 2].map((i) => -(r[i] * t[0] + r[i + 4] * t[1] + r[i + 8] * t[2]))
  return [...r, ...ti, 1]
}

// Quadtree over the 4 km squares.
function buildTree(items, e0, n0, size) {
  const mine = items.filter((l) => l.e >= e0 && l.e < e0 + size && l.n >= n0 && l.n < n0 + size)
  if (!mine.length) return null
  if (size === 1) return { node: mine[0].node, region: mine[0].region }
  const half = size / 2
  const kids = [
    buildTree(mine, e0, n0, half),
    buildTree(mine, e0 + half, n0, half),
    buildTree(mine, e0, n0 + half, half),
    buildTree(mine, e0 + half, n0 + half, half),
  ].filter(Boolean)
  const region = union(kids.map((k) => k.region))
  return { node: { boundingVolume: { region }, geometricError: TOP_ERROR, refine: 'REPLACE', children: kids.map((k) => k.node) }, region }
}
const fe0 = Math.min(...fourNodes.map((f) => f.e))
const fn0 = Math.min(...fourNodes.map((f) => f.n))
let size = 1
while (fe0 + size <= Math.max(...fourNodes.map((f) => f.e)) || fn0 + size <= Math.max(...fourNodes.map((f) => f.n))) size *= 2
const root = buildTree(fourNodes, fe0, fn0, size)
fs.writeFileSync(path.join(OUT, 'tileset.json'), JSON.stringify({ asset: { version: '1.1', gltfUpAxis: 'Y' }, geometricError: TOP_ERROR, root: root.node }))
const bytes = fs.readdirSync(OUT).reduce((s, f) => s + fs.statSync(path.join(OUT, f)).size, 0)
console.log(`${leaves.length} km tiles, ${fourNodes.length} far tiles, ${(bytes / 1e6).toFixed(1)} MB (${((Date.now() - t0) / 1000).toFixed(0)} s)`)
