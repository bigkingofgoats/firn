// Colour styles for the relief map. Each style turns the derived rasters of one pixel into RGB.
// Colours are given as [lit, shadow] pairs; the relief light blends between them.

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
const pair = (lit, shadow) => [hex(lit), hex(shadow)]

export const STYLES = {
  night: {
    label: 'A · Night relief',
    note: 'Dark and moody, navy shadows, snow bright only where the light hits. Closest to your reference.',
    season: 'winter',
    contrast: 1.45,
    gamma: 1.55,
    snow: pair('#dfe6ee', '#1c283d'),
    glacier: pair('#dbe8f4', '#1d3150'),
    rock: pair('#57514b', '#0f1420'),
    forest: pair('#2a3a33', '#0b1216'),
    scrub: pair('#3f4b40', '#121a22'),
    water: pair('#1d2d42', '#111a27'),
    frozenLake: pair('#b9c6d4', '#27354a'),
    forestSnow: 0.2,
    ao: 1.15,
  },
  daylight: {
    label: 'B · Winter daylight',
    note: 'Bright and crisp like a winter morning: white snow, cool blue shadows, lighter rock.',
    season: 'winter',
    contrast: 1.25,
    gamma: 1.0,
    snow: pair('#fbfcfd', '#7587a2'),
    glacier: pair('#eef5fb', '#6680a2'),
    rock: pair('#7d766e', '#2e3444'),
    forest: pair('#3f503e', '#18221f'),
    scrub: pair('#5f6a55', '#28312f'),
    water: pair('#3b5670', '#22324a'),
    frozenLake: pair('#e3ebf2', '#8798ae'),
    forestSnow: 0.28,
    ao: 0.9,
  },
  alpenglow: {
    label: 'C · Alpenglow',
    note: 'Warm low light: snow glows peach where lit, violet in shadow. Most atmospheric.',
    season: 'winter',
    contrast: 1.4,
    gamma: 1.3,
    snow: pair('#fbeadb', '#2f2c4e'),
    glacier: pair('#f3e9e4', '#2c3260'),
    rock: pair('#6b5647', '#15131f'),
    forest: pair('#333d2c', '#0f1017'),
    scrub: pair('#545440', '#17172a'),
    water: pair('#2b3552', '#191d33'),
    frozenLake: pair('#ddd0c8', '#3a385a'),
    forestSnow: 0.18,
    ao: 1.1,
  },
  summer: {
    label: 'D · Summer relief',
    note: 'The summer switch: muted meadows, warm rock and scree, white glaciers, dark shadows.',
    season: 'summer',
    contrast: 1.4,
    gamma: 1.35,
    meadowLow: pair('#66704a', '#141b19'),
    meadowHigh: pair('#857f61', '#1b1f24'),
    tundra: pair('#807a6e', '#1d2029'),
    rock: pair('#776d63', '#141822'),
    scree: pair('#938c81', '#20242e'),
    glacier: pair('#e1e9f0', '#2c4263'),
    forest: pair('#2f3d2c', '#0c1314'),
    scrub: pair('#4e5739', '#141a18'),
    water: pair('#2b445c', '#121c28'),
    ao: 1.1,
  },
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const lit = ([l, s], t) => mixc(s, l, Math.min(1, Math.max(0, t)))

/** Forest canopy: crowns from fine noise, gaps darker, the lit side catching snow (winter). */
function canopy(style, wood, p, t, snowAmount) {
  const crown = 0.5 + 0.5 * p.n2
  const tree = lit(wood, t * (0.55 + 0.6 * crown))
  if (!snowAmount) return tree
  const dust = snowAmount * Math.max(0, crown - 0.35) * 1.6 * Math.min(1, t * 1.5)
  return mixc(tree, lit(style.snow, t), Math.min(0.7, dust))
}

/**
 * One pixel. `p` holds: z (m), light (0..1, after contrast), ao, sS (slope °), soft land cover
 * weights wForest/wScrub/wGlacier/wWater/wScree, and noise n1 (~30 m) / n2 (~4 m), −1..1.
 */
export function pixel(style, p) {
  const t = p.light
  let c
  if (style.season === 'winter') {
    // Snow lies below ~45°, steep faces stay bare; the edge is broken up by noise.
    const steep = p.sS + p.n1 * 4 + p.n2 * 2
    const snow = 1 - smooth(42, 55, steep)
    c = mixc(lit(style.rock, t), lit(style.snow, t), snow)
    c = mixc(c, mixc(lit(style.glacier, t), c, 1 - snow), p.wGlacier)
    c = mixc(c, canopy(style, style.scrub, p, t, style.forestSnow * 2), p.wScrub * 0.9)
    c = mixc(c, canopy(style, style.forest, p, t, style.forestSnow), p.wForest)
    c = [c[0] * p.ao, c[1] * p.ao, c[2] * p.ao]
    const lake = p.z > 1500 ? lit(style.frozenLake, 0.55 + 0.45 * t) : lit(style.water, 0.5 + 0.2 * t)
    return mixc(c, lake, p.wWater)
  }
  const steep = p.sS + p.n1 * 4 + p.n2 * 2
  const zN = p.z + p.n1 * 80
  const meadow = mixc(lit(style.meadowLow, t), lit(style.meadowHigh, t), smooth(1300, 2000, zN))
  const alpine = mixc(meadow, lit(style.tundra, t), smooth(2200, 2650, zN))
  c = mixc(alpine, lit(style.rock, t), smooth(36, 48, steep))
  c = mixc(c, lit(style.scree, t), p.wScree * 0.75 * (1 - smooth(45, 55, steep)))
  c = mixc(c, lit(style.glacier, t), p.wGlacier)
  c = mixc(c, canopy(style, style.scrub, p, t, 0), p.wScrub * 0.9)
  c = mixc(c, canopy(style, style.forest, p, t, 0), p.wForest)
  c = [c[0] * p.ao, c[1] * p.ao, c[2] * p.ao]
  return mixc(c, lit(style.water, 0.5 + 0.2 * t), p.wWater)
}
