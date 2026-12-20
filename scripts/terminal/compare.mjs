// Puts each reference photo beside the matching map view: data/terminal/compare/pair-*.jpg.
import sharp from 'sharp'
const D = 'data/terminal/'
const PAIRS = [
  ['drone-south', 'refs/08.jpg', 'Drone photo from across the river (Daniel Reust, CC BY-SA 4.0)'],
  ['footbridge', 'refs/22.jpg', 'Footbridge, south-east (Jag9889, CC BY-SA 4.0)'],
  ['from-gondola', 'refs/03.jpg', 'From an Eiger Express cabin (TurkAviator, CC BY-SA 4.0)'],
]
const H = 520
for (const [name, photo, label] of PAIRS) {
  const a = await sharp(D + photo).resize({ height: H }).toBuffer({ resolveWithObject: true })
  const b = await sharp(`${D}compare/map-${name}.jpg`).resize({ height: H }).toBuffer({ resolveWithObject: true })
  const W = a.info.width + b.info.width + 12
  const cap = (t, w) => Buffer.from(`<svg width="${w}" height="34"><rect width="100%" height="100%" fill="#111"/><text x="10" y="23" font-size="17" font-family="Arial" fill="#eee">${t}</text></svg>`)
  await sharp({ create: { width: W, height: H + 34, channels: 3, background: '#111' } })
    .composite([
      { input: a.data, left: 0, top: 34 }, { input: b.data, left: a.info.width + 12, top: 34 },
      { input: cap(label, a.info.width), left: 0, top: 0 }, { input: cap('Map, finished model', b.info.width), left: a.info.width + 12, top: 0 },
    ])
    .jpeg({ quality: 86 }).toFile(`${D}compare/pair-${name}.jpg`)
  console.log(name)
}
