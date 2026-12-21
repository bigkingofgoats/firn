// Textures for the ground around the Terminal (ground pass, part 2):
//  - river: a strip texture along the Schwarze Lütschine (river.json sections), white water taken
//    from swisstopo's aerial photo (bright, pale patches relative to their surroundings, so tree
//    shadows don't count), on a glacial grey-turquoise that is lighter at the shallow edges;
//  - rock (boulders), riprap (rock-armoured banks) and its snow-covered winter version, and
//    ground snow: tileable procedural textures.
// Returns JPEG buffers plus foamAt(s, t) (0–1), which the builder uses to raise the rapids.
import fs from 'node:fs'
import sharp from 'sharp'
import { lvToPx } from './_aerial.mjs'

function mulberry(seed) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}
/** Tileable value noise: n(x, y) with x, y in tile units [0, 1), `p` cells per tile. */
function valueNoise(seed) {
  const rnd = mulberry(seed), tables = new Map()
  return (x, y, p) => {
    if (!tables.has(p)) tables.set(p, Float32Array.from({ length: p * p }, rnd))
    const T = tables.get(p), X = x * p, Y = y * p, xi = Math.floor(X), yi = Math.floor(Y), fx = X - xi, fy = Y - yi
    const w = (a) => ((a % p) + p) % p, s = (t) => t * t * (3 - 2 * t)
    const a = T[w(yi) * p + w(xi)], b = T[w(yi) * p + w(xi + 1)], c = T[w(yi + 1) * p + w(xi)], d = T[w(yi + 1) * p + w(xi + 1)]
    return (a * (1 - s(fx)) + b * s(fx)) * (1 - s(fy)) + (c * (1 - s(fx)) + d * s(fx)) * s(fy)
  }
}
/** Unbounded hash value noise (one cell per unit) and its fbm. */
const hash = (i, j, k) => { let h = (i * 374761393 + j * 668265263 + k * 1442695041) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296 }
function noise2(x, y, k = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, s = (t) => t * t * (3 - 2 * t)
  const a = hash(xi, yi, k), b = hash(xi + 1, yi, k), c = hash(xi, yi + 1, k), d = hash(xi + 1, yi + 1, k)
  return (a * (1 - s(fx)) + b * s(fx)) * (1 - s(fy)) + (c * (1 - s(fx)) + d * s(fx)) * s(fy)
}
const fbm2d = (x, y, k = 0, oct = 4) => { let v = 0, a = 0.5, t = 0, f = 1; for (let o = 0; o < oct; o++) { v += a * noise2(x * f, y * f, k + o); t += a; a *= 0.5; f *= 2 } return v / t }
const fbmOf = (noise) => (x, y, p0, oct = 4) => { let v = 0, a = 0.5, t = 0; for (let o = 0; o < oct; o++) { v += a * noise(x, y, p0 << o); t += a; a *= 0.5 } return v / t }
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t) }
const jpeg = (buf, w, h, q = 84) => sharp(buf, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: q }).toBuffer()
function paint(w, h, fn) {
  const b = Buffer.alloc(w * h * 3)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = fn(x, y), k = (y * w + x) * 3
    b[k] = clamp(Math.round(c[0] * 255), 0, 255); b[k + 1] = clamp(Math.round(c[1] * 255), 0, 255); b[k + 2] = clamp(Math.round(c[2] * 255), 0, 255)
  }
  return b
}

/** Voronoi stones on a toroidal tile: nearest/second-nearest distances and the cell's id. */
function stones(seed, cells) {
  const rnd = mulberry(seed), pts = []
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) pts.push([(i + 0.15 + 0.7 * rnd()) / cells, (j + 0.15 + 0.7 * rnd()) / cells, rnd()])
  return (x, y) => {
    const ci = Math.floor(x * cells), cj = Math.floor(y * cells)
    let d1 = 9, d2 = 9, id = 0, best = null
    for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
      const i = (((ci + di) % cells) + cells) % cells, j = (((cj + dj) % cells) + cells) % cells, p = pts[j * cells + i]
      const px = p[0] + Math.floor((ci + di) / cells), py = p[1] + Math.floor((cj + dj) / cells)
      const d = Math.hypot((x - px) * cells, (y - py) * cells)
      if (d < d1) { d2 = d1; d1 = d; id = p[2]; best = [px, py] } else if (d < d2) d2 = d
    }
    return { d1, d2, id, dx: (x - best[0]) * cells, dy: (y - best[1]) * cells }
  }
}

export async function groundTextures() {
  const R = JSON.parse(fs.readFileSync('data/terminal/river.json'))
  const n1 = valueNoise(11), fbm = fbmOf(n1), n2 = valueNoise(23), fbm2 = fbmOf(n2)

  // ── River strip: s along (west → east, section 0 … last), t across (water[0]-0.5 … water[1]+0.5) ──
  const W = 4096, H = 128
  const meta = JSON.parse(fs.readFileSync('data/terminal/aerial-z20.json'))
  const { data: img, info } = await sharp('data/terminal/aerial-z20.jpg').raw().toBuffer({ resolveWithObject: true })
  const left = 0, top = 0 // lvToPx gives pixels in aerial-z20.jpg
  const sample = (e, n) => {
    const [px, py] = lvToPx(e, n), x = px - left, y = py - top
    const xi = Math.floor(x), yi = Math.floor(y)
    if (xi < 0 || yi < 0 || xi >= info.width - 1 || yi >= info.height - 1) return [128, 128, 128]
    const fx = x - xi, fy = y - yi, o = []
    for (let c = 0; c < 3; c++) {
      const at = (a, b) => img[((yi + b) * info.width + xi + a) * info.channels + c]
      o.push(at(0, 0) * (1 - fx) * (1 - fy) + at(1, 0) * fx * (1 - fy) + at(0, 1) * (1 - fx) * fy + at(1, 1) * fx * fy)
    }
    return o
  }
  const span = (s) => {
    const f = s * (R.length - 1), i = Math.min(R.length - 2, Math.floor(f)), k = f - i
    const L = (a, b) => a + (b - a) * k
    return { i, k, p: [L(R[i].p[0], R[i + 1].p[0]), L(R[i].p[1], R[i + 1].p[1])], nrm: [L(R[i].n[0], R[i + 1].n[0]), L(R[i].n[1], R[i + 1].n[1])], w0: L(R[i].water[0], R[i + 1].water[0]) - 0.5, w1: L(R[i].water[1], R[i + 1].water[1]) + 0.5 }
  }
  const lum = new Float32Array(W * H), sat = new Float32Array(W * H)
  for (let x = 0; x < W; x++) {
    const sp = span((x + 0.5) / W)
    for (let y = 0; y < H; y++) {
      const d = sp.w0 + ((y + 0.5) / H) * (sp.w1 - sp.w0)
      const [r, g, b] = sample(sp.p[0] + sp.nrm[0] * d, sp.p[1] + sp.nrm[1] * d)
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b)
      lum[y * W + x] = 0.3 * r + 0.55 * g + 0.15 * b
      sat[y * W + x] = mx > 0 ? (mx - mn) / mx : 0
    }
  }
  // Local mean brightness over about ±3 m along and ±2 m across (separable box blur).
  const blur = (src, rx, ry) => {
    const a = new Float32Array(W * H), out = new Float32Array(W * H)
    for (let y = 0; y < H; y++) { let acc = 0; const row = y * W; for (let x = -rx; x < W + rx; x++) { if (x + rx < W) acc += src[row + Math.min(W - 1, Math.max(0, x + rx))]; else acc += src[row + W - 1]; if (x - rx - 1 >= 0) acc -= src[row + x - rx - 1]; else acc -= src[row]; if (x >= 0 && x < W) a[row + x] = acc / (2 * rx + 1) } }
    for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) { let acc = 0, c = 0; for (let k = Math.max(0, y - ry); k <= Math.min(H - 1, y + ry); k++) { acc += a[k * W + x]; c++ } out[y * W + x] = acc / c }
    return out
  }
  // Tree shadows: pixels much darker than the river's median. Each pixel is compared with the mean
  // of pixels in the same light (sunlit or shaded) around it, so shadow edges don't read as foam.
  const sorted = Float32Array.from(lum).sort(), median = sorted[sorted.length >> 1]
  const lit = lum.map((v) => (v > 0.72 * median ? 1 : 0)), dark = lit.map((v) => 1 - v)
  const mix = (a, b) => a.map((v, k) => v * b[k])
  const mLit = blur(mix(lum, lit), 23, 14), wLit = blur(lit, 23, 14), mDark = blur(mix(lum, dark), 23, 14), wDark = blur(dark, 23, 14)
  // Pixels within about 1.4 m of a shadow are left out (their brightness says nothing about foam);
  // there, and under the trees, foam comes from noise stretched along the flow instead.
  const nearDark = blur(dark, 10, 9)
  const LEN = (R.length - 1) * 2, WID = 14
  // Bridges and the cable gantry cross the whole river: columns whose sunlit northern half is
  // largely dark are structures (modelled separately), and get noise foam only, 2 m either side.
  const structure = new Uint8Array(W)
  for (let x = 0; x < W; x++) {
    let c = 0, t = 0
    for (let y = Math.floor(H * 0.5); y < Math.floor(H * 0.9); y++) { c += dark[y * W + x]; t++ }
    if (c / t > 0.2) for (let k = Math.max(0, x - 30); k <= Math.min(W - 1, x + 30); k++) structure[k] = 1
  }
  const foam = new Float32Array(W * H)
  for (let k = 0; k < W * H; k++) {
    const x = k % W, y = (k / W) | 0
    // White water: patches stretched about 4:1 along the flow, more in the fast middle, plus thin
    // streaks; the photo adds its brightest (sunlit, unshaded) foam on top.
    const tt = (y + 0.5) / H, mid = 1 - Math.pow(Math.abs(2 * tt - 1), 3)
    const X0 = (x / W) * LEN, Y0 = tt * WID // metres along and across, warped so noise rows don't line up
    const X = X0 + 1.5 * (fbm2d(X0 / 7, Y0 / 4, 21, 2) - 0.5) + 0.35 * Y0, Y = Y0 + 1.4 * (fbm2d(X0 / 5, Y0 / 3, 31, 3) - 0.5)
    const patch = smooth(0.5 - 0.08 * mid, 0.68 - 0.08 * mid, fbm2d(X / 3.2, Y / 0.9, 1, 4))
    const streak = smooth(0.74, 0.9, noise2(X / 1.6, Y / 0.18, 9)) * 0.55
    const proc = clamp((patch * 0.85 + streak) * (0.45 + 0.55 * mid))
    if (nearDark[k] > 0.002 || structure[x]) { foam[k] = proc; continue }
    const rel = lum[k] / Math.max(15, mLit[k] / Math.max(1e-3, wLit[k]))
    foam[k] = Math.max(proc, clamp(smooth(1.1, 1.3, rel) * (1 - smooth(0.2, 0.4, sat[k]))) * 0.7)
  }
  const foamS = blur(foam, 2, 1)
  const river = paint(W, H, (x, y) => {
    const t = (y + 0.5) / H, depth = 1 - Math.pow(Math.abs(2 * t - 1), 2.2)
    const fx = x / W, fy = y / H
    // Ripples stretched along the flow (8 noise cells across, 900 along the strip).
    const X = fx * LEN, Y = fy * WID
    const rip = (noise2(X / 0.7, Y / 0.25, 3) - 0.5) * 0.07 + (fbm2d(X / 6, Y / 3, 5, 3) - 0.5) * 0.08
    const base = [0.56 - 0.14 * depth, 0.66 - 0.11 * depth, 0.64 - 0.08 * depth].map((c) => c * (1 + rip)) // milky glacial water
    const f = foamS[y * W + x], streak = clamp(f * (0.75 + 0.5 * noise2(X / 0.4, Y / 0.4, 7)))
    return base.map((c, i) => c + ([0.9, 0.93, 0.93][i] - c) * streak * 0.92)
  })
  const foamAt = (s, t) => foamS[clamp(Math.floor(t * H), 0, H - 1) * W + clamp(Math.floor(s * W), 0, W - 1)]

  // ── Rock (boulders): grey granite with dark speckles and a little lichen, 256 px per 1.5 m ──
  const rock = paint(256, 256, (x, y) => {
    const fx = x / 256, fy = y / 256, g = 0.36 + 0.2 * fbm(fx, fy, 8, 5)
    const speck = n2(fx, fy, 128) > 0.82 ? -0.07 : n1(fx, fy, 128) > 0.86 ? 0.06 : 0
    const lichen = smooth(0.62, 0.72, fbm2(fx, fy, 4, 3)) * 0.5
    const v = g + speck
    return [v + lichen * 0.05, v + lichen * 0.07, v - lichen * 0.02]
  })

  // ── Riprap: large fitted stones, 1024 px per 4 m (6 × 6 stones a tile, about 65 cm each), with a
  // matching relief (normal) map; winter: snow on the stones' tops and in the joints.
  const RS = 1024, st = stones(5, 7), CELL = 4 / 7
  const ripH = new Float32Array(RS * RS), ripV = new Array(RS * RS)
  for (let y = 0; y < RS; y++) for (let x = 0; x < RS; x++) {
    const fx = x / RS, fy = y / RS, v = st(fx, fy), k = y * RS + x
    const edgeM = ((v.d2 - v.d1) / 2) * CELL // metres to the joint
    const rise = smooth(0, 0.035, edgeM + 0.004 * (fbm(fx, fy, 64, 2) - 0.5)) // stones round off into narrow joints
    const tilt = ((v.id * 13.7) % 1 - 0.5) * v.dx * 0.06 + ((v.id * 29.3) % 1 - 0.5) * v.dy * 0.06
    ripH[k] = rise * (0.08 - 0.05 * v.d1 * v.d1) + tilt + 0.02 * (fbm(fx, fy, 32, 3) - 0.5) // metres
    ripV[k] = { id: v.id, rise, dx: v.dx, dy: v.dy }
  }
  const ripCol = (x, y, winter) => {
    const k = y * RS + x, v = ripV[k], fx = x / RS, fy = y / RS
    const gap = 0.45 + 0.55 * v.rise
    // Light from the north-west on the stone's own slope (from the height map).
    const hx = (ripH[y * RS + ((x + 1) % RS)] - ripH[y * RS + ((x + RS - 1) % RS)]) / (2 * 4 / RS)
    const hy = (ripH[((y + 1) % RS) * RS + x] - ripH[((y + RS - 1) % RS) * RS + x]) / (2 * 4 / RS)
    const shade = clamp(1 + 0.35 * (-hx + hy) * 0.7, 0.7, 1.2)
    // Granite and gneiss: grey to warm brown-grey per stone, mottled within it.
    const tone = 0.36 + 0.24 * v.id + 0.1 * (fbm(fx, fy, 16, 4) - 0.5)
    const warm = (v.id * 7) % 1 > 0.55 ? 0.045 : (v.id * 7) % 1 < 0.2 ? -0.025 : 0.01
    const grain = 0.03 * (fbm2(fx, fy, 64, 2) - 0.5)
    let c = [tone + warm + grain, tone + warm * 0.6 + grain, tone - warm * 0.3 + grain].map((q) => q * shade * gap)
    if (!winter) {
      const moss = smooth(0.7, 0.8, fbm2(fx, fy, 4, 4)) * (1 - v.rise) * 0.6
      return c.map((q, i) => q + ([0.3, 0.36, 0.2][i] - q) * moss)
    }
    const up = clamp(0.6 - hx * 0.5 + hy * 1.2) // snow sits on the upper faces of the stones
    const snow = clamp((1 - v.rise) * 1.2 + smooth(0.42, 0.6, fbm2(fx, fy, 4, 4)) * 0.8 + up * 0.35 - 0.15)
    const sn = [0.9, 0.92, 0.96].map((q) => q * (0.94 + 0.06 * fbm(fx, fy, 32, 2)))
    return c.map((q, i) => q + (sn[i] - q) * snow)
  }
  const riprap = paint(RS, RS, (x, y) => ripCol(x, y, false))
  const riprapSnow = paint(RS, RS, (x, y) => ripCol(x, y, true))
  const normalMap = (H, size, metres, strength) => paint(size, size, (x, y) => {
    const px = metres / size
    const hx = (H[y * size + ((x + 1) % size)] - H[y * size + ((x + size - 1) % size)]) / (2 * px)
    const hy = (H[((y + 1) % size) * size + x] - H[((y + size - 1) % size) * size + x]) / (2 * px)
    // Tangent space: +x along U, +y along V (image rows run down, V up the slope).
    const nx = -hx * strength, ny = hy * strength, l = Math.hypot(nx, ny, 1)
    return [(nx / l) * 0.5 + 0.5, (ny / l) * 0.5 + 0.5, (1 / l) * 0.5 + 0.5]
  })
  const riprapNormal = normalMap(ripH, RS, 4, 1)
  // Boulders: gentle granite relief, 256 px per 1.5 m.
  const rockH = new Float32Array(256 * 256)
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) rockH[y * 256 + x] = 0.02 * fbm(x / 256, y / 256, 8, 5) + 0.004 * fbm2(x / 256, y / 256, 64, 2)
  const rockNormal = normalMap(rockH, 256, 1.5, 1)

  // ── Ground snow: soft drifts, wind ripples and a little sparkle, 512 px per 8 m ──
  const sparkle = mulberry(77)
  const snow = paint(512, 512, (x, y) => {
    const fx = x / 512, fy = y / 512
    const drift = fbm(fx, fy, 4, 5) - 0.5
    const warp = fbm2(fx, fy, 8, 3)
    const ripple = Math.sin(2 * Math.PI * (fx * 14 + fy * 5 + warp * 2.2)) * 0.5 + 0.5
    const v = 0.93 + drift * 0.07 + (ripple - 0.5) * 0.025 * smooth(0.35, 0.65, fbm(fx, fy, 2, 2))
    const blue = 0.03 * clamp(-drift * 2.5)
    const sp = sparkle() > 0.997 ? 0.06 : 0
    return [v - blue * 1.2 + sp, v - blue * 0.5 + sp, v + 0.035 + sp]
  })

  return {
    foamAt,
    images: {
      rock: await jpeg(rock, 256, 256), river: await jpeg(river, W, H, 82),
      riprap: await jpeg(riprap, RS, RS, 82), riprapSnow: await jpeg(riprapSnow, RS, RS, 82), snow: await jpeg(snow, 512, 512, 88),
      riprapNormal: await jpeg(riprapNormal, RS, RS, 90), rockNormal: await jpeg(rockNormal, 256, 256, 90),
    },
  }
}

// Preview: node scripts/terminal/ground-textures.mjs out-dir
if (process.argv[1]?.includes('ground-textures')) {
  const { images } = await groundTextures()
  for (const [k, v] of Object.entries(images)) fs.writeFileSync(`${process.argv[2]}/${k}.jpg`, v)
  console.log(Object.entries(images).map(([k, v]) => `${k} ${(v.length / 1024).toFixed(0)} KB`).join(', '))
}
