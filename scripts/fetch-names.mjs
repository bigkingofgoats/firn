// Extracts map names (peaks, villages, passes, glaciers, valleys, lakes, rivers) for the app region
// from the swisstopo base map vector tiles downloaded by scripts/relief/fetch.mjs, and writes
// public/data/names.json for the label layer.
// Usage: node scripts/fetch-names.mjs
import fs from 'node:fs'
import path from 'node:path'
import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { RAW, REGION_DEG, ROOT } from './relief/common.mjs'

const M = 0.03 // degrees of margin around the region
const inRegion = (lat, lon) =>
  lat > REGION_DEG.south - M && lat < REGION_DEG.north + M && lon > REGION_DEG.west - M && lon < REGION_DEG.east + M

const points = new Map() // key -> point
const lineParts = new Map() // `${kind}|${name}` -> [[lon,lat]...][]

const dir = path.join(RAW, 'vt')
for (const f of fs.readdirSync(dir)) {
  if (!f.startsWith('base-')) continue
  const [, z, x, y] = f.replace('.pbf', '').split('-').map(Number)
  const tile = new VectorTile(new PbfReader(fs.readFileSync(path.join(dir, f))))
  const n = 2 ** z
  const toLL = (p, extent) => [
    ((x + p.x / extent) / n) * 360 - 180,
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + p.y / extent)) / n))) * 180) / Math.PI,
  ]

  const eachPoint = (layerName, fn) => {
    const L = tile.layers[layerName]
    if (!L) return
    for (let i = 0; i < L.length; i++) {
      const ft = L.feature(i)
      if (ft.type !== 1) continue
      const p = ft.loadGeometry()[0][0]
      // Ignore copies in the tile buffer; the neighbouring tile owns them.
      if (p.x < 0 || p.y < 0 || p.x >= L.extent || p.y >= L.extent) continue
      const [lon, lat] = toLL(p, L.extent)
      if (!inRegion(lat, lon)) continue
      const name = ft.properties['name:de'] ?? ft.properties.name
      if (name) fn(ft.properties, name, lat, lon)
    }
  }
  const eachLine = (layerName, fn) => {
    const L = tile.layers[layerName]
    if (!L) return
    for (let i = 0; i < L.length; i++) {
      const ft = L.feature(i)
      if (ft.type !== 2) continue
      const name = ft.properties['name:de'] ?? ft.properties.name
      if (!name) continue
      const E = L.extent
      const inside = (p) => p.x >= 0 && p.y >= 0 && p.x <= E && p.y <= E
      // Point where segment a→b crosses the tile border (a inside, b outside or the reverse).
      const cross = (a, b) => {
        let t = 1
        for (const [v0, v1] of [[a.x, b.x], [a.y, b.y]])
          for (const edge of [0, E])
            if ((v0 - edge) * (v1 - edge) < 0) t = Math.min(t, (edge - v0) / (v1 - v0))
        return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
      }
      for (const line of ft.loadGeometry()) {
        // Keep only the part inside this tile (buffers overlap with neighbours), cut exactly at
        // the tile border so pieces from neighbouring tiles meet end to end.
        let run = []
        for (let k = 0; k < line.length; k++) {
          const p = line[k]
          const prev = line[k - 1]
          if (inside(p)) {
            if (!run.length && prev && !inside(prev)) run.push(toLL(cross(p, prev), E))
            run.push(toLL(p, E))
          } else if (run.length) {
            run.push(toLL(cross(prev, p), E))
            if (run.length > 1) fn(ft.properties, name, run)
            run = []
          }
        }
        if (run.length > 1) fn(ft.properties, name, run)
      }
    }
  }

  eachPoint('mountain_peak', (p, name, lat, lon) => {
    const cls = p.class
    let kind
    if (cls === 'saddle' || cls === 'mountain_pass') kind = 'pass'
    else if (cls === 'alpine_peak' || cls === 'main_peak' || cls === 'peak') kind = 'peak'
    else return
    const ele = p.ele ?? null
    // Tier 1: the big names, visible from far; 3: minor tops, only close up.
    const tier =
      kind === 'pass'
        ? cls === 'mountain_pass'
          ? 2
          : 3
        : cls === 'alpine_peak' || ele >= 3400
          ? 1
          : cls === 'main_peak' && ele >= 2300
            ? 2
            : 3
    points.set(`peak|${p.feature_id ?? name}`, { kind, name, lat, lon, ele, tier })
  })
  eachPoint('place', (p, name, lat, lon) => {
    if (p.class !== 'village' && p.class !== 'hamlet') return
    points.set(`place|${p.feature_id ?? name}`, { kind: 'village', name, lat, lon, tier: p.class === 'village' ? 2 : 3 })
  })
  eachPoint('area_name', (p, name, lat, lon) => {
    const sub = p.subclass
    if (sub !== 'glacier' && sub !== 'main_valley' && sub !== 'valley') return
    const kind = sub === 'glacier' ? 'glacier' : 'valley'
    const size = p.size ?? 1
    const tier = sub === 'main_valley' || size >= 3 ? 1 : size >= 2 ? 2 : 3
    points.set(`area|${p.feature_id ?? name}`, { kind, name, lat, lon, tier, dir: p.direction ?? null })
  })
  eachPoint('water_name', (p, name, lat, lon) => {
    if (p.class !== 'lake') return
    const size = p.size ?? 0
    points.set(`lake|${name}|${lat.toFixed(3)}`, { kind: 'lake', name, lat, lon, tier: size >= 3 ? 1 : size >= 1 ? 2 : 3 })
  })
  eachLine('waterway', (p, name, coords) => {
    if (p.class !== 'river') return
    const key = `river|${name}`
    if (!lineParts.has(key)) lineParts.set(key, [])
    lineParts.get(key).push(coords)
  })
  eachLine('water_name', (p, name, coords) => {
    if (p.class !== 'lake') return
    const key = `lake|${name}`
    if (!lineParts.has(key)) lineParts.set(key, [])
    lineParts.get(key).push(coords)
  })
}

// --- Join line pieces into long chains (pieces meet where tiles meet).
const R = 6371000
const dist = (a, b) => {
  const dx = ((b[0] - a[0]) * Math.PI * R * Math.cos((a[1] * Math.PI) / 180)) / 180
  const dy = ((b[1] - a[1]) * Math.PI * R) / 180
  return Math.hypot(dx, dy)
}
const length = (c) => c.reduce((s, p, i) => (i ? s + dist(c[i - 1], p) : 0), 0)

function chain(parts) {
  const pool = parts.map((p) => p.slice())
  const out = []
  while (pool.length) {
    let cur = pool.shift()
    let grew = true
    while (grew) {
      grew = false
      for (let i = 0; i < pool.length; i++) {
        const p = pool[i]
        const [a0, a1] = [cur[0], cur[cur.length - 1]]
        const [b0, b1] = [p[0], p[p.length - 1]]
        const tol = 3
        if (dist(a1, b0) < tol) cur = cur.concat(p.slice(1))
        else if (dist(a1, b1) < tol) cur = cur.concat(p.slice(0, -1).reverse())
        else if (dist(a0, b1) < tol) cur = p.concat(cur.slice(1))
        else if (dist(a0, b0) < tol) cur = p.slice(1).reverse().concat(cur)
        else continue
        pool.splice(i, 1)
        grew = true
        break
      }
    }
    out.push(cur)
  }
  return out
}

/** Resamples a line to points every `step` metres (smooth enough for glyph placement). */
function resample(c, step) {
  const out = [c[0]]
  let carry = 0
  for (let i = 1; i < c.length; i++) {
    const d = dist(c[i - 1], c[i])
    let t = step - carry
    while (t <= d) {
      const f = t / d
      out.push([c[i - 1][0] + (c[i][0] - c[i - 1][0]) * f, c[i - 1][1] + (c[i][1] - c[i - 1][1]) * f])
      t += step
    }
    carry = (carry + d) % step
  }
  return out
}

const lines = []
for (const [key, parts] of lineParts) {
  const [kind, name] = key.split('|')
  for (const c of chain(parts)) {
    const len = length(c)
    if (len < (kind === 'river' ? 1500 : 800)) continue
    if (!c.some(([lon, lat]) => inRegion(lat, lon))) continue
    const r = (v) => Math.round(v * 1e6) / 1e6
    lines.push({ kind, name, length: Math.round(len), coords: resample(c, 25).map(([lon, lat]) => [r(lon), r(lat)]) })
  }
}

const pts = [...points.values()].map((p) => ({ ...p, lat: Math.round(p.lat * 1e6) / 1e6, lon: Math.round(p.lon * 1e6) / 1e6 }))
const out = { source: 'swisstopo base map (vector tiles)', points: pts, lines }
const file = path.join(ROOT, 'public/data/names.json')
fs.writeFileSync(file, JSON.stringify(out))
const count = (arr) => arr.reduce((m, p) => ((m[`${p.kind}${p.tier ? p.tier : ''}`] = (m[`${p.kind}${p.tier ? p.tier : ''}`] ?? 0) + 1), m), {})
console.log('points', count(pts))
console.log('lines', lines.map((l) => `${l.kind}:${l.name} ${(l.length / 1000).toFixed(1)}km`).join(', '))
console.log(`${(fs.statSync(file).size / 1024).toFixed(0)} KB -> ${file}`)
