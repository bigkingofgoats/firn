// Lettering textures for the Terminal signs and the Eiger Express cabins, drawn from SVG text
// with sharp (system fonts: Arial). Close to the real signs in layout and colour; the typeface
// is a stand-in, and the logos are drawn as simple shapes, not copied.
import sharp from 'sharp'

const png = (svg) => sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer()
const FONT = "font-family=\"Arial, Helvetica, sans-serif\""

/** Swiss cross in a red square, `s` px, top-left at (x, y). */
const swissCross = (x, y, s) => {
  const a = s * 0.2, b = s * 0.6
  return `<rect x="${x}" y="${y}" width="${s}" height="${s}" fill="#d52b1e"/>
    <rect x="${x + (s - a) / 2}" y="${y + s * 0.2}" width="${a}" height="${b}" fill="#fff"/>
    <rect x="${x + s * 0.2}" y="${y + (s - a) / 2}" width="${b}" height="${a}" fill="#fff"/>`
}
/** Small white badge with a mountain mark and a word, as on the cabins (simplified). */
const badge = (x, y, w, h) => `<g transform="translate(${x} ${y})">
    <rect width="${w}" height="${h}" rx="${h * 0.08}" fill="#f4f4f4"/>
    <path d="M ${w * 0.12} ${h * 0.62} L ${w * 0.3} ${h * 0.22} L ${w * 0.42} ${h * 0.45} L ${w * 0.52} ${h * 0.3} L ${w * 0.68} ${h * 0.62} Z" fill="#1d2a3a"/>
    <text x="${w / 2}" y="${h * 0.88}" ${FONT} font-weight="700" font-size="${h * 0.15}" text-anchor="middle" fill="#1d2a3a">JUNGFRAU</text>
  </g>`

/**
 * Cabin decal, 2048 × 256, transparent: [badge]  Eiger [+] Express  [badge]. White lettering.
 * Returns { png, aspect } (width / height of the artwork).
 */
export async function eigerExpressDecal() {
  const W = 1760, H = 256
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    ${badge(20, 58, 160, 140)}
    <text x="225" y="190" ${FONT} font-weight="700" font-size="170" fill="#fff">Eiger</text>
    ${swissCross(665, 62, 120)}
    <text x="815" y="190" ${FONT} font-weight="700" font-size="170" fill="#fff">Express</text>
    ${badge(1580, 58, 160, 140)}
  </svg>`
  return { png: await png(svg), aspect: W / H }
}

/**
 * Garage corner sign, 1024 × 512: the top half "JUNGFRAU" (larger), the bottom half
 * "TOP OF EUROPE", white on black with a thin white keyline, as in the street photo.
 */
export async function jungfrauSign() {
  const W = 1024, H = 512
  const panel = (y, h, text, size, spacing) => `<rect x="0" y="${y}" width="${W}" height="${h}" fill="#141414"/>
    <rect x="14" y="${y + 14}" width="${W - 28}" height="${h - 28}" fill="none" stroke="#e8e8e8" stroke-width="5"/>
    <text x="${W / 2}" y="${y + h / 2 + size * 0.36}" ${FONT} font-weight="700" font-size="${size}" text-anchor="middle" fill="#f2f2f2" letter-spacing="${spacing}">${text}</text>`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    ${panel(0, 256, 'JUNGFRAU', 150, 10)}${panel(256, 256, 'TOP OF EUROPE', 96, 3)}
  </svg>`
  return png(svg)
}

/** Entrance band, 1024 × 64: red and white blocks with "P" signs, for the lintel above the bays. */
export async function entranceBand() {
  const W = 1024, H = 64
  let s = ''
  for (let i = 0; i < 16; i++) s += `<rect x="${i * 64}" y="0" width="64" height="${H}" fill="${i % 2 ? '#f2f2f2' : '#c8102e'}"/>`
  for (const x of [256, 768]) s += `<rect x="${x - 40}" y="4" width="80" height="56" rx="6" fill="#0a4ea2"/><text x="${x}" y="52" ${FONT} font-weight="700" font-size="52" text-anchor="middle" fill="#fff">P</text>`
  return png(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${s}</svg>`)
}

if (process.argv[1] && process.argv[1].endsWith('signs.mjs')) {
  const fs = await import('node:fs'), out = process.argv[2] ?? '.'
  fs.writeFileSync(`${out}/sign-eiger.png`, (await eigerExpressDecal()).png)
  fs.writeFileSync(`${out}/sign-jungfrau.png`, await jungfrauSign())
  fs.writeFileSync(`${out}/sign-entrance.png`, await entranceBand())
  console.log('written to', out)
}
