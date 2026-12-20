// Draws swissTLM3D roads, rail and river lines over the aerial photo, to check them for tracing.
import fs from 'node:fs'
import sharp from 'sharp'
import { lv95ToWgs } from './lv95.mjs'

const Z = 20
const meta = JSON.parse(fs.readFileSync(`data/terminal/aerial-z${Z}.json`))
const px = (E, N) => {
  const [lon, lat] = lv95ToWgs(E, N)
  const X = ((lon + 180) / 360) * 2 ** Z, Y = ((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** Z
  return [(X - meta.x0) * 256, (Y - meta.y0) * 256]
}
const lines = (j) => j.results.flatMap((r) => {
  const g = r.geometry
  const parts = g.type === 'MultiLineString' ? g.coordinates : g.type === 'LineString' ? [g.coordinates] : g.paths ?? []
  return parts.map((c) => ({ c, p: r.properties }))
})
const load = (l) => JSON.parse(fs.readFileSync(`data/terminal/tlm-${l}.json`))
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${meta.width}" height="${meta.height}">`
const pl = (c) => c.map(([e, n]) => px(e, n).map((v) => v.toFixed(1)).join(',')).join(' ')
const roadCol = { 9: '#ffffff', 10: '#ffe066', 11: '#ff9f43', 15: '#ff4d6d', 16: '#c77dff', 18: '#00e5ff' }
for (const { c, p } of lines(load('ch.swisstopo.swisstlm3d-strassen')))
  svg += `<polyline points="${pl(c)}" fill="none" stroke="${roadCol[p.objektart] ?? '#888'}" stroke-width="6" ${p.belagsart === 200 ? 'stroke-dasharray="14 8"' : ''}/>`
for (const { c } of lines(load('ch.swisstopo.swisstlm3d-eisenbahnnetz')))
  svg += `<polyline points="${pl(c)}" fill="none" stroke="#111" stroke-width="10"/><polyline points="${pl(c)}" fill="none" stroke="#f9c80e" stroke-width="4" stroke-dasharray="16 10"/>`
for (const { c } of lines(load('ch.swisstopo.swisstlm3d-gewaessernetz')))
  svg += `<polyline points="${pl(c)}" fill="none" stroke="#1e90ff" stroke-width="8"/>`
let y = 60
for (const [k, col] of Object.entries(roadCol)) { svg += `<rect x="40" y="${y - 30}" width="60" height="16" fill="${col}"/><text x="115" y="${y - 14}" font-size="34" fill="#fff" stroke="#000" stroke-width="1" font-family="Arial">road class ${k}</text>`; y += 50 }
svg += '</svg>'
await sharp(`data/terminal/aerial-z${Z}.jpg`).composite([{ input: Buffer.from(svg) }]).jpeg({ quality: 85 }).toFile('data/terminal/overlay-lines.jpg')
console.log('ok')
