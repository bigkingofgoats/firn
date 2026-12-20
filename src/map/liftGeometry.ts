// Geometry of an aerial lift or drag lift, worked out from swisstopo's line (whose inner points
// are the pylons; tight clusters of points are stations) and the terrain under it:
// pylon heights, sagging cables for both directions of travel, and the path the cabins follow.
import type { LiftKind } from './lifts'

export type Lift3DType = 'chair' | 'gondola' | 'gondolaM' | 'gondolaF' | 'gondola3s' | 'cablecar' | 'drag'

export interface LiftSpec {
  /** Distance between the up and down cables (m). */
  gauge: number
  /** Cable height above ground at stations (m). */
  station: number
  /** Pylon height range, cable above ground (m). */
  pylon: [number, number]
  /** Clearance between cable and ground between pylons (m); 0 = not enforced. */
  clear: number
  /** Cable sag at mid-span as a share of the span length. */
  sag: number
  /** Speed on the line and in stations (m/s). */
  speed: number
  stationSpeed: number
  /** Seconds between cabins (circulating lifts). */
  interval: number
  model: string
  head: string
  /** Radius of the pylon tube (m). */
  tube: number
  /** Reversible lift: two cabins shuttle back and forth. */
  reversible?: boolean
  /** Waiting time in the stations of a reversible lift (s). */
  dwell?: number
  /** Lattice tower model instead of a tube (built 60 m tall, scaled to each tower's height). */
  tower?: string
  /** Fixed number of cabins on the loop (overrides `interval`). */
  cabins?: number
  /** 3S lift: two track ropes per direction this far either side of the line (m), haul rope between. */
  trackRopes?: number
  /** Cabin index (from 0) painted gold, e.g. the Eiger Express VIP cabin. */
  vip?: number
}

export const SPECS: Record<Lift3DType, LiftSpec> = {
  chair: { gauge: 5, station: 5.5, pylon: [9, 24], clear: 4.5, sag: 0.022, speed: 5, stationSpeed: 0.9, interval: 10, model: 'chair', head: 'head-chair', tube: 0.36 },
  gondola: { gauge: 6.2, station: 6.5, pylon: [13, 45], clear: 7.5, sag: 0.025, speed: 5.5, stationSpeed: 0.5, interval: 14, model: 'gondola', head: 'head-gondola', tube: 0.5 },
  // Grindelwald–Männlichen (2019): 10-seat cabins, 111 on the loop, 6.5 m/s.
  gondolaM: { gauge: 6.2, station: 6.5, pylon: [13, 45], clear: 7.5, sag: 0.025, speed: 6.5, stationSpeed: 0.5, interval: 14, cabins: 111, model: 'gondola-m10', head: 'head-gondola', tube: 0.5 },
  // Firstbahn (1991): 6-seat cabins.
  gondolaF: { gauge: 5.6, station: 6.5, pylon: [12, 40], clear: 7, sag: 0.025, speed: 5, stationSpeed: 0.5, interval: 14, model: 'gondola-f6', head: 'head-gondola-f', tube: 0.45 },
  gondola3s: { gauge: 8.4, station: 9, pylon: [25, 90], clear: 14, sag: 0.02, speed: 8, stationSpeed: 0.6, interval: 40, cabins: 44, trackRopes: 0.3, vip: 0, tower: 'tower-3s', model: 'gondola-3s', head: 'head-3s', tube: 1.1 },
  cablecar: { gauge: 10, station: 10, pylon: [20, 80], clear: 16, sag: 0.035, speed: 10, stationSpeed: 10, interval: 0, model: 'cablecar', head: 'head-cablecar', tube: 1.3, reversible: true, dwell: 45 },
  drag: { gauge: 2.6, station: 6.5, pylon: [7.5, 7.5], clear: 0, sag: 0.008, speed: 3, stationSpeed: 3, interval: 5.5, model: 'tbar', head: 'head-drag', tube: 0.2 },
}

export function liftType(kind: LiftKind, name: string | null): Lift3DType | null {
  if (kind === 'chair_lift') return 'chair'
  if (kind === 'drag_lift') return 'drag'
  if (kind === 'cable_car') return 'cablecar'
  if (kind === 'gondola') {
    if (name && /3S|Eiger Express/i.test(name)) return 'gondola3s'
    if (name && /M[äa]nnlichen/i.test(name)) return 'gondolaM'
    if (name && /Firstbahn/i.test(name)) return 'gondolaF'
    return 'gondola'
  }
  return null
}

/** A local metric plane around the lift's first point (good to well under a metre over a few km). */
export class LocalPlane {
  readonly lon0: number
  readonly lat0: number
  readonly kx: number
  readonly ky = 110_574
  constructor(lon0: number, lat0: number) {
    this.lon0 = lon0
    this.lat0 = lat0
    this.kx = 111_320 * Math.cos((lat0 * Math.PI) / 180)
  }
  toXY([lon, lat]: [number, number]): [number, number] {
    return [(lon - this.lon0) * this.kx, (lat - this.lat0) * this.ky]
  }
  toLonLat(x: number, y: number): [number, number] {
    return [this.lon0 + x / this.kx, this.lat0 + y / this.ky]
  }
}

export interface Support {
  x: number
  y: number
  ground: number
  /** Cable height (absolute, m) at this support. */
  top: number
  station: boolean
  /** A real structure modelled elsewhere (e.g. the Terminal's gantry): fixed height, no pylon drawn. */
  fixed?: boolean
  /** Direction of the line at this point (radians, counter-clockwise from east). */
  angle: number
}

/** A point on a path: local position, absolute height, heading, and cumulative length or time. */
export interface PathPoint {
  x: number
  y: number
  h: number
  angle: number
  /** Cumulative length (m) along a track, or cumulative time (s) along a cabin loop. */
  s: number
}

export interface LiftPlan {
  type: Lift3DType
  spec: LiftSpec
  plane: LocalPlane
  supports: Support[]
  /** Sag factor per span (may be reduced to keep the cable above ground). */
  sag: number[]
  /** Ground sample points along each span: fraction along the span and local position. */
  samples: { span: number; u: number; x: number; y: number }[]
}

const STATION_SPAN = 30 // m: points closer than this to a neighbour belong to a station

/** Pylons and stations from the line's points. `coords` and `ground` run bottom → top. */
export function planLift(type: Lift3DType, coords: [number, number][], ground: number[]): LiftPlan {
  const spec = SPECS[type]
  const plane = new LocalPlane(coords[0][0], coords[0][1])
  const xy = coords.map((c) => plane.toXY(c))
  const n = xy.length
  const span = (i: number) => Math.hypot(xy[i + 1][0] - xy[i][0], xy[i + 1][1] - xy[i][1])
  const supports: Support[] = xy.map(([x, y], i) => {
    const station = i === 0 || i === n - 1 || (i > 0 && span(i - 1) < STATION_SPAN) || (i < n - 1 && span(i) < STATION_SPAN)
    // Direction: average of the incoming and outgoing segments.
    const a = xy[Math.max(0, i - 1)]
    const b = xy[Math.min(n - 1, i + 1)]
    return {
      x,
      y,
      ground: ground[i],
      station,
      top: ground[i] + (station ? spec.station : spec.pylon[0]),
      angle: Math.atan2(b[1] - a[1], b[0] - a[0]),
    }
  })
  const samples: LiftPlan['samples'] = []
  for (let i = 0; i < n - 1; i++) {
    const len = span(i)
    const k = Math.floor(len / 15)
    for (let j = 1; j < k; j++) {
      const u = j / k
      samples.push({ span: i, u, x: xy[i][0] + (xy[i + 1][0] - xy[i][0]) * u, y: xy[i][1] + (xy[i + 1][1] - xy[i][1]) * u })
    }
  }
  return { type, spec, plane, supports, sag: supports.slice(1).map(() => spec.sag), samples }
}

/** Raises pylons (within their height range) and flattens sag where the cable would touch ground. */
export function fitHeights(plan: LiftPlan, sampleGround: number[]) {
  const { spec, supports, samples, sag } = plan
  if (!spec.clear) return
  for (let iter = 0; iter < 5; iter++) {
    let changed = false
    samples.forEach((s, k) => {
      const a = supports[s.span]
      const b = supports[s.span + 1]
      const len = Math.hypot(b.x - a.x, b.y - a.y)
      // Near a station the cable comes down to the platform: no clearance there.
      if ((a.station && s.u * len < 80) || (b.station && (1 - s.u) * len < 80)) return
      const cable = a.top + (b.top - a.top) * s.u - 4 * sag[s.span] * len * s.u * (1 - s.u)
      const deficit = sampleGround[k] + spec.clear - cable
      if (deficit <= 0.2) return
      let raised = false
      for (const p of [a, b]) {
        if (p.station || p.fixed) continue
        const max = p.ground + spec.pylon[1]
        if (p.top < max) {
          p.top = Math.min(max, p.top + deficit)
          raised = true
        }
      }
      if (!raised) sag[s.span] = Math.max(0, sag[s.span] - deficit / (4 * len * s.u * (1 - s.u)))
      changed = true
    })
    if (!changed) break
  }
}

/** Cable height at fraction u of span i. */
function cableAt(plan: LiftPlan, i: number, u: number) {
  const a = plan.supports[i]
  const b = plan.supports[i + 1]
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  return a.top + (b.top - a.top) * u - 4 * plan.sag[i] * len * u * (1 - u)
}

/**
 * One cable: side = +1 for the up track (right of the uphill direction), -1 for the down track.
 * Points every ~10 m, with cumulative length in `s`, always running bottom → top.
 */
export function track(plan: LiftPlan, side: 1 | -1, offset = 0): PathPoint[] {
  const { supports, spec } = plan
  const half = (spec.gauge / 2) * side + offset
  const out: PathPoint[] = []
  // Offset each support sideways along the average direction there (keeps bends tidy).
  const off = supports.map((p) => ({ x: p.x + Math.sin(p.angle) * half, y: p.y - Math.cos(p.angle) * half }))
  for (let i = 0; i < supports.length - 1; i++) {
    const a = off[i]
    const b = off[i + 1]
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    const k = Math.max(1, Math.ceil(len / 10))
    const angle = Math.atan2(b.y - a.y, b.x - a.x)
    for (let j = i === 0 ? 0 : 1; j <= k; j++) {
      const u = j / k
      out.push({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, h: cableAt(plan, i, u), angle, s: 0 })
    }
  }
  for (let i = 1; i < out.length; i++)
    out[i].s = out[i - 1].s + Math.hypot(out[i].x - out[i - 1].x, out[i].y - out[i - 1].y, out[i].h - out[i - 1].h)
  return out
}

/** Whether a point (by its distance along the line) lies in a station. */
function stationZones(plan: LiftPlan): [number, number][] {
  const zones: [number, number][] = []
  let along = 0
  let start: number | null = null
  plan.supports.forEach((p, i) => {
    if (i > 0) along += Math.hypot(p.x - plan.supports[i - 1].x, p.y - plan.supports[i - 1].y)
    if (p.station && start === null) start = along
    if (!p.station && start !== null) {
      zones.push([start - 6, along - Math.hypot(p.x - plan.supports[i - 1].x, p.y - plan.supports[i - 1].y) + 6])
      start = null
    }
  })
  if (start !== null) zones.push([start - 6, along + 6])
  return zones
}

/**
 * The closed loop circulating cabins follow: up the right-hand cable, round the top station, down
 * the other cable and round the bottom station. `s` is cumulative travel time (slow in stations).
 */
export function cabinLoop(plan: LiftPlan): PathPoint[] {
  const { spec } = plan
  const up = track(plan, 1)
  const down = track(plan, -1).reverse()
  const zones = stationZones(plan)
  // Share of the way up for each track point (both tracks measure from the bottom), for the station test.
  const upLen = up[up.length - 1].s
  const downLen = down[0].s
  const inStation = (fraction: number) => {
    const d = fraction * lineLenH(plan)
    return zones.some(([a, b]) => d >= a && d <= b)
  }
  const turn = (from: PathPoint, to: PathPoint, center: Support): PathPoint[] => {
    // Half circle around the station end, beyond the last point.
    const pts: PathPoint[] = []
    const r = spec.gauge / 2
    const a0 = Math.atan2(from.y - center.y, from.x - center.x)
    for (let k = 1; k < 8; k++) {
      const a = a0 + (Math.PI * k) / 8
      const angle = a + Math.PI / 2
      pts.push({ x: center.x + Math.cos(a) * r, y: center.y + Math.sin(a) * r, h: from.h + ((to.h - from.h) * k) / 8, angle, s: 0 })
    }
    return pts
  }
  const top = plan.supports[plan.supports.length - 1]
  const bottom = plan.supports[0]
  const loop: { p: PathPoint; station: boolean }[] = [
    ...up.map((p) => ({ p, station: inStation(p.s / upLen) })),
    ...turn(up[up.length - 1], down[0], top).map((p) => ({ p, station: true })),
    ...down.map((p) => ({ p: { ...p, angle: p.angle + Math.PI }, station: inStation(p.s / downLen) })),
    ...turn(down[down.length - 1], up[0], bottom).map((p) => ({ p, station: true })),
  ]
  // Both turns sweep counter-clockwise: round the far side of the top and of the bottom station.
  const out: PathPoint[] = []
  let t = 0
  loop.forEach(({ p, station }, i) => {
    if (i > 0) {
      const q = loop[i - 1].p
      const d = Math.hypot(p.x - q.x, p.y - q.y, p.h - q.h)
      t += d / (station && loop[i - 1].station ? spec.stationSpeed : spec.speed)
    }
    out.push({ ...p, s: t })
  })
  // Close the loop back to the start.
  const last = out[out.length - 1]
  const first = out[0]
  t += Math.hypot(first.x - last.x, first.y - last.y, first.h - last.h) / spec.stationSpeed
  out.push({ ...first, s: t })
  return out
}

function lineLenH(plan: LiftPlan) {
  let d = 0
  for (let i = 1; i < plan.supports.length; i++)
    d += Math.hypot(plan.supports[i].x - plan.supports[i - 1].x, plan.supports[i].y - plan.supports[i - 1].y)
  return d
}

/** Point at parameter s (length or time) along a path, by binary search; `hint` speeds it up. */
export function pointAt(path: PathPoint[], s: number, out: PathPoint): PathPoint {
  let lo = 0
  let hi = path.length - 1
  if (s <= path[0].s) return Object.assign(out, path[0])
  if (s >= path[hi].s) return Object.assign(out, path[hi])
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (path[mid].s <= s) lo = mid
    else hi = mid
  }
  const a = path[lo]
  const b = path[hi]
  const u = (s - a.s) / (b.s - a.s || 1)
  out.x = a.x + (b.x - a.x) * u
  out.y = a.y + (b.y - a.y) * u
  out.h = a.h + (b.h - a.h) * u
  // Heading follows the segment; blend smoothly through turns.
  let da = b.angle - a.angle
  while (da > Math.PI) da -= 2 * Math.PI
  while (da < -Math.PI) da += 2 * Math.PI
  out.angle = a.angle + da * u
  out.s = s
  return out
}
