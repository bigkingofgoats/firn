// Turns an elevation window into a styled relief image (RGB in the same LV95 grid).
// Shared by the tile renderer; the style tests use the same recipe.
import { blur, LC, rasterLandcover, shade, slopeDeg } from './terrain.mjs'
import { pixel } from './styles.mjs'

export const LIGHTS = [
  [315, 42, 0.62], // main light from the north-west, the cartographic convention
  [270, 55, 0.16],
  [350, 55, 0.14],
  [225, 70, 0.08], // faint fill so south-east faces keep some form
]
const FLAT = LIGHTS.reduce((s, [, alt, w]) => s + w * Math.sin((alt * Math.PI) / 180), 0)

// Smooth value noise on the global LV95 grid, so neighbouring windows match seamlessly.
const hash = (x, y) => {
  let h = (x * 374761393 + y * 668265263) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}
function noise(px, py, cell) {
  const gx = (px * 0.8 - py * 0.6) / cell + 17.3
  const gy = (px * 0.6 + py * 0.8) / cell + 5.1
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

/** Derived rasters shared by every style for one window. */
export function analyse(dem, polys) {
  const { z, W, H, cs } = dem
  // Filter radii are tuned in 2 m pixels; scale them so they cover the same metres at any grid.
  // The finest light keeps one pixel, so a finer grid shows finer detail.
  const k = 2 / cs
  const R = (r) => Math.max(1, Math.round(r * k))
  const lightFine = shade(blur(z, W, H, 1), W, H, cs, LIGHTS)
  const lightForm = shade(blur(z, W, H, R(8)), W, H, cs, LIGHTS)
  const tpi = (r) => {
    const b = blur(z, W, H, r)
    for (let i = 0; i < b.length; i++) b[i] = z[i] - b[i]
    return b
  }
  const lc = rasterLandcover(polys, dem)
  const mask = (cls, r) => {
    const m = new Float32Array(W * H)
    for (let i = 0; i < m.length; i++) m[i] = lc[i] === cls ? 1 : 0
    return blur(m, W, H, r)
  }
  return {
    lightFine,
    lightForm,
    tpiS: tpi(R(6)),
    tpiM: tpi(R(30)),
    tpiL: tpi(R(150)),
    slope: slopeDeg(blur(z, W, H, Math.round(3 * Math.sqrt(k))), W, H, cs),
    forest: mask(LC.forest, R(2)),
    scrub: mask(LC.scrub, R(2)),
    glacier: mask(LC.glacier, R(3)),
    water: mask(LC.water, R(1)),
    scree: mask(LC.scree, R(3)),
  }
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

/** RGB (Uint8, 3 per pixel) for one style. Rows/cols outside [x0,x1)×[y0,y1) are skipped. */
export function paint(dem, a, style, x0 = 0, y0 = 0, x1 = dem.W, y1 = dem.H) {
  const { z, W, cs, area } = dem
  const rgb = new Uint8Array(W * dem.H * 3)
  // Global grid index of this window's top-left pixel, for seamless noise.
  const gx0 = (area.e0 - 2600000) / cs
  const gy0 = (1300000 - area.n1) / cs
  const k = 2 / cs // noise cells are tuned in 2 m pixels
  const p = {}
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = y * W + x
      const raw = (0.55 * a.lightFine[i] + 0.45 * a.lightForm[i]) / FLAT
      let t = 0.5 + (raw * 0.72 - 0.5) * style.contrast
      t = Math.pow(clamp(t, 0, 1), style.gamma)
      const ao = clamp(
        1 + style.ao * (0.02 * clamp(a.tpiS[i], -10, 10) + 0.006 * clamp(a.tpiM[i], -30, 30) + 0.0011 * clamp(a.tpiL[i], -150, 150)),
        0.5,
        1.12,
      )
      const gx = gx0 + x
      const gy = gy0 + y
      p.z = z[i]
      p.light = t
      p.ao = ao
      p.sS = a.slope[i]
      p.wForest = a.forest[i]
      p.wScrub = a.scrub[i]
      p.wGlacier = a.glacier[i]
      p.wWater = a.water[i]
      p.wScree = a.scree[i]
      p.n1 = noise(gx, gy, 14 * k) * 0.6 + noise(gx, gy, 45 * k) * 0.4
      p.n2 = noise(gx, gy, 1.3 * k) * 0.45 + noise(gx, gy, 2.7 * k) * 0.55
      const c = pixel(style, p)
      rgb[i * 3] = clamp(c[0], 0, 255)
      rgb[i * 3 + 1] = clamp(c[1], 0, 255)
      rgb[i * 3 + 2] = clamp(c[2], 0, 255)
    }
  return rgb
}
