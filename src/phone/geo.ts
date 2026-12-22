import type { Point3 } from './pack.ts'

const RAD = Math.PI / 180

/** Distance in metres. */
export function distance(a: readonly number[], b: readonly number[]) {
  const s = Math.sin(((b[1] - a[1]) * RAD) / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(((b[0] - a[0]) * RAD) / 2) ** 2
  return 12_742_000 * Math.asin(Math.sqrt(s))
}

export const lengthOf = (line: Point3[]) => line.reduce((sum, p, i) => (i ? sum + distance(line[i - 1], p) : 0), 0)

/** Circle as a polygon ring, for the GPS accuracy. */
export function circle([lon, lat]: [number, number], metres: number): [number, number][] {
  const dLat = metres / 111_320
  const dLon = dLat / Math.cos(lat * RAD)
  return Array.from({ length: 49 }, (_, i) => {
    const t = (i / 48) * 2 * Math.PI
    return [lon + dLon * Math.cos(t), lat + dLat * Math.sin(t)]
  })
}

export const km = (m: number) => (m < 950 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`)
