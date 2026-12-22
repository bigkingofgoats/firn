// A tour while it runs: which GPS readings count, how far and how high, and where you are on the
// route. No browser parts in here, so scripts/phone/test-recorder.ts can walk whole tours.
import { Climb, left, locate, OffRoute, type OnPath, type Path } from './follow.ts'
import { distance } from './geo.ts'
import type { Fix } from './PhoneMap.ts'

export interface TrackPoint {
  lon: number
  lat: number
  /** Ground height from the map; null outside it. */
  h: number | null
  t: number
  /** The app was closed or had no GPS before this point. */
  gap?: true
}

export interface TourInfo {
  id: string
  name: string
  started: number
  ended: number | null
  /** The route being followed; null when only recording. */
  route: { id: string; part: number; reversed: boolean } | null
  /** Place along the route, metres; null until the route has been reached. */
  along: number | null
  distance: number
  up: number
  down: number
  /** Height the climb is counted from. */
  level: number | null
}

const WORST_ACCURACY = 50 // metres; worse readings are not recorded
const GAP_TIME = 60_000
const GAP_DISTANCE = 100
const TOO_FAST = 45 // m/s; faster is a GPS jump

export function newTour(name: string, route: TourInfo['route'], now: number): TourInfo {
  return { id: `${now.toString(36)}`, name, started: now, ended: null, route, along: null, distance: 0, up: 0, down: 0, level: null }
}

export class Recorder {
  info: TourInfo
  points: TrackPoint[]
  path: Path | null = null
  /** Place on the route at the last reading. */
  on: OnPath | null = null
  private alarm = new OffRoute()
  private seen: number | null
  private jumps = 0

  constructor(info: TourInfo, points: TrackPoint[] = []) {
    this.info = info
    this.points = points
    this.seen = points.at(-1)?.t ?? null
    this.alarm.joined = info.along !== null
  }

  get off() {
    return this.alarm.off
  }
  get joined() {
    return this.alarm.joined
  }
  get left() {
    return this.path && left(this.path, this.info.along ?? 0)
  }
  get arrived() {
    return !!this.path && this.joined && this.path.length - (this.info.along ?? 0) < 40
  }

  /** Takes a reading. Returns the point to be stored, or null if there is nothing new. */
  add(fix: Fix, h: number | null): TrackPoint | null {
    if (fix.accuracy > WORST_ACCURACY) return null
    const last = this.points.at(-1)
    const moved = last ? distance([last.lon, last.lat], [fix.lon, fix.lat]) : Infinity
    const pause = this.seen === null ? 0 : fix.time - this.seen
    const gap = pause > GAP_TIME && moved > GAP_DISTANCE
    if (last && !gap && moved > 60 && moved / Math.max(1, (fix.time - last.t) / 1000) > TOO_FAST && ++this.jumps < 4) return null
    this.jumps = 0
    this.seen = fix.time

    if (this.path) {
      this.on = locate(this.path, [fix.lon, fix.lat], fix.accuracy, gap ? null : this.info.along)
      this.alarm.update(this.on.off, fix.accuracy)
      if (this.alarm.joined && !this.alarm.off) this.info.along = this.on.along
    }

    // While standing, GPS wanders by a few metres, which must not add up to kilometres.
    if (last && moved < Math.max(8, Math.min(25, fix.accuracy * 0.8))) return null
    const point: TrackPoint = { lon: fix.lon, lat: fix.lat, h, t: fix.time }
    if (gap) point.gap = true
    else if (last) this.info.distance += moved
    if (h !== null) {
      const climb = new Climb(gap ? null : this.info.level)
      climb.add(h)
      this.info.up += climb.up
      this.info.down += climb.down
      this.info.level = climb.level
    }
    this.points.push(point)
    return point
  }

  /** Same route the other way, for the descent. */
  turnAround(path: Path) {
    this.path = path
    this.on = null
    if (this.info.route) this.info.route = { ...this.info.route, reversed: !this.info.route.reversed }
    if (this.info.along !== null) this.info.along = Math.max(0, path.length - this.info.along)
  }
}

/** Track pieces between gaps. */
export function pieces(points: TrackPoint[]) {
  const out: TrackPoint[][] = []
  for (const p of points) {
    if (p.gap || !out.length) out.push([])
    out.at(-1)!.push(p)
  }
  return out
}

export function toGpx(info: TourInfo, points: TrackPoint[]) {
  const name = info.name.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`)
  const segments = pieces(points).map((seg) => '<trkseg>\n' + seg.map((p) =>
    `<trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">${p.h === null ? '' : `<ele>${p.h.toFixed(1)}</ele>`}<time>${new Date(p.t).toISOString()}</time></trkpt>`).join('\n') + '\n</trkseg>')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Firn Tour" xmlns="http://www.topografix.com/GPX/1/1">\n<trk><name>${name}</name>\n${segments.join('\n')}\n</trk>\n</gpx>\n`
}
