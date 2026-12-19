// Derives the analysis rasters for an area once and caches them in data/derived, so styles
// can be re-rendered in seconds. Usage: node scripts/relief/prepare.mjs
import fs from 'node:fs'
import path from 'node:path'
import { PILOT, ROOT } from './common.mjs'
import { blur, loadDem, loadLandcover, shade, slopeDeg } from './terrain.mjs'

const OUT = path.join(ROOT, 'data/derived/pilot')
fs.mkdirSync(OUT, { recursive: true })
const t0 = Date.now()
const log = (m) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${m}`)

const dem = await loadDem(PILOT, 2)
const { W, H, cs } = dem
log(`elevation ${W}×${H}, ${Math.min(...dem.z.subarray(0, 1e5)).toFixed(0)}…`)

// Light on a lightly smoothed surface (removes 2 m survey noise but keeps rock detail) and on a
// strongly smoothed one (the big landforms). Mixing both gives the soft, carved look.
const zFine = blur(dem.z, W, H, 1)
const zForm = blur(dem.z, W, H, 8)
const LIGHTS = [
  [315, 42, 0.62], // main light from the north-west, the cartographic convention
  [270, 55, 0.16],
  [350, 55, 0.14],
  [225, 70, 0.08], // faint fill so south-east faces keep some form
]
const lightFine = shade(zFine, W, H, cs, LIGHTS)
log('fine light')
const lightForm = shade(zForm, W, H, cs, LIGHTS)
log('form light')

// Hollows and crests at three scales: elevation minus its neighbourhood average.
const tpi = (r) => {
  const b = blur(dem.z, W, H, r)
  const out = new Float32Array(W * H)
  for (let i = 0; i < out.length; i++) out[i] = dem.z[i] - b[i]
  return out
}
const tpiS = tpi(6) // ~12 m: gullies, ribs
const tpiM = tpi(30) // ~60 m: couloirs, moraines
const tpiL = tpi(150) // ~300 m: valleys and ridges
log('hollows and crests')

const slopeFine = slopeDeg(zFine, W, H, cs)
const slopeSmooth = slopeDeg(blur(dem.z, W, H, 3), W, H, cs) // ~10 m, like SLF slope classes
log('slope')

const { grid, kinds } = loadLandcover(dem)
log(`land cover: ${Object.entries(kinds).filter(([k]) => /\/3\//.test(k)).map(([k, v]) => `${k.split('/').slice(1).join('/')}=${v}`).join(', ')}`)

const save = (name, arr) => fs.writeFileSync(path.join(OUT, `${name}.bin`), Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength))
save('z', dem.z)
save('lightFine', lightFine)
save('lightForm', lightForm)
save('tpiS', tpiS)
save('tpiM', tpiM)
save('tpiL', tpiL)
save('slopeFine', slopeFine)
save('slopeSmooth', slopeSmooth)
save('landcover', grid)
fs.writeFileSync(path.join(OUT, 'meta.json'), JSON.stringify({ W, H, cs, area: PILOT }))
log(`saved to ${OUT}`)
