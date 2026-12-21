// Traces the Schwarze Lütschine's water edges and rocky banks from swisstopo's aerial photo
// (data/terminal/aerial-z20.jpg, about 0.1 m per pixel) into data/terminal/river.json.
// Every 2 m along the swissTLM3D centre line it looks across the river: water is the pixels coloured
// like water (blue-grey, or bright white water) around the centre; the bank beyond it is the
// stretch of bare rock and gravel (not water, not vegetation, not deep shadow) up to 9 m wide.
// Private build data; the photo itself is not published.
import fs from 'node:fs'
import sharp from 'sharp'
import { lvToPx } from './_aerial.mjs'

const img = sharp('data/terminal/aerial-z20.jpg', { limitInputPixels: false })
const { data, info } = await img.raw().toBuffer({ resolveWithObject: true })
const px = (E, N) => {
  const [x, y] = lvToPx(E, N)
  const i = (Math.round(y) * info.width + Math.round(x)) * 3
  return [data[i], data[i + 1], data[i + 2]]
}
const isWater = (r, g, b) => { const s = r + g + b; return (b >= r - 1 && s > 300 && !(g > r + 10 && g > b + 6)) || (b > r + 6 && b >= g - 2 && s > 150) }
const isBare = (r, g, b) => { const s = r + g + b; return s > 240 && !(g > r + 8 && g > b + 4) }

const G = JSON.parse(fs.readFileSync('data/terminal/ground.json'))
const j = JSON.parse(fs.readFileSync('data/terminal/tlm-ch.swisstopo.swisstlm3d-gewaessernetz.json'))
let line = []
for (const r of j.results ?? j.features) {
  if ((r.properties ?? r.attributes).name !== 'Schwarze Lütschine') continue
  const c = r.geometry.paths ?? r.geometry.coordinates
  for (const L of Array.isArray(c[0][0]) ? c : [c]) line.push(...L.map((p) => [p[0], p[1]]))
}
// Order west → east, keep the stretch over the block, resample every 2 m.
line.sort((a, b) => a[0] - b[0])
line = line.filter(([e, n]) => e > G.e0 + 4 && e < G.e0 + G.w - 5 && n > G.n0 + 4 && n < G.n0 + G.h - 5)
const pts = [line[0]]
for (let i = 1; i < line.length; i++) {
  const a = pts[pts.length - 1], b = line[i], L = Math.hypot(b[0] - a[0], b[1] - a[1])
  for (let d = 2; d <= L; d += 2) pts.push([a[0] + ((b[0] - a[0]) * d) / L, a[1] + ((b[1] - a[1]) * d) / L])
}
// Smooth the centre line a little and get normals (left = north side for an eastward line).
const nrm = pts.map((_, i) => {
  const a = pts[Math.max(0, i - 3)], b = pts[Math.min(pts.length - 1, i + 3)]
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy)
  return [-dy / l, dx / l]
})
const tan = nrm.map(([x, y]) => [y, -x])
/** Share of water-coloured (or bare) pixels in a 1 m × 2 m window at offset d across. */
const frac = (i, d, test) => {
  let c = 0, t = 0
  for (let u = -1; u <= 1; u += 0.25) for (let v = -0.5; v <= 0.5; v += 0.25) {
    const e = pts[i][0] + nrm[i][0] * (d + v) + tan[i][0] * u, n = pts[i][1] + nrm[i][1] * (d + v) + tan[i][1] * u
    t++; if (test(...px(e, n))) c++
  }
  return c / t
}
const out = []
for (let i = 0; i < pts.length; i++) {
  // Centre of the water: the best water offset within ±8 m of the mapped line.
  let best = 0, bf = -1
  for (let d = -8; d <= 8; d += 0.5) { const f = frac(i, d, isWater); if (f > bf) { bf = f; best = d } }
  const edge = (sgn) => {
    let d = best, gap = 0, last = best
    while (Math.abs(d - best) < 22) { d += sgn * 0.25; if (frac(i, d, isWater) > 0.45) { last = d; gap = 0 } else if ((gap += 0.25) > 1.5) break }
    return last
  }
  const wl = edge(1), wr = edge(-1)
  const bank = (from, sgn) => {
    let d = from, gap = 0, last = from
    while (Math.abs(d - from) < 5) { d += sgn * 0.25; if (frac(i, d, isBare) > 0.5) { last = d; gap = 0 } else if ((gap += 0.25) > 0.75) break }
    return last
  }
  out.push({ p: pts[i].map((v) => +v.toFixed(2)), n: nrm[i].map((v) => +v.toFixed(4)), water: [+wr.toFixed(2), +wl.toFixed(2)], bank: [+bank(wr, -1).toFixed(2), +bank(wl, 1).toFixed(2)], conf: +bf.toFixed(2) })
}
// Smooth edges along the river. Bridges and the Eiger Express gantry hide the water: where an edge
// strays more than 1.5 m from the median of its 30 m neighbourhood, use that median instead.
// Then a short median and mean, so single odd sections don't show.
const med = (v, i, r) => { const w = v.slice(Math.max(0, i - r), i + r + 1).sort((a, b) => a - b); return w[w.length >> 1] }
for (const key of ['water', 'bank']) for (const side of [0, 1]) {
  let v = out.map((o) => (key === 'bank' ? o.bank[side] - o.water[side] : o[key][side]))
  v = v.map((x, i) => { const m = med(v, i, 7); return Math.abs(x - m) > 1.5 ? m : x })
  v = v.map((_, i) => med(v, i, 3))
  v = v.map((_, i) => { const w = v.slice(Math.max(0, i - 2), i + 3); return w.reduce((a, b) => a + b, 0) / w.length })
  out.forEach((o, i) => { o[key][side] = +(key === 'bank' ? o.water[side] + v[i] : v[i]).toFixed(2) })
}
fs.writeFileSync('data/terminal/river.json', JSON.stringify(out))
const w = out.map((o) => o.water[1] - o.water[0])
console.log('sections', out.length, 'water width min/median/max', Math.min(...w).toFixed(1), w.sort((a, b) => a - b)[w.length >> 1].toFixed(1), Math.max(...w).toFixed(1))
