// SLF avalanche bulletin (CAAML, EAWS format) for the warning regions in this area.
import { REGION } from '../config/region'
import { ASPECTS, type AspectId } from '../map/slope'

const BULLETIN_URL = 'https://aws.slf.ch/api/bulletin/caaml/en/geojson'
export const SLF_BULLETIN_PAGE = 'https://www.slf.ch/en/avalanche-bulletin-and-snow-situation/'

export type DangerValue = 'low' | 'moderate' | 'considerable' | 'high' | 'very_high' | 'no_snow' | 'no_rating'

/** EAWS danger scale with the official colours. */
export const DANGER: Record<DangerValue, { level: number; label: string; color: string; text: string }> = {
  low: { level: 1, label: 'Low', color: '#ccff66', text: '#16220a' },
  moderate: { level: 2, label: 'Moderate', color: '#ffff00', text: '#1f1f00' },
  considerable: { level: 3, label: 'Considerable', color: '#ff9900', text: '#221400' },
  high: { level: 4, label: 'High', color: '#ff0000', text: '#ffffff' },
  very_high: { level: 5, label: 'Very high', color: '#a00000', text: '#ffffff' },
  no_snow: { level: 0, label: 'No snow', color: '#9aa4ae', text: '#111' },
  no_rating: { level: 0, label: 'No rating', color: '#9aa4ae', text: '#111' },
}

export const PROBLEMS: Record<string, string> = {
  new_snow: 'New snow',
  wind_slab: 'Wind slab',
  persistent_weak_layers: 'Persistent weak layers',
  wet_snow: 'Wet snow',
  gliding_snow: 'Gliding snow',
  favourable_situation: 'Favourable situation',
  no_distinct_avalanche_problem: 'No distinct problem',
}

export type TimePeriod = 'all_day' | 'earlier' | 'later'
/** The warning regions this app is mostly about; the others only touch the edges of the map. */
export const MAIN_REGIONS = ['Grindelwald', 'Jungfrau - Schilthorn', 'Lauterbrunnen', 'Brienz - Interlaken']

export const PERIOD_LABEL: Record<TimePeriod, string> = { all_day: '', earlier: 'Morning', later: 'Afternoon' }

export interface DangerRating {
  value: DangerValue
  /** SLF's "plus", "neutral" or "minus" within a level, e.g. 2+. */
  subdivision?: string
  period: TimePeriod
}

export interface AvalancheProblem {
  type: string
  rating: DangerValue
  period: TimePeriod
  aspects: AspectId[]
  /** Metres, null for no bound. */
  lower: number | null
  upper: number | null
  comment: string
  coreZone?: string
}

export interface RegionBulletin {
  regionId: string
  name: string
  /** Outer rings, [lon, lat]. */
  polygons: [number, number][][]
  ratings: DangerRating[]
  problems: AvalancheProblem[]
  validFrom: Date
  validTo: Date
  published?: Date
  nextUpdate?: Date
  snowpack: string
  weatherForecast: string
  weatherReview: string
  tendency: string
}

/** The tree line in the Bernese Oberland, for bulletins that give "treeline" as a bound. */
const TREELINE = 2000
const bound = (v: unknown) => (v == null ? null : v === 'treeline' ? TREELINE : Number(v))

/** Turns the bulletin's HTML snippets into plain text with line breaks (never rendered as HTML). */
export function plainText(html: string | undefined) {
  if (!html) return ''
  const marked = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|h\d|div)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
  const doc = new DOMParser().parseFromString(marked, 'text/html')
  return (doc.body.textContent ?? '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim()
}

const inArea = (rings: [number, number][][]) => {
  const m = 0.02
  return rings.some((ring) =>
    ring.some(([lon, lat]) => lon > REGION.west - m && lon < REGION.east + m && lat > REGION.south - m && lat < REGION.north + m),
  )
}

/** Today's bulletins for the warning regions that touch the map area, largest overlap first. */
export async function loadBulletin(): Promise<RegionBulletin[]> {
  const res = await fetch(BULLETIN_URL)
  if (!res.ok) throw new Error(`SLF bulletin: HTTP ${res.status}`)
  const json = await res.json()
  const out: RegionBulletin[] = []
  for (const f of json.features ?? []) {
    const g = f.geometry
    const polygons: [number, number][][] =
      g?.type === 'Polygon' ? [g.coordinates[0]] : g?.type === 'MultiPolygon' ? g.coordinates.map((p: number[][][]) => p[0]) : []
    if (!polygons.length || !inArea(polygons)) continue
    const p = f.properties
    for (const region of p.regions ?? []) {
      out.push({
        regionId: region.regionID,
        name: region.name,
        polygons,
        ratings: (p.dangerRatings ?? []).map((r: any) => ({
          value: r.mainValue,
          subdivision: r.customData?.CH?.subdivision,
          period: r.validTimePeriod ?? 'all_day',
        })),
        problems: (p.avalancheProblems ?? []).map((a: any) => ({
          type: a.problemType,
          rating: a.dangerRatingValue ?? p.dangerRatings?.[0]?.mainValue,
          period: a.validTimePeriod ?? 'all_day',
          aspects: (a.aspects ?? []).filter((x: string) => ASPECTS.some((s) => s.id === x)),
          lower: bound(a.elevation?.lowerBound),
          upper: bound(a.elevation?.upperBound),
          comment: plainText(a.comment),
          coreZone: a.customData?.CH?.coreZoneText,
        })),
        validFrom: new Date(p.validTime?.startTime),
        validTo: new Date(p.validTime?.endTime),
        published: p.publicationTime ? new Date(p.publicationTime) : undefined,
        nextUpdate: p.nextUpdate ? new Date(p.nextUpdate) : undefined,
        snowpack: plainText(p.snowpackStructure?.comment),
        weatherForecast: plainText(p.weatherForecast?.comment),
        weatherReview: plainText(p.weatherReview?.comment),
        tendency: plainText((p.tendency ?? []).map((t: any) => t.comment).filter(Boolean).join('<br/>')),
      })
    }
  }
  // Keep regions that cover part of the map area (sampled on a grid), not ones that only touch its edge.
  const grid: [number, number][] = []
  for (let i = 0; i <= 12; i++)
    for (let j = 0; j <= 12; j++)
      grid.push([REGION.west + ((REGION.east - REGION.west) * i) / 12, REGION.south + ((REGION.north - REGION.south) * j) / 12])
  const inside = out.filter((b) => grid.filter(([lon, lat]) => b.polygons.some((r) => inRing(lon, lat, r))).length >= 3)
  out.length = 0
  out.push(...inside)

  // The regions that matter most for this app first.
  const order = MAIN_REGIONS
  const rank = (b: RegionBulletin) => {
    const i = order.indexOf(b.name)
    return i < 0 ? order.length : i
  }
  return out.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}

/** The highest danger rating of the day (morning/afternoon can differ). */
export function mainRating(b: RegionBulletin): DangerRating | null {
  return b.ratings.reduce<DangerRating | null>((best, r) => (!best || DANGER[r.value].level > DANGER[best.value].level ? r : best), null)
}

export function ratingLabel(r: DangerRating) {
  const d = DANGER[r.value]
  const sub = r.subdivision === 'plus' ? '+' : r.subdivision === 'minus' ? '−' : ''
  return { short: d.level ? `${d.level}${sub}` : '–', ...d }
}

function inRing(lon: number, lat: number, ring: [number, number][]) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

export function regionAt(bulletins: RegionBulletin[], lon: number, lat: number) {
  return bulletins.find((b) => b.polygons.some((r) => inRing(lon, lat, r))) ?? null
}

/** Avalanche problems whose aspects and elevations include this slope (only slopes of 30° and more count). */
export function criticalProblems(b: RegionBulletin | null, h: number, slope: number, bearing: number) {
  if (!b || slope < 30) return []
  const aspect = ASPECTS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8].id
  return b.problems.filter(
    (p) => p.aspects.includes(aspect) && (p.lower == null || h >= p.lower) && (p.upper == null || h < p.upper) && DANGER[p.rating]?.level > 0,
  )
}

export function formatRange(p: AvalancheProblem) {
  const m = (v: number) => `${v.toLocaleString('de-CH')} m`
  if (p.lower != null && p.upper != null) return `${m(p.lower)} – ${m(p.upper)}`
  if (p.lower != null) return `above ${m(p.lower)}`
  if (p.upper != null) return `below ${m(p.upper)}`
  return 'all elevations'
}
