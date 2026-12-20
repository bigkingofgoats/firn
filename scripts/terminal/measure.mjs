// Measures the Terminal's parts from swissBUILDINGS3D: each part's roof planes are grouped by
// height, and the smallest rotated rectangle around them gives its size and orientation.
import fs from 'node:fs'

const { buildings } = JSON.parse(fs.readFileSync('data/terminal/buildings.json'))
const byId = (id) => buildings.find((b) => b.id.endsWith(id))
const roofs = (b) => b.surfaces.filter((s) => s.type === 'roof')
const meanZ = (r) => r.reduce((a, p) => a + p[2], 0) / r.length

function hull(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lo = [], up = []
  for (const q of p) { while (lo.length >= 2 && cr(lo.at(-2), lo.at(-1), q) <= 0) lo.pop(); lo.push(q) }
  for (const q of p.reverse()) { while (up.length >= 2 && cr(up.at(-2), up.at(-1), q) <= 0) up.pop(); up.push(q) }
  return lo.slice(0, -1).concat(up.slice(0, -1))
}
function minRect(pts) {
  const h = hull(pts)
  let best
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length]
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), c = Math.cos(ang), s = Math.sin(ang)
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity
    for (const p of h) { const u = p[0] * c + p[1] * s, v = -p[0] * s + p[1] * c; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v) }
    const area = (u1 - u0) * (v1 - v0)
    if (!best || area < best.area) {
      const uc = (u0 + u1) / 2, vc = (v0 + v1) / 2
      best = { area, length: u1 - u0, width: v1 - v0, bearing: ((90 - (ang * 180) / Math.PI) % 180 + 180) % 180, centre: [uc * c - vc * s, uc * s + vc * c] }
    }
  }
  if (best.width > best.length) { [best.length, best.width] = [best.width, best.length]; best.bearing = (best.bearing + 90) % 180 }
  return best
}
const part = (b, zLo, zHi) => {
  const rs = roofs(b).filter((s) => { const z = meanZ(s.ring); return z >= zLo && z < zHi })
  const pts = rs.flatMap((s) => s.ring.map((p) => [p[0], p[1]]))
  const zs = rs.flatMap((s) => s.ring.map((p) => p[2]))
  const r = minRect(pts)
  return { length: +r.length.toFixed(1), width: +r.width.toFixed(1), bearingDeg: +r.bearing.toFixed(1), centreLV95: r.centre.map((v) => +v.toFixed(1)), roofZ: [+Math.min(...zs).toFixed(1), +Math.max(...zs).toFixed(1)], planes: rs.length }
}
const T = byId('961244BB20'), P = byId('59B44E26AE')
const ground = (b) => b.surfaces.filter((s) => s.type === 'ground').flatMap((s) => s.ring.map((p) => p[2]))
const plan = {
  source: 'swissBUILDINGS3D 3.0 (swisstopo), sheet 1229-32, 2021',
  terminal: {
    id: T.id,
    groundZ: [Math.min(...ground(T)), Math.max(...ground(T))].map((v) => +v.toFixed(1)),
    eigerExpressHall: part(T, 955, 960),
    maennlichenHall: part(T, 952, 955),
    concourseGreenRoof: part(T, 949, 950),
    lowRoof: part(T, 947, 948.5),
    whole: (() => { const pts = T.surfaces.flatMap((s) => s.ring.map((p) => [p[0], p[1]])); const r = minRect(pts); return { length: +r.length.toFixed(1), width: +r.width.toFixed(1), bearingDeg: +r.bearing.toFixed(1) } })(),
  },
  parkingGarage: { id: P.id, groundZ: +Math.min(...ground(P)).toFixed(1), roof: part(P, 947, 949), ramp: part(P, 940, 942) },
}
fs.writeFileSync('data/terminal/plan.json', JSON.stringify(plan, null, 2))
console.log(JSON.stringify(plan, null, 1))
