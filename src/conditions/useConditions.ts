import { useEffect, useState } from 'react'
import type { MapEngine } from '../map/MapEngine'
import { loadBulletin, type RegionBulletin } from './bulletin'
import { loadStation, STATIONS, type StationReading } from './stations'

export interface ConditionsState {
  bulletins: RegionBulletin[]
  bulletinError: string | null
  stations: StationReading[]
  stationsError: string | null
  region: RegionBulletin | null
  setRegionId(id: string): void
  critical: boolean
  setCritical(v: boolean): void
  dangerMap: boolean
  setDangerMap(v: boolean): void
  stationsOn: boolean
  setStationsOn(v: boolean): void
}

const REFRESH = 30 * 60e3 // SLF publishes at 08:00 and 17:00; stations every 30 min.

export function useConditions(engine: MapEngine | null): ConditionsState {
  const [bulletins, setBulletins] = useState<RegionBulletin[]>([])
  const [bulletinError, setBulletinError] = useState<string | null>(null)
  const [stations, setStations] = useState<StationReading[]>([])
  const [stationsError, setStationsError] = useState<string | null>(null)
  const [regionId, setRegionId] = useState<string | null>(null)
  const [critical, setCritical] = useState(false)
  const [dangerMap, setDangerMap] = useState(false)
  const [stationsOn, setStationsOn] = useState(true)

  useEffect(() => {
    let alive = true
    const load = () => {
      loadBulletin().then(
        (b) => {
          if (!alive) return
          setBulletins(b)
          setBulletinError(null)
        },
        (err) => alive && setBulletinError(err instanceof Error ? err.message : String(err)),
      )
      // A static host (GitHub Pages) has no forward for SLF's station data (see vite.config.ts).
      if (import.meta.env.VITE_STATIC_HOST) {
        setStationsError('Snow station readings need the app running on its own server, so they are not available in this online version.')
        return
      }
      Promise.allSettled(STATIONS.map(loadStation)).then((rs) => {
        if (!alive) return
        const ok = rs.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
        setStations(ok)
        setStationsError(ok.length ? null : 'SLF station data is unavailable right now.')
      })
    }
    load()
    const t = setInterval(load, REFRESH)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [])

  useEffect(() => engine?.conditions.setBulletin(bulletins), [engine, bulletins])
  useEffect(() => engine?.conditions.setRegionsVisible(dangerMap), [engine, dangerMap])
  useEffect(() => engine?.setCriticalTerrain(critical && bulletins.length ? bulletins : null), [engine, critical, bulletins])
  useEffect(() => engine?.conditions.setStations(stations), [engine, stations])
  useEffect(() => engine?.conditions.setStationsVisible(stationsOn), [engine, stationsOn])

  return {
    bulletins,
    bulletinError,
    stations,
    stationsError,
    region: bulletins.find((b) => b.regionId === regionId) ?? bulletins[0] ?? null,
    setRegionId,
    critical,
    setCritical,
    dangerMap,
    setDangerMap,
    stationsOn,
    setStationsOn,
  }
}
