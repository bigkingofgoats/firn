// Downloads swissBUILDINGS3D 3.0 (beta) as CityGML for every map sheet that touches the app
// region: the newest edition of each sheet, unpacked to data/raw/b3/<sheet>.gml.
//
// Run: node scripts/buildings/fetch.mjs
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { ROOT, REGION_LV95, toWGS84 } from '../relief/common.mjs'

const DIR = path.join(ROOT, 'data', 'raw', 'b3')
const API = 'https://data.geo.admin.ch/api/stac/v0.9/collections/ch.swisstopo.swissbuildings3d_3_0/items'

const sw = toWGS84(REGION_LV95.e0, REGION_LV95.n0)
const ne = toWGS84(REGION_LV95.e1, REGION_LV95.n1)
let url = `${API}?bbox=${sw.lon},${sw.lat},${ne.lon},${ne.lat}&limit=100`
const newest = new Map() // sheet → { year, href }
while (url) {
  const j = await (await fetch(url)).json()
  for (const f of j.features) {
    const m = f.id.match(/_(\d{4})_(\d{4}-\d{2})$/)
    if (!m) continue // the whole-country files
    const gml = Object.values(f.assets).find((a) => a.href.endsWith('.citygml.zip'))
    if (!gml) continue
    const [, year, sheet] = m
    if (!newest.has(sheet) || newest.get(sheet).year < year) newest.set(sheet, { year, href: gml.href })
  }
  url = j.links?.find((l) => l.rel === 'next')?.href
}
console.log(`${newest.size} sheets:`, [...newest].map(([s, v]) => `${s} (${v.year})`).join(', '))

fs.mkdirSync(path.join(DIR, 'zip'), { recursive: true })
for (const [sheet, { href }] of newest) {
  const out = path.join(DIR, `${sheet}.gml`)
  if (fs.existsSync(out)) continue
  const zip = path.join(DIR, 'zip', `${sheet}.zip`)
  if (!fs.existsSync(zip)) {
    const res = await fetch(href)
    if (!res.ok) throw new Error(`${sheet}: HTTP ${res.status}`)
    fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()))
  }
  const tmp = path.join(DIR, `tmp-${sheet}`)
  execFileSync('unzip', ['-o', '-q', zip, '-d', tmp])
  const gml = fs.readdirSync(tmp).find((f) => f.endsWith('.gml'))
  fs.renameSync(path.join(tmp, gml), out)
  fs.rmSync(tmp, { recursive: true })
  console.log(sheet, (fs.statSync(out).size / 1e6).toFixed(0), 'MB')
}
