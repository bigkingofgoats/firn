import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MapEngine } from '../map/MapEngine'
import { newId, type ProfilePoint, type Route, type TrackKind, type TrackStats } from './model'
import { buildProfile, trackStats } from './profile'
import { loadSacRoutes } from './sac'
import { routeStore, useMyRoutes } from './store'

// Profiles are cached by track geometry, so reselecting a route or undoing an edit is instant.
const profileCache = new Map<string, Promise<ProfilePoint[]>>()

export interface RouteState {
  sac: Route[]
  mine: Route[]
  selected: Route | null
  /** The route being drawn or edited. */
  draft: Route | null
  activeTrack: string | null
  profiles: Map<string, ProfilePoint[]>
  stats: Map<string, TrackStats>
  computing: boolean
  select(route: Route | null, fly?: boolean): void
  newRoute(): void
  edit(route: Route): void
  copyToMine(route: Route): void
  finishEditing(save: boolean): void
  setActiveTrack(kind: TrackKind): void
  rename(route: Route, name: string): void
  remove(route: Route): void
  importRoute(route: Route): void
}

export function useRoutes(engine: MapEngine | null): RouteState {
  const [sac, setSac] = useState<Route[]>([])
  const mine = useMyRoutes()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Route | null>(null)
  const [activeTrack, setActiveTrackId] = useState<string | null>(null)
  const [profiles, setProfiles] = useState<Map<string, ProfilePoint[]>>(new Map())
  const [computing, setComputing] = useState(false)

  useEffect(() => {
    loadSacRoutes().then(setSac, (err) => console.warn('SAC routes unavailable', err))
  }, [])

  const all = useMemo(() => [...mine, ...sac], [mine, sac])
  const selected = useMemo(() => all.find((r) => r.id === selectedId) ?? null, [all, selectedId])
  const current = draft ?? selected

  // Keep the map's route lines in step with the data.
  useEffect(() => {
    engine?.routes.setRoutes(all)
  }, [engine, all])

  useEffect(() => {
    if (!engine) return
    engine.routes.onDraftChange = (r, active) => {
      setDraft(r)
      setActiveTrackId(active)
    }
  }, [engine])

  // Profiles for the current route, debounced while editing.
  const seq = useRef(0)
  useEffect(() => {
    if (!engine || !current) {
      setProfiles(new Map())
      return
    }
    const mySeq = ++seq.current
    const timer = setTimeout(
      async () => {
        setComputing(true)
        const terrain = await engine.terrainReady
        const entries = await Promise.all(
          current.tracks.map(async (t) => {
            const key = JSON.stringify(t.points)
            let p = profileCache.get(key)
            if (!p) {
              p = buildProfile(terrain, t.points)
              profileCache.set(key, p)
              p.catch(() => profileCache.delete(key))
            }
            return [t.id, await p] as const
          }),
        ).catch((err) => {
          console.warn('Profile failed', err)
          return []
        })
        if (mySeq !== seq.current) return
        setProfiles(new Map(entries))
        setComputing(false)
      },
      draft ? 250 : 0,
    )
    return () => clearTimeout(timer)
  }, [engine, current, draft])

  // Draw the selected route coloured by steepness once its profiles are in.
  useEffect(() => {
    if (!engine || draft) return
    const ready = selected && selected.tracks.every((t) => profiles.has(t.id))
    engine.routes.showSelected(ready ? selected : null, profiles)
  }, [engine, selected, profiles, draft])

  const stats = useMemo(() => {
    const m = new Map<string, TrackStats>()
    for (const t of current?.tracks ?? []) {
      const p = profiles.get(t.id)
      if (p) m.set(t.id, trackStats(t, p))
    }
    return m
  }, [current, profiles])

  const select = useCallback(
    (route: Route | null, fly = true) => {
      if (draft) return
      setSelectedId(route?.id ?? null)
      if (route && fly) engine?.flyToRoute(route)
      if (route) {
        engine?.selectLift(null)
        engine?.clearPoint()
      }
    },
    [engine, draft],
  )

  const startEditing = useCallback(
    (route: Route, kind: TrackKind = 'ascent') => {
      if (!engine) return
      engine.selectLift(null)
      engine.clearPoint()
      engine.routes.startEditing(route, kind)
    },
    [engine],
  )

  return {
    sac,
    mine,
    selected,
    draft,
    activeTrack,
    profiles,
    stats,
    computing,
    select,
    newRoute: () => {
      setSelectedId(null)
      const n = mine.filter((r) => r.name.startsWith('New route')).length
      startEditing({ id: newId('route'), source: 'user', name: n ? `New route ${n + 1}` : 'New route', tracks: [] })
    },
    edit: (route) => startEditing(route, route.tracks[0]?.kind ?? 'ascent'),
    copyToMine: (route) => {
      const copy: Route = {
        ...structuredClone(route),
        id: newId('route'),
        source: 'user',
        name: route.summit ? `${route.summit} – ${route.name}` : route.name,
        notes: route.url ? `Based on the SAC route: ${route.url}` : undefined,
        tracks: route.tracks.map((t) => ({ ...t, id: newId('trk'), kind: 'ascent' as const })),
      }
      routeStore.save(copy)
      setSelectedId(copy.id)
    },
    finishEditing: (save) => {
      if (!engine) return
      const result = engine.routes.stopEditing(save)
      setDraft(null)
      setActiveTrackId(null)
      if (result && result.tracks.length) {
        const saved = routeStore.save(result)
        setSelectedId(saved.id)
      }
    },
    setActiveTrack: (kind) => engine?.routes.setActiveTrack(kind),
    rename: (route, name) => {
      if (route.source === 'user' && name.trim()) routeStore.save({ ...route, name: name.trim() })
    },
    remove: (route) => {
      routeStore.remove(route.id)
      setSelectedId(null)
    },
    importRoute: (route) => {
      const saved = routeStore.save(route)
      setSelectedId(saved.id)
      engine?.flyToRoute(saved)
    },
  }
}
