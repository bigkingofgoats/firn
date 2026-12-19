// Builds public/data/sac-routes.json: the official SAC ski touring routes in the region,
// as published by swisstopo (layer ch.swisstopo-karto.skitouren), with difficulty,
// ascent time and a link to each route's page on the SAC route portal.
// Run with: npm run data:routes
import { writeFileSync } from 'node:fs'

const OUT = 'public/data/sac-routes.json'
const REGION = { west: 7.78, east: 8.13, south: 46.5, north: 46.72 }

async function fetchAll() {
  const results = []
  for (let offset = 0; ; offset += 200) {
    const b = `${REGION.west},${REGION.south},${REGION.east},${REGION.north}`
    const params = new URLSearchParams({
      geometryType: 'esriGeometryEnvelope',
      geometry: b,
      sr: '4326',
      imageDisplay: '1000,1000,96',
      mapExtent: b,
      tolerance: '0',
      layers: 'all:ch.swisstopo-karto.skitouren',
      returnGeometry: 'true',
      geometryFormat: 'geojson',
      limit: '200',
      offset: String(offset),
      lang: 'en',
    })
    const res = await fetch(`https://api3.geo.admin.ch/rest/services/api/MapServer/identify?${params}`)
    if (!res.ok) throw new Error(`swisstopo ${res.status}`)
    const page = (await res.json()).results
    results.push(...page)
    if (page.length < 200) break
  }
  const seen = new Set()
  return results.filter((r) => !seen.has(r.id) && seen.add(r.id))
}

const centroid = (lines) => {
  const pts = lines.flat()
  return [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length]
}

// Rough touring areas, by where the route lies.
function areaOf([lon, lat]) {
  if (lat > 46.69) return 'Lake Brienz side'
  if (lat > 46.635 && lon > 7.95) return 'First & Faulhorn'
  if (lon < 7.87 && lat < 46.6) return 'Schilthorn & Mürren'
  if (lat < 46.565 && lon > 7.95) return 'Jungfrau glaciers'
  if (lon > 7.93 && lat > 46.565 && lat < 46.635) return 'Kleine Scheidegg & Grindelwald'
  return 'Lauterbrunnen & Saxeten'
}

// The SAC layer splits a route into pieces in no particular order: join pieces whose
// ends meet (within ~30 m) into continuous lines.
function chain(parts) {
  const close = (a, b) => Math.abs(a[0] - b[0]) < 0.0004 && Math.abs(a[1] - b[1]) < 0.0003
  const pool = parts.map((p) => p.slice())
  const out = []
  while (pool.length) {
    let line = pool.shift()
    let grown = true
    while (grown) {
      grown = false
      for (let i = 0; i < pool.length; i++) {
        const p = pool[i]
        const [s, e] = [line[0], line.at(-1)]
        let next = null
        if (close(e, p[0])) next = [...line, ...p.slice(1)]
        else if (close(e, p.at(-1))) next = [...line, ...p.slice(0, -1).reverse()]
        else if (close(s, p.at(-1))) next = [...p, ...line.slice(1)]
        else if (close(s, p[0])) next = [...p.slice().reverse(), ...line.slice(1)]
        if (next) {
          line = next
          pool.splice(i, 1)
          grown = true
          break
        }
      }
    }
    out.push(line)
  }
  return out
}

const num = (v) => (v == null || v === '' ? null : Number(v))
const clean = (s) => (s ? s.replace(/\s+/g, ' ').trim() : null)

const features = await fetchAll()
// Some features are bare route lines without SAC details ("No route information available"): skipped.
const routes = features
  .filter((f) => f.properties.target_name)
  .map((f) => {
    const p = f.properties
    const parts = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates
    const lines = chain(parts).map((l) => l.map(([lon, lat]) => [Number(lon.toFixed(6)), Number(lat.toFixed(6))]))
    const c = centroid(lines)
    return {
      id: `sac-${f.id.replace(/[{}]/g, '')}`,
      summit: clean(p.target_name),
      summitAltitude: num(p.target_altitude),
      name: clean(p.name_en ?? p.name_de),
      difficulty: clean(p.difficulty_de), // SAC ski scale: L, WS, ZS, S (+/-)
      ascentTime: clean(p.ascent_time_label)?.replace(/^00:00 h$/, '') || null,
      ascent: num(p.ascent_altitude),
      descent: num(p.descent_altitude),
      url: p.url_sac_en ?? p.url_sac_de ?? null,
      area: areaOf(c),
      centre: c,
      lines,
    }
  })
  .filter((r) => r.centre[0] > REGION.west && r.centre[0] < REGION.east && r.centre[1] > REGION.south && r.centre[1] < REGION.north)
  .sort((a, b) => a.area.localeCompare(b.area) || (a.summit ?? '').localeCompare(b.summit ?? ''))

writeFileSync(OUT, JSON.stringify({ source: '© swisstopo, SAC route portal', fetched: new Date().toISOString().slice(0, 10), routes }))
const byArea = routes.reduce((a, r) => ((a[r.area] = (a[r.area] ?? 0) + 1), a), {})
console.log(`Wrote ${routes.length} SAC routes to ${OUT}`, byArea)
