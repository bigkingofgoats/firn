import type { ProfilePoint, Route } from '../routes/model'
import { criticalProblems, DANGER, regionAt, type AvalancheProblem, type RegionBulletin } from './bulletin'

export interface CriticalSpan {
  trackId: string
  from: number
  to: number
  level: number
}

export interface RouteRisk {
  /** Metres of track on slopes ≥ 30° inside the bulletin's critical aspects and elevations. */
  length: number
  spans: CriticalSpan[]
  problems: AvalancheProblem[]
  maxLevel: number
}

/** Where a route crosses today's critical terrain (slope, aspect and elevation from the profiles). */
export function routeRisk(route: Route, profiles: Map<string, ProfilePoint[]>, bulletins: RegionBulletin[]): RouteRisk | null {
  if (!bulletins.length) return null
  const spans: CriticalSpan[] = []
  const problems = new Map<string, AvalancheProblem>()
  let length = 0
  let maxLevel = 0
  for (const t of route.tracks) {
    const p = profiles.get(t.id)
    if (!p) continue
    let region = null as RegionBulletin | null
    let open: CriticalSpan | null = null
    p.forEach((pt, i) => {
      // Region lookup every ~200 m is plenty.
      if (i % 20 === 0 || !region) region = regionAt(bulletins, pt.lon, pt.lat)
      const hit = criticalProblems(region, pt.h, pt.slope, pt.aspect)
      if (hit.length) {
        const level = Math.max(...hit.map((h) => DANGER[h.rating].level))
        maxLevel = Math.max(maxLevel, level)
        for (const h of hit) problems.set(`${h.type}:${h.period}`, h)
        const step = i ? pt.d - p[i - 1].d : 0
        length += step
        if (open && open.level === level && pt.d - open.to <= 30) open.to = pt.d
        else {
          open = { trackId: t.id, from: Math.max(0, pt.d - step / 2), to: pt.d, level }
          spans.push(open)
        }
      }
    })
  }
  return { length, spans, problems: [...problems.values()], maxLevel }
}
