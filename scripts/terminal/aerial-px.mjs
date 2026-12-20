import fs from 'node:fs'
import { toWGS84 } from '../relief/common.mjs'
const a = JSON.parse(fs.readFileSync('data/terminal/aerial-z20.json'))
const S = 5632 / 1400
export function pxToLv(px, py) {
  const X = a.x0 * 256 + px * S, Y = a.y0 * 256 + py * S, n = 256 * 2 ** a.z
  const lon = (X / n) * 360 - 180
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * Y) / n))) * 180) / Math.PI
  let e = 2644500, nn = 1163850
  for (let k = 0; k < 6; k++) { const g = toWGS84(e, nn); e += (lon - g.lon) * 76500; nn += (lat - g.lat) * 111200 }
  return [+e.toFixed(1), +nn.toFixed(1)]
}
if (process.argv[2]) for (const p of JSON.parse(process.argv[2])) console.log(JSON.stringify(p), JSON.stringify(pxToLv(...p)))
