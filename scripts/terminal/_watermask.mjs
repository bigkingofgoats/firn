// Preview: water-coloured pixels of the aerial photo in a crop (red overlay).
import sharp from 'sharp'
import { lvToPx } from './_aerial.mjs'
const [E0, N0, E1, N1] = [2644280, 1163700, 2644720, 1163960]
const [ax, ay] = lvToPx(E0, N1), [bx, by] = lvToPx(E1, N0)
const left = Math.round(ax), top = Math.round(ay), w = Math.round(bx - ax), h = Math.round(by - ay)
const k = 0.25
const W = Math.round(w * k), H = Math.round(h * k)
const { data } = await sharp('data/terminal/aerial-z20.jpg', { limitInputPixels: false }).extract({ left, top, width: w, height: h }).resize(W, H).raw().toBuffer({ resolveWithObject: true })
const out = Buffer.from(data)
for (let i = 0; i < W * H; i++) {
  const r = data[i * 3], g = data[i * 3 + 1], b = data[i * 3 + 2]
  if (isWater(r, g, b)) { out[i * 3] = 255; out[i * 3 + 1] = 0; out[i * 3 + 2] = 0 }
}
export function isWater(r, g, b) { const s = r + g + b; return b >= r - 1 && s > 300 && !(g > r + 10 && g > b + 6) || (b > r + 6 && b >= g - 2 && s > 150) }
await sharp(out, { raw: { width: W, height: H, channels: 3 } }).jpeg().toFile(process.argv[2])
console.log(W, H)
