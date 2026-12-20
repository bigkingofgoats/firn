// Downloads swisstopo's aerial photo (SWISSIMAGE, ~7.5 cm/px at zoom 21) over the Terminal block
// and stitches it into one image in Web Mercator, with the pixel->lon/lat mapping saved alongside.
import fs from 'node:fs'
import sharp from 'sharp'

const Z = +(process.argv[2] ?? 20)
const BOX = { w: 8.0155, s: 46.6225, e: 8.0225, n: 46.6265 }
const tx = (lon) => ((lon + 180) / 360) * 2 ** Z
const ty = (lat) => ((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** Z
const x0 = Math.floor(tx(BOX.w)), x1 = Math.floor(tx(BOX.e)), y0 = Math.floor(ty(BOX.n)), y1 = Math.floor(ty(BOX.s))
const comp = []
for (let x = x0; x <= x1; x++)
  for (let y = y0; y <= y1; y++) {
    const url = `https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/${Z}/${x}/${y}.jpeg`
    const r = await fetch(url)
    if (!r.ok) { console.warn('missing', x, y, r.status); continue }
    comp.push({ input: Buffer.from(await r.arrayBuffer()), left: (x - x0) * 256, top: (y - y0) * 256 })
  }
const W = (x1 - x0 + 1) * 256, H = (y1 - y0 + 1) * 256
await sharp({ create: { width: W, height: H, channels: 3, background: '#000' } }).composite(comp).jpeg({ quality: 92 }).toFile(`data/terminal/aerial-z${Z}.jpg`)
fs.writeFileSync(`data/terminal/aerial-z${Z}.json`, JSON.stringify({ z: Z, x0, y0, width: W, height: H }))
console.log('aerial', W, H, comp.length, 'tiles')
