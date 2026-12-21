// Helpers: aerial-z20 pixel <-> LV95, and cropped views with an LV95 grid.
import sharp from 'sharp'
import fs from 'node:fs'
const meta = JSON.parse(fs.readFileSync('data/terminal/aerial-z20.json'))
const Z = 2 ** meta.z * 256
export const pxToLL = (px, py) => { const X = meta.x0 * 256 + px, Y = meta.y0 * 256 + py
  const lon = X / Z * 360 - 180, lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * Y / Z))) * 180 / Math.PI; return [lon, lat] }
export const llToLV = (lon, lat) => { const p = (lat * 3600 - 169028.66) / 10000, l = (lon * 3600 - 26782.5) / 10000
  return [2600072.37 + 211455.93 * l - 10938.51 * l * p - 0.36 * l * p * p - 44.54 * l * l * l,
    1200147.07 + 308807.95 * p + 3745.25 * l * l + 76.63 * p * p - 194.56 * l * l * p + 119.79 * p * p * p] }
export const lvToLL = (E, N) => { const y = (E - 2600000) / 1e6, x = (N - 1200000) / 1e6
  const lon = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y * y * y
  const lat = 16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.0140 * x * x * x
  return [lon * 100 / 36, lat * 100 / 36] }
export const llToPx = (lon, lat) => { const X = (lon + 180) / 360 * Z, s = Math.sin(lat * Math.PI / 180)
  const Y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * Z; return [X - meta.x0 * 256, Y - meta.y0 * 256] }
export const lvToPx = (E, N) => llToPx(...lvToLL(E, N))
// CLI: node aerial.mjs E0 N0 E1 N1 out.png [scale] [overlayJSON]
if (process.argv[1].includes('_aerial') && process.argv[2]) {
  const [E0, N0, E1, N1] = process.argv.slice(2, 6).map(Number), out = process.argv[6], outW = Number(process.argv[7] || 1400)
  const [ax, ay] = lvToPx(E0, N1), [bx, by] = lvToPx(E1, N0)
  const left = Math.round(ax), top = Math.round(ay), w = Math.round(bx - ax), h = Math.round(by - ay)
  const k = outW / w
  const lines = []
  const P = (E, N) => { const [x, y] = lvToPx(E, N); return [((x - left) * k).toFixed(1), ((y - top) * k).toFixed(1)] }
  const stepG = Number(process.argv[8] || 10)
  for (let E = Math.ceil(E0 / stepG) * stepG; E <= E1; E += stepG) { const [x1, y1] = P(E, N0), [x2, y2] = P(E, N1); lines.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${E % 10 ? "#ffff0040" : "#ffff00cc"}" stroke-width="1"/>` + (E % 10 ? "" : `<text x="${x2}" y="${+y2 + 14}" fill="#ff0" font-size="13">${E - 2644000}</text>`)) }
  for (let N = Math.ceil(N0 / stepG) * stepG; N <= N1; N += stepG) { const [x1, y1] = P(E0, N), [x2, y2] = P(E1, N); lines.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${N % 10 ? "#ffff0040" : "#ffff00cc"}" stroke-width="1"/>` + (N % 10 ? "" : `<text x="${+x1 + 3}" y="${+y1 - 3}" fill="#ff0" font-size="13">${N - 1163000}</text>`)) }
  if (process.argv[9]) for (const [col, pl] of JSON.parse(fs.readFileSync(process.argv[9]))) lines.push(`<polyline fill="none" stroke="${col}" stroke-width="2" points="${pl.map(([E, N]) => P(E, N).join(',')).join(' ')}"/>`)
  const W = Math.round(w * k), H = Math.round(h * k)
  const img = await sharp('data/terminal/aerial-z20.jpg', { limitInputPixels: false }).extract({ left, top, width: w, height: h }).resize(W, H).toBuffer()
  await sharp(img).composite([{ input: Buffer.from(`<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${lines.join('')}</svg>`) }]).jpeg({ quality: 88 }).toFile(out)
  console.log(out, W, H, (1 / k * 0.103).toFixed(3), 'm/px')
}
