// Slope steepness and aspect: legend data and the point measurement.
import { Cartographic, sampleTerrainMostDetailed, type TerrainProvider } from 'cesium'

/** swisstopo "Slope classes over 30°" (ch.swisstopo.hangneigung-ueber_30), classes as recommended by SLF. */
export const SLOPE_CLASSES = [
  { min: 30, max: 35, label: '30–35°', color: '#f2e50a' },
  { min: 35, max: 40, label: '35–40°', color: '#f46f24' },
  { min: 40, max: 45, label: '40–45°', color: '#de055b' },
  { min: 45, max: 50, label: '45–50°', color: '#c889bb' },
  { min: 50, max: 90, label: '> 50°', color: '#4b4b4b' },
]

export function slopeClass(deg: number) {
  return SLOPE_CLASSES.find((c) => deg >= c.min && deg < c.max) ?? null
}

/** Eight aspect sectors, clockwise from north. Cold (shaded) aspects blue, sunny ones warm. */
export const ASPECTS = [
  { id: 'N', label: 'North', color: '#3d7bff' },
  { id: 'NE', label: 'North-east', color: '#36c3e0' },
  { id: 'E', label: 'East', color: '#41d39a' },
  { id: 'SE', label: 'South-east', color: '#b5dc4a' },
  { id: 'S', label: 'South', color: '#ffd23f' },
  { id: 'SW', label: 'South-west', color: '#ff9440' },
  { id: 'W', label: 'West', color: '#ff5f6d' },
  { id: 'NW', label: 'North-west', color: '#a66bff' },
] as const

export type AspectId = (typeof ASPECTS)[number]['id']

/** Aspect sector for a bearing in degrees (0 = north, clockwise). */
export function aspectOf(bearing: number) {
  return ASPECTS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8]
}

export interface PointMeasure {
  lat: number
  lon: number
  elevation: number
  /** Slope angle in degrees. */
  slope: number
  /** Direction the slope faces (downhill), degrees clockwise from north. */
  bearing: number
}

/** Same scale as SLF's slope classes, which are computed from a 10 m terrain model. */
export const MEASURE_SPACING = 10

/**
 * Slope and aspect at a point from a 3×3 grid of terrain heights `MEASURE_SPACING` metres
 * apart (Horn's method, as used by GIS slope tools).
 */
export async function measurePoint(terrain: TerrainProvider, lat: number, lon: number): Promise<PointMeasure> {
  const d = MEASURE_SPACING
  const dLat = d / 111_320
  const dLon = d / (111_320 * Math.cos((lat * Math.PI) / 180))
  // Rows from north to south, columns west to east.
  const grid: Cartographic[] = []
  for (const r of [1, 0, -1]) for (const c of [-1, 0, 1]) grid.push(Cartographic.fromDegrees(lon + c * dLon, lat + r * dLat))
  await sampleTerrainMostDetailed(terrain, grid)
  const [a, b, c, dd, e, f, g, h, i] = grid.map((p) => p.height ?? 0)

  const dzdx = (c + 2 * f + i - (a + 2 * dd + g)) / (8 * d) // rise towards east
  const dzdy = (a + 2 * b + c - (g + 2 * h + i)) / (8 * d) // rise towards north
  const slope = (Math.atan(Math.hypot(dzdx, dzdy)) * 180) / Math.PI
  // Downhill direction is the opposite of the gradient.
  const bearing = ((Math.atan2(-dzdx, -dzdy) * 180) / Math.PI + 360) % 360
  return { lat, lon, elevation: e, slope, bearing }
}
