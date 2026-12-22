// The maths behind a tour: a route with distances and climbs, where you are along it, what is
// left, and when you have left it. Pure functions, tested by scripts/phone/test-follow.ts.
import { distance } from './geo.ts'
import type { Point3 } from './pack.ts'

/** Height changes smaller than this are treated as noise when climbs are added up (metres). */
const CLIMB_NOISE = 8

export interface Path {
  points: Point3[]
  /** Distance from the start at every point, metres. */
  along: number[]
  /** Metres climbed and descended from the start up to every point. */
  up: number[]
  down: number[]
  length: number
}

/** Adds up climbs, ignoring small bumps. */
export class Climb {
  up = 0
  down = 0
  private ref: number | null
  constructor(start: number | null = null) {
    this.ref = start
  }
  get level() {
    return this.ref
  }
  add(height: number) {
    this.ref ??= height
    const change = height - this.ref
    if (Math.abs(change) < CLIMB_NOISE) return
    if (change > 0) this.up += change
    else this.down -= change
    this.ref = height
  }
}

export function buildPath(points: Point3[]): Path {
  const path: Path = { points, along: [], up: [], down: [], length: 0 }
  const climb = new Climb()
  points.forEach((p, i) => {
    if (i) path.length += distance(points[i - 1], p)
    climb.add(p[2])
    path.along.push(path.length)
    path.up.push(climb.up)
    path.down.push(climb.down)
  })
  // The rest below the noise limit, or the climb to a summit would end a few metres short.
  const rest = points.length ? points.at(-1)![2] - climb.level! : 0
  path.up[path.up.length - 1] += Math.max(0, rest)
  path.down[path.down.length - 1] += Math.max(0, -rest)
  return path
}

export interface OnPath {
  /** Distance from the start, metres. */
  along: number
  /** Distance to the route, metres, and the nearest place on it. */
  off: number
  at: [number, number]
}

/**
 * The nearest place on the route. Where the route passes close to itself (hairpins, same way up
 * and down), the place that fits best with `last`, the previous position along the route.
 */
export function locate(path: Path, pos: readonly [number, number], accuracy: number, last: number | null): OnPath {
  const kx = 111_320 * Math.cos((pos[1] * Math.PI) / 180)
  const ky = 111_320
  const near: OnPath[] = []
  let best = Infinity
  for (let i = 1; i < path.points.length; i++) {
    const a = path.points[i - 1]
    const b = path.points[i]
    const ax = (a[0] - pos[0]) * kx, ay = (a[1] - pos[1]) * ky
    const dx = (b[0] - a[0]) * kx, dy = (b[1] - a[1]) * ky
    const len2 = dx * dx + dy * dy
    const t = len2 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2)) : 0
    const off = Math.hypot(ax + t * dx, ay + t * dy)
    best = Math.min(best, off)
    near.push({ off, along: path.along[i - 1] + t * (path.along[i] - path.along[i - 1]), at: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])] })
  }
  const slack = best + Math.max(12, Math.min(40, accuracy))
  const from = last ?? 0
  return near.filter((n) => n.off <= slack).reduce((a, b) => {
    // Being closer counts too, or the position would lag behind along the route.
    const cost = (n: OnPath) => n.off + Math.abs(n.along - from) * (last === null ? 0 : 0.2)
    return cost(b) < cost(a) ? b : a
  })
}

function valueAt(path: Path, list: number[], along: number) {
  let i = path.along.findIndex((d) => d >= along)
  if (i <= 0) i = i < 0 ? list.length - 1 : 1
  const span = path.along[i] - path.along[i - 1]
  const t = span ? Math.min(1, Math.max(0, (along - path.along[i - 1]) / span)) : 1
  return list[i - 1] + t * (list[i] - list[i - 1])
}

export function left(path: Path, along: number) {
  return {
    distance: Math.max(0, path.length - along),
    up: Math.max(0, path.up.at(-1)! - valueAt(path, path.up, along)),
    down: Math.max(0, path.down.at(-1)! - valueAt(path, path.down, along)),
  }
}

/** Decides when the route has been left. One bad GPS reading must not raise the alarm. */
export class OffRoute {
  /** The route has been reached once; before that, being away from it is normal. */
  joined = false
  off = false
  private count = 0

  update(metres: number, accuracy: number) {
    const limit = Math.max(40, Math.min(100, accuracy * 1.5))
    if (metres < limit * 0.6) {
      this.joined = true
      this.off = false
      this.count = 0
    } else if (metres > limit && this.joined) {
      if (++this.count >= 3) this.off = true
    } else if (!this.off) this.count = 0
    return this.off
  }
}

/** Time to climb, the usual Swiss way: 400 m up or 4 km along per hour, the larger plus half the smaller. */
export function hoursUp(metres: number, climb: number) {
  const [along, up] = [metres / 4000, climb / 400]
  return Math.max(along, up) + Math.min(along, up) / 2
}

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west']
export function direction(from: readonly [number, number], to: readonly [number, number]) {
  const x = (to[0] - from[0]) * Math.cos((from[1] * Math.PI) / 180)
  const deg = (Math.atan2(x, to[1] - from[1]) * 180) / Math.PI
  return COMPASS[Math.round((deg + 360) / 45) % 8]
}

/** Points every `step` metres, because route lines can run hundreds of metres without one. */
export function resample(line: readonly Point3[], step: number): Point3[] {
  const out: Point3[] = [line[0]]
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i]
    const n = Math.max(1, Math.round(distance(a, b) / step))
    for (let k = 1; k <= n; k++) out.push([0, 1, 2].map((c) => a[c] + ((b[c] - a[c]) * k) / n) as Point3)
  }
  return out
}
