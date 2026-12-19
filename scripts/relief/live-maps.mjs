// Maps for the live terrain shader (src/map/terrainMaterial.ts), on a plain lon/lat grid over
// the region so the shader can look them up from a position:
//   public/data/terrain-cover.png  5 m, grey: land cover class per cell (codes of LC in terrain.mjs)
//   public/data/terrain-shape.png  10 m, RGB: terrain normal smoothed over ~10 m (red = east,
//                                  green = north, 0..255 for -1..1) and blue = the relief map's
//                                  hollow/crest shading (ambient occlusion), 0..255 for 0.5..1.12.
// Run: npm run relief:live
import path from 'node:path'
import sharp from 'sharp'
import { REGION_DEG, REGION_LV95, ROOT, toLV95 } from './common.mjs'
import { blur, LC, loadDemWindow, loadLandcoverPolys, rasterLandcover } from './terrain.mjs'

const t0 = Date.now()
const area = REGION_LV95
const LAT0 = (REGION_DEG.south + REGION_DEG.north) / 2
const SPAN_E = (REGION_DEG.east - REGION_DEG.west) * 111320 * Math.cos((LAT0 * Math.PI) / 180)
const SPAN_N = (REGION_DEG.north - REGION_DEG.south) * 110574
const lonOf = (x, W) => REGION_DEG.west + ((x + 0.5) / W) * (REGION_DEG.east - REGION_DEG.west)
const latOf = (y, H) => REGION_DEG.north - ((y + 0.5) / H) * (REGION_DEG.north - REGION_DEG.south)

// ---- Land cover, 5 m ----
{
  const CS = 2.5
  const lc = { W: Math.round((area.e1 - area.e0) / CS), H: Math.round((area.n1 - area.n0) / CS), cs: CS, area }
  const grid = rasterLandcover(loadLandcoverPolys(), lc)
  const W = Math.round(SPAN_E / 5)
  const H = Math.round(SPAN_N / 5)
  const out = Buffer.alloc(W * H)
  for (let y = 0; y < H; y++) {
    const lat = latOf(y, H)
    for (let x = 0; x < W; x++) {
      const q = toLV95(lat, lonOf(x, W))
      const c = Math.floor((q.e - area.e0) / CS)
      const r = Math.floor((area.n1 - q.n) / CS)
      out[y * W + x] = c >= 0 && r >= 0 && c < lc.W && r < lc.H ? grid[r * lc.W + c] : LC.none
    }
  }
  await sharp(out, { raw: { width: W, height: H, channels: 1 } }).png({ compressionLevel: 9 }).toFile(path.join(ROOT, 'public/data/terrain-cover.png'))
  console.log(`cover ${W}×${H} (${((Date.now() - t0) / 1000).toFixed(0)} s)`)
}

// ---- Normals and hollow/crest shading, 10 m ----
{
  const NC = 10
  const nW = Math.round((area.e1 - area.e0) / NC)
  const nH = Math.round((area.n1 - area.n0) / NC)
  const nx = new Float32Array(nW * nH)
  const ny = new Float32Array(nW * nH)
  const zc = new Float32Array(nW * nH)
  for (let eKm = area.e0 / 1000; eKm < area.e1 / 1000; eKm++)
    for (let nKm = area.n0 / 1000; nKm < area.n1 / 1000; nKm++) {
      const M = 20 // margin, metres
      const dem = await loadDemWindow({ e0: eKm * 1000 - M, e1: eKm * 1000 + 1000 + M, n0: nKm * 1000 - M, n1: nKm * 1000 + 1000 + M }, 2)
      const z = blur(dem.z, dem.W, dem.H, 2)
      const m = M / 2
      for (let cy = 0; cy < 100; cy++)
        for (let cx = 0; cx < 100; cx++) {
          // Average of the 5×5 normals (2 m) inside this 10 m cell.
          let sx = 0, sy = 0, sz = 0, sh = 0
          for (let dy = 0; dy < 5; dy++)
            for (let dx = 0; dx < 5; dx++) {
              const i = (m + cy * 5 + dy) * dem.W + m + cx * 5 + dx
              const gx = (z[i + 1] - z[i - 1]) / 4
              const gy = (z[i - dem.W] - z[i + dem.W]) / 4
              const inv = 1 / Math.sqrt(gx * gx + gy * gy + 1)
              sx += -gx * inv; sy += -gy * inv; sz += inv
              sh += dem.z[i]
            }
          const len = Math.hypot(sx, sy, sz)
          const k = ((area.n1 - (nKm + 1) * 1000) / NC + cy) * nW + (eKm * 1000 - area.e0) / NC + cx
          nx[k] = sx / len
          ny[k] = sy / len
          zc[k] = sh / 25
        }
    }
  // The relief map's ambient occlusion (scripts/relief/compose.mjs), from height minus its local
  // average at three scales (radii 12, 60 and 300 m), with the night style's strength.
  const tpi = (r) => {
    const b = blur(zc, nW, nH, r)
    for (let i = 0; i < b.length; i++) b[i] = zc[i] - b[i]
    return b
  }
  const [tS, tM, tL] = [tpi(1), tpi(6), tpi(30)]
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
  const ao = new Float32Array(nW * nH)
  for (let i = 0; i < ao.length; i++)
    ao[i] = clamp(1 + 1.15 * (0.02 * clamp(tS[i], -10, 10) + 0.006 * clamp(tM[i], -30, 30) + 0.0011 * clamp(tL[i], -150, 150)), 0.5, 1.12)

  const W = Math.round(SPAN_E / 10)
  const H = Math.round(SPAN_N / 10)
  const out = Buffer.alloc(W * H * 3)
  for (let y = 0; y < H; y++) {
    const lat = latOf(y, H)
    for (let x = 0; x < W; x++) {
      const q = toLV95(lat, lonOf(x, W))
      const fx = Math.min(nW - 1.001, Math.max(0, (q.e - area.e0) / NC - 0.5))
      const fy = Math.min(nH - 1.001, Math.max(0, (area.n1 - q.n) / NC - 0.5))
      const x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0
      const bil = (a) =>
        (a[y0 * nW + x0] * (1 - ax) + a[y0 * nW + x0 + 1] * ax) * (1 - ay) +
        (a[(y0 + 1) * nW + x0] * (1 - ax) + a[(y0 + 1) * nW + x0 + 1] * ax) * ay
      const i = (y * W + x) * 3
      out[i] = Math.round(127.5 + 127.5 * clamp(bil(nx), -1, 1))
      out[i + 1] = Math.round(127.5 + 127.5 * clamp(bil(ny), -1, 1))
      out[i + 2] = Math.round((255 * (bil(ao) - 0.5)) / 0.62)
    }
  }
  await sharp(out, { raw: { width: W, height: H, channels: 3 } }).png({ compressionLevel: 9 }).toFile(path.join(ROOT, 'public/data/terrain-shape.png'))
  console.log(`shape ${W}×${H} (${((Date.now() - t0) / 1000).toFixed(0)} s)`)
}
