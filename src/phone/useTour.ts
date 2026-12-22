import { useCallback, useEffect, useRef, useState } from 'react'
import { buildPath, resample, type Path } from './follow'
import type { Pack, PackRoute, Point3 } from './pack'
import { newTour, Recorder, type TourInfo } from './recorder'
import { loadPoints, listTours, saveTour } from './tours'
import type { GpsState } from './usePosition'

/** A route line with a point every 25 m and the ground heights of the map. */
export async function pathFor(pack: Pack, line: Point3[], reversed: boolean): Promise<Path> {
  const points = resample(line, 25)
  await Promise.all(points.map(async (p, i) => { points[i] = [p[0], p[1], (await pack.heightAt(p[0], p[1])) ?? p[2]] }))
  return buildPath(reversed ? points.reverse() : points)
}

/** The running tour, if there is one. It survives closing the app. */
export function useTour(pack: Pack, gps: GpsState) {
  const rec = useRef<Recorder | null>(null)
  const queue = useRef(Promise.resolve())
  const [, redraw] = useState(0)
  const [ready, setReady] = useState(false)
  const [unsaved, setUnsaved] = useState(false)
  const changed = () => redraw((n) => n + 1)

  const save = useCallback(async (...args: Parameters<typeof saveTour>) => {
    try {
      await saveTour(...args)
      setUnsaved(false)
    } catch (err) {
      console.error(err)
      setUnsaved(true)
    }
  }, [])

  const open = useCallback(async (info: TourInfo, points: Awaited<ReturnType<typeof loadPoints>>) => {
    const r = new Recorder(info, points)
    const line = info.route && pack.index.data.routes.find((x) => x.id === info.route!.id)?.lines[info.route.part]
    if (line) r.path = await pathFor(pack, line, info.route!.reversed)
    rec.current = r
    changed()
  }, [pack])

  useEffect(() => {
    void (async () => {
      const running = (await listTours().catch(() => [])).find((t) => t.ended === null)
      if (running) await open(running, await loadPoints(running.id))
      setReady(true)
    })()
  }, [open])

  // One reading after the other, in the order they came.
  useEffect(() => {
    const fix = gps.fix
    if (!fix) return
    queue.current = queue.current.then(async () => {
      const r = rec.current
      if (!r || r.info.ended !== null) return
      const wasOff = r.off
      const point = r.add(fix, await pack.heightAt(fix.lon, fix.lat))
      if (r.off && !wasOff) navigator.vibrate?.([500, 200, 500, 200, 500])
      changed()
      if (point) await save(r.info, point)
    }).catch((err) => console.error(err))
  }, [gps.fix, pack, save])

  return {
    ready,
    unsaved,
    tour: rec.current,
    start: async (name: string, route: TourInfo['route']) => {
      const info = newTour(name, route, Date.now())
      await open(info, [])
      await save(info)
    },
    turnAround: async () => {
      const r = rec.current
      if (!r?.path) return
      r.turnAround(buildPath([...r.path.points].reverse()))
      changed()
      await save(r.info)
    },
    /** Ends the tour and returns it. */
    finish: async () => {
      const r = rec.current
      if (!r) return null
      await queue.current
      r.info.ended = Date.now()
      await save(r.info)
      rec.current = null
      changed()
      return r
    },
  }
}

/** Keeps the screen on while `active`; browsers stop GPS when it goes dark. */
export function useScreenOn(active: boolean) {
  const [on, setOn] = useState(true)
  useEffect(() => {
    if (!active) return
    let lock: WakeLockSentinel | null = null
    let ended = false
    const ask = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        lock = await navigator.wakeLock.request('screen')
        if (ended) void lock.release()
        else setOn(true)
      } catch {
        if (!ended) setOn(false)
      }
    }
    void ask()
    document.addEventListener('visibilitychange', ask)
    return () => {
      ended = true
      document.removeEventListener('visibilitychange', ask)
      void lock?.release()
    }
  }, [active])
  return on
}

/** Usual way round: as drawn, unless the route is described as a descent but drawn uphill. */
export function startsReversed(r: PackRoute) {
  const line = r.lines[0]
  return r.lines.length === 1 && (r.descent ?? 0) > 2 * (r.ascent ?? 0) && line.at(-1)![2] > line[0][2]
}
