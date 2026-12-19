// Builds public/data/lifts.json: every cable car, gondola, chairlift and drag lift
// in the region (swisstopo swissTLM3D, the official Swiss dataset), plus the
// mountain railways — rack railways and funiculars — from OpenStreetMap, which
// names them and marks tunnels (the Jungfraubahn runs inside the Eiger).
//
// Run with: npm run data:lifts
// If OpenStreetMap's Overpass servers are busy, the railways from the previous
// lifts.json are kept.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const OUT = 'public/data/lifts.json'
// Region from src/config/region.ts, plus a small margin.
const W = 7.76, S = 46.49, E = 8.15, N = 46.73

// ---------- Lifts: swisstopo swissTLM3D "other transport" ----------------------
// objektart codes, checked against known lifts (Birg–Schilthorn = 0, Firstbahn = 1,
// Oberjoch chairlift = 2, Tschuggen drag lift = 5). 3 = goods ropeway (left out).
const TLM_KIND = { 0: 'cable_car', 1: 'gondola', 2: 'chair_lift', 5: 'drag_lift' }

async function fetchTlmLifts() {
  const results = []
  for (let offset = 0; ; offset += 200) {
    const params = new URLSearchParams({
      geometryType: 'esriGeometryEnvelope',
      geometry: `${W},${S},${E},${N}`,
      sr: '4326',
      imageDisplay: '1000,1000,96',
      mapExtent: `${W},${S},${E},${N}`,
      tolerance: '0',
      layers: 'all:ch.swisstopo.swisstlm3d-uebrigerverkehr',
      returnGeometry: 'true',
      geometryFormat: 'geojson',
      limit: '200',
      offset: String(offset),
    })
    const res = await fetch(`https://api3.geo.admin.ch/rest/services/api/MapServer/identify?${params}`)
    if (!res.ok) throw new Error(`swisstopo ${res.status}`)
    const page = (await res.json()).results
    results.push(...page)
    if (page.length < 200) break
  }

  return results
    .filter((f) => f.properties.objektart in TLM_KIND && f.properties.ausser_betrieb !== 2)
    .map((f) => ({
      id: `tlm-${f.id}`,
      kind: TLM_KIND[f.properties.objektart],
      name: f.properties.name || null,
      tunnel: false,
      coords: f.geometry.coordinates.flat().map(([lon, lat]) => [round(lon), round(lat)]),
    }))
}

// ---------- Railways: OpenStreetMap via Overpass ---------------------------------
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']
const railQuery = `[out:json][timeout:90];
(
  way["railway"="funicular"](${S},${W},${N},${E});
  way["railway"~"^(rail|narrow_gauge)$"]["rack"]["rack"!="no"](${S},${W},${N},${E});
);
out tags geom;`

async function fetchOsmRailways() {
  let wait = 5000
  for (let round = 0; round < 5; round++) {
    for (const url of OVERPASS) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'skitour-map-dev/0.1' },
          body: 'data=' + encodeURIComponent(railQuery),
        })
        const text = await res.text()
        if (res.ok && text.trimStart().startsWith('{')) return parseRailways(JSON.parse(text).elements)
        console.warn(`${url}: busy (${res.status})`)
      } catch (err) {
        console.warn(`${url}: ${err.message}`)
      }
    }
    console.warn(`Overpass busy, retrying in ${wait / 1000}s`)
    await new Promise((r) => setTimeout(r, wait))
    wait *= 2
  }
  return null
}

function parseRailways(elements) {
  return elements
    .filter((e) => e.type === 'way' && e.geometry?.length >= 2)
    .map((e) => {
      const t = e.tags
      return {
        id: `osm-${e.id}`,
        kind: t.railway === 'funicular' ? 'funicular' : 'rack_railway',
        name: t.name ?? t['name:en'] ?? t.operator ?? null,
        tunnel: t.tunnel === 'yes' || t.covered === 'yes',
        coords: e.geometry.map((g) => [round(g.lon), round(g.lat)]),
      }
    })
}

const round = (v) => Number(v.toFixed(6))

// OSM names on these lines are a mix of names, refs and operator chains such as
// "Jungfraubahnen <= Wengernalpbahn (WAB)". Map them to the names people use; null = leave out.
const RAIL_NAMES = [
  [/schynige/i, null], // only a short stub of this line carries a rack tag in OSM
  [/\bWAB\b|wengernalp/i, "Wengernalpbahn"],
  [/\bJB\b|^jungfraubahn$/i, "Jungfraubahn"],
  [/harder/i, "Harderbahn"],
  [/allmendhubel/i, "Allmendhubelbahn"],
  [/heimwehfluh/i, "Heimwehfluhbahn"],
  [/\bBOB\b|berner oberland-bahn/i, null], // valley train with short rack sections
  [/beatenberg/i, null], // outside the region
  [/behinderten|kirche/i, null], // lift for a church, not a mountain railway
]
// Unnamed OSM sections, named by where they are.
function nameByPlace(r) {
  const [lon, lat] = r.coords[Math.floor(r.coords.length / 2)]
  const near = (la, lo, d = 0.004) => Math.abs(lat - la) < d && Math.abs(lon - lo) < d * 1.45
  if (r.kind === "funicular") {
    if (near(46.677, 7.851)) return "Heimwehfluhbahn"
    if (near(46.696, 7.862)) return "Harderbahn"
    return null // e.g. the Trümmelbach Falls lift, inside the rock
  }
  // Every unnamed rack section in the area belongs to the WAB (sidings at Kleine Scheidegg,
  // Wengernalp, Wengen, the Lauterbrunnen–Wengen tunnel).
  return "Wengernalpbahn"
}

function tidyRailway(r) {
  if (!r.name) {
    const name = nameByPlace(r)
    return name ? { ...r, name } : null
  }
  for (const [re, name] of RAIL_NAMES) if (re.test(r.name)) return name ? { ...r, name } : null
  return r
}

// Lifts outside the region (Niederhorn, Axalphorn) and military ropeways are left out.
const M = 0.005
const inRegion = (l) => {
  const lon = l.coords.reduce((a, c) => a + c[0], 0) / l.coords.length
  const lat = l.coords.reduce((a, c) => a + c[1], 0) / l.coords.length
  return lon > 7.78 - M && lon < 8.13 + M && lat > 46.5 - M && lat < 46.72 + M
}
// swisstopo sometimes has a lift twice (one line per direction): keep the first.
function dedupe(list) {
  const close = (a, b) => Math.abs(a[0] - b[0]) < 0.0007 && Math.abs(a[1] - b[1]) < 0.0005
  const kept = []
  for (const l of list) {
    const a = l.coords[0], b = l.coords.at(-1)
    const dup = kept.some((k) => k.kind === l.kind && !k.id.startsWith("osm") &&
      ((close(k.coords[0], a) && close(k.coords.at(-1), b)) || (close(k.coords[0], b) && close(k.coords.at(-1), a))))
    if (!dup) kept.push(l)
  }
  return kept
}

const isPublic = (l) => !/armee/i.test(l.name ?? "")

// ---------- Main ---------------------------------------------------------------
const lifts = await fetchTlmLifts()
let railways = await fetchOsmRailways()
const railSource = '© OpenStreetMap contributors (ODbL)'
if (!railways) {
  const prev = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : null
  railways = prev?.lifts.filter((l) => l.kind === 'funicular' || l.kind === 'rack_railway') ?? []
  console.warn(`Overpass unavailable: kept ${railways.length} railway sections from the previous file`)
}

railways = railways.map(tidyRailway).filter(Boolean)
const all = [...dedupe(lifts), ...railways].filter((l) => inRegion(l) && isPublic(l))
writeFileSync(
  OUT,
  JSON.stringify({
    sources: { lifts: '© swisstopo swissTLM3D', railways: railSource },
    fetched: new Date().toISOString().slice(0, 10),
    lifts: all,
  }),
)
const counts = all.reduce((a, l) => ((a[l.kind] = (a[l.kind] ?? 0) + 1), a), {})
console.log(`Wrote ${all.length} sections to ${OUT}`, counts)
