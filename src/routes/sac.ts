import type { Route } from './model'

interface SacFile {
  source: string
  fetched: string
  routes: {
    id: string
    summit: string | null
    summitAltitude: number | null
    name: string | null
    difficulty: string | null
    ascentTime: string | null
    ascent: number | null
    descent: number | null
    url: string | null
    area: string
    lines: [number, number][][]
  }[]
}

/** Official SAC ski routes (via swisstopo), read-only. Copy one to "My routes" to edit it. */
export async function loadSacRoutes(): Promise<Route[]> {
  const res = await fetch(import.meta.env.BASE_URL + 'data/sac-routes.json')
  if (!res.ok) throw new Error(`sac-routes.json ${res.status}`)
  const file = (await res.json()) as SacFile
  return file.routes.map((r) => ({
    id: r.id,
    source: 'sac',
    name: r.name ?? 'Route',
    summit: r.summit,
    summitAltitude: r.summitAltitude,
    area: r.area,
    difficulty: r.difficulty,
    ascentTime: r.ascentTime,
    url: r.url,
    tracks: r.lines.map((points, i) => ({ id: `${r.id}-${i}`, kind: 'route' as const, points })),
  }))
}

export function routeTitle(r: Route) {
  return r.source === 'sac' && r.summit ? r.summit : r.name
}
