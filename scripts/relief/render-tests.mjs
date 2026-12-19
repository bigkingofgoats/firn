// Renders style test images of the pilot area from the cached rasters (run prepare.mjs first).
// Usage: node scripts/relief/render-tests.mjs [style ...]
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { ROOT, toLV95 } from './common.mjs'
import { pixel, STYLES } from './styles.mjs'
import { blur } from './terrain.mjs'

const IN = path.join(ROOT, 'data/derived/pilot')
const OUT = path.join(ROOT, 'style-tests')
fs.mkdirSync(OUT, { recursive: true })
const meta = JSON.parse(fs.readFileSync(path.join(IN, 'meta.json')))
const { W, H, cs, area } = meta
const f32 = (n) => new Float32Array(fs.readFileSync(path.join(IN, `${n}.bin`)).buffer.slice(0))
const z = f32('z')
const lightFine = f32('lightFine')
const lightForm = f32('lightForm')
const tpiS = f32('tpiS')
const tpiM = f32('tpiM')
const tpiL = f32('tpiL')
const slopeSmooth = f32('slopeSmooth')
const lc = new Uint8Array(fs.readFileSync(path.join(IN, 'landcover.bin')))

// Soft land cover masks (0..1): blurred a few metres so forest and lake edges aren't cut-outs.
const mask = (cls, r) => {
  const m = new Float32Array(W * H)
  for (let i = 0; i < m.length; i++) m[i] = lc[i] === cls ? 1 : 0
  return blur(m, W, H, r)
}
const M = { forest: mask(1, 2), scrub: mask(2, 2), glacier: mask(3, 3), water: mask(4, 1), scree: mask(5, 3) }

// Smooth value noise, so snow edges and canopy look natural rather than computed.
const hash = (x, y) => {
  let h = (x * 374761393 + y * 668265263) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}
const noise = (x0r, y0r, cell) => {
  // Rotated grid, so no square pattern shows.
  const gx = (x0r * 0.8 - y0r * 0.6) / cell + 17.3
  const gy = (x0r * 0.6 + y0r * 0.8) / cell + 5.1
  const x0 = Math.floor(gx)
  const y0 = Math.floor(gy)
  const fx = gx - x0
  const fy = gy - y0
  const sx = fx * fx * (3 - 2 * fx)
  const sy = fy * fy * (3 - 2 * fy)
  const a = hash(x0, y0) + (hash(x0 + 1, y0) - hash(x0, y0)) * sx
  const b = hash(x0, y0 + 1) + (hash(x0 + 1, y0 + 1) - hash(x0, y0 + 1)) * sx
  return (a + (b - a) * sy) * 2 - 1
}

const FLAT = 0.62 * Math.sin((42 * Math.PI) / 180) + 0.3 * Math.sin((55 * Math.PI) / 180) + 0.08 * Math.sin((70 * Math.PI) / 180)

function render(style) {
  const rgb = Buffer.alloc(W * H * 3)
  const p = {}
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      // Detail and form light, normalised so flat ground sits at ~0.7.
      const raw = (0.55 * lightFine[i] + 0.45 * lightForm[i]) / FLAT
      let t = 0.5 + (raw * 0.72 - 0.5) * style.contrast
      t = Math.pow(Math.min(1, Math.max(0, t)), style.gamma)
      // Hollows darker, crests a touch lighter.
      const ao = Math.min(1.12, Math.max(0.5, 1 + style.ao * (0.02 * Math.max(-10, Math.min(10, tpiS[i])) + 0.006 * Math.max(-30, Math.min(30, tpiM[i])) + 0.0011 * Math.max(-150, Math.min(150, tpiL[i])))))
      p.z = z[i]
      p.light = t
      p.ao = ao
      p.sS = slopeSmooth[i]
      p.wForest = M.forest[i]
      p.wScrub = M.scrub[i]
      p.wGlacier = M.glacier[i]
      p.wWater = M.water[i]
      p.wScree = M.scree[i]
      p.n1 = noise(x, y, 14) * 0.6 + noise(x, y, 45) * 0.4
      p.n2 = noise(x, y, 1.3) * 0.45 + noise(x, y, 2.7) * 0.55
      const c = pixel(style, p)
      rgb[i * 3] = Math.max(0, Math.min(255, c[0]))
      rgb[i * 3 + 1] = Math.max(0, Math.min(255, c[1]))
      rgb[i * 3 + 2] = Math.max(0, Math.min(255, c[2]))
    }
  return rgb
}

// Detail views at full 2 m resolution.
const crop = (lat, lon, w, h) => {
  const { e, n } = toLV95(lat, lon)
  const cx = Math.round((e - area.e0) / cs)
  const cy = Math.round((area.n1 - n) / cs)
  return { left: Math.max(0, Math.min(W - w, cx - w / 2)), top: Math.max(0, Math.min(H - h, cy - h / 2)), width: w, height: h }
}
const DETAILS = {
  first: crop(46.672, 8.062, 1600, 1000), // First, Bachalpsee, Schwarzhorn
  village: crop(46.626, 8.036, 1600, 1000), // Grindelwald village and forest
}

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(STYLES)
const overviews = []
for (const name of names) {
  const style = STYLES[name]
  const t0 = Date.now()
  const rgb = render(style)
  const img = () => sharp(rgb, { raw: { width: W, height: H, channels: 3 } })
  const overview = await img().resize(1800, 1800, { kernel: 'lanczos3' }).jpeg({ quality: 90 }).toBuffer()
  fs.writeFileSync(path.join(OUT, `${name}-overview.jpg`), overview)
  for (const [d, r] of Object.entries(DETAILS)) await img().extract(r).jpeg({ quality: 90 }).toFile(path.join(OUT, `${name}-${d}.jpg`))
  overviews.push({ name, style, overview })
  console.log(`${name}: ${((Date.now() - t0) / 1000).toFixed(1)}s`)
}

// Contact sheet: all overviews side by side with labels.
if (overviews.length > 1) {
  const T = 900
  const cols = 2
  const rows = Math.ceil(overviews.length / cols)
  const pad = 24
  const head = 70
  const sheetW = cols * T + (cols + 1) * pad
  const sheetH = rows * (T + head) + (rows + 1) * pad
  const comps = []
  for (const [k, o] of overviews.entries()) {
    const x = pad + (k % cols) * (T + pad)
    const y = pad + Math.floor(k / cols) * (T + head + pad)
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
    comps.push({
      input: Buffer.from(
        `<svg width="${T}" height="${head}" xmlns="http://www.w3.org/2000/svg"><text x="0" y="30" font-family="Segoe UI, sans-serif" font-size="26" font-weight="600" fill="#e8edf2">${esc(o.style.label)}</text><text x="0" y="58" font-family="Segoe UI, sans-serif" font-size="17" fill="#9aa8b6">${esc(o.style.note)}</text></svg>`,
      ),
      left: x,
      top: y,
    })
    comps.push({ input: await sharp(o.overview).resize(T, T).toBuffer(), left: x, top: y + head })
  }
  await sharp({ create: { width: sheetW, height: sheetH, channels: 3, background: '#0b111a' } })
    .composite(comps)
    .jpeg({ quality: 88 })
    .toFile(path.join(OUT, 'compare.jpg'))
  console.log('compare.jpg')
}
