// Draws swissBUILDINGS3D footprints and roof heights over the aerial photo, to read the plan.
import fs from 'node:fs'
import sharp from 'sharp'
import { lv95ToWgs } from './lv95.mjs'

const Z = 20
const meta = JSON.parse(fs.readFileSync(`data/terminal/aerial-z${Z}.json`))
const { buildings } = JSON.parse(fs.readFileSync('data/terminal/buildings.json'))
const px = (E, N) => {
  const [lon, lat] = lv95ToWgs(E, N)
  const X = ((lon + 180) / 360) * 2 ** Z, Y = ((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** Z
  return [(X - meta.x0) * 256, (Y - meta.y0) * 256]
}
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${meta.width}" height="${meta.height}">`
const roofZ = buildings.flatMap((b) => b.surfaces.filter((s) => s.type === 'roof').flatMap((s) => s.ring.map((p) => p[2])))
const zmin = 930, zmax = 975
for (const b of buildings) {
  for (const s of b.surfaces) {
    if (s.type !== 'roof') continue
    const z = s.ring.reduce((a, p) => a + p[2], 0) / s.ring.length
    const t = Math.max(0, Math.min(1, (z - zmin) / (zmax - zmin)))
    const col = `hsl(${Math.round(240 - 240 * t)},90%,55%)`
    svg += `<polygon points="${s.ring.map((p) => px(p[0], p[1]).map((v) => v.toFixed(1)).join(',')).join(' ')}" fill="${col}" fill-opacity="0.28" stroke="${col}" stroke-width="2"/>`
  }
  for (const s of b.surfaces) if (s.type === 'ground')
    svg += `<polygon points="${s.ring.map((p) => px(p[0], p[1]).map((v) => v.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="#fff" stroke-width="3" stroke-dasharray="10 6"/>`
  const [cx, cy] = px(b.ce, b.cn)
  svg += `<text x="${cx}" y="${cy}" font-size="34" font-family="Arial" fill="#fff" stroke="#000" stroke-width="1.2">${b.id.slice(-4)}</text>`
}
// 50 m scale bar and north arrow
const [a0, b0] = px(2644200, 1163700), [a1] = px(2644250, 1163700)
svg += `<rect x="${a0}" y="${b0}" width="${a1 - a0}" height="14" fill="#fff"/><text x="${a0}" y="${b0 - 10}" font-size="36" fill="#fff" font-family="Arial">50 m</text></svg>`
await sharp(`data/terminal/aerial-z${Z}.jpg`).composite([{ input: Buffer.from(svg) }]).jpeg({ quality: 85 }).toFile('data/terminal/overlay.jpg')
console.log('ok', Math.min(...roofZ), Math.max(...roofZ))
