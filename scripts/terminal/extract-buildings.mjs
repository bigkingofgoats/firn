// Pulls the swissBUILDINGS3D 3.0 buildings around the Grindelwald Terminal out of the source
// sheet, with all their roof, wall and ground surfaces (LV95 metres + height), for measuring.
// Usage: node scripts/terminal/extract-buildings.mjs
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import os from 'node:os'

// The Terminal block (LV95): about 450 x 400 m around the station.
export const BLOCK = { e0: 2644150, n0: 1163650, e1: 2644650, n1: 1164100 }

const SHEETS = ['1229-32']
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'terminal-'))
const out = []
for (const sheet of SHEETS) {
  execFileSync('unzip', ['-o', '-q', `data/raw/b3/zip/${sheet}.zip`, '-d', tmp])
}
const gmls = fs.readdirSync(tmp, { recursive: true }).filter((f) => String(f).endsWith('.gml'))
for (const g of gmls) {
  const s = fs.readFileSync(path.join(tmp, g), 'utf8')
  for (const m of s.matchAll(/<bldg:Building gml:id="([^"]+)">([\s\S]*?)<\/bldg:Building>/g)) {
    const [, id, body] = m
    const surfaces = []
    for (const sm of body.matchAll(/<bldg:(RoofSurface|WallSurface|GroundSurface)\b[^>]*>([\s\S]*?)<\/bldg:\1>/g)) {
      for (const pm of sm[2].matchAll(/<gml:posList>([^<]*)<\/gml:posList>/g)) {
        const v = pm[1].trim().split(/\s+/).map(Number)
        const ring = []
        for (let i = 0; i + 2 < v.length; i += 3) ring.push([v[i], v[i + 1], v[i + 2]])
        surfaces.push({ type: sm[1].replace('Surface', '').toLowerCase(), ring })
      }
    }
    if (!surfaces.length) continue
    let ce = 0, cn = 0, n = 0
    for (const f of surfaces) for (const p of f.ring) { ce += p[0]; cn += p[1]; n++ }
    ce /= n
    cn /= n
    if (ce < BLOCK.e0 || ce >= BLOCK.e1 || cn < BLOCK.n0 || cn >= BLOCK.n1) continue
    const attrs = {}
    for (const am of body.matchAll(/<gen:(?:stringAttribute|doubleAttribute|intAttribute|dateAttribute) name="([^"]+)">\s*<gen:value>([^<]*)<\/gen:value>/g)) attrs[am[1]] = am[2]
    out.push({ id, ce, cn, attrs, surfaces })
  }
}
fs.rmSync(tmp, { recursive: true, force: true })
fs.mkdirSync('data/terminal', { recursive: true })
fs.writeFileSync('data/terminal/buildings.json', JSON.stringify({ block: BLOCK, buildings: out }))
console.log(out.length, 'buildings in the block')
