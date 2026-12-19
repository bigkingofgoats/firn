import { useEffect, useMemo, useRef, useState } from 'react'
import { MapEngine, type CameraInfo, type PointerInfo } from './map/MapEngine'
import type { LiftInfo } from './map/lifts'
import { Sidebar, type Tab } from './ui/Sidebar'
import { ConditionsTab, DangerLevel, type ForecastSpot } from './ui/ConditionsTab'
import { useConditions } from './conditions/useConditions'
import { mainRating } from './conditions/bulletin'
import { NavControls } from './ui/NavControls'
import { SunBar } from './ui/SunBar'
import { Readout } from './ui/Readout'
import { LiftCard, LiftTooltip } from './ui/LiftCard'
import { PointCard } from './ui/PointCard'
import type { PointMeasure } from './map/slope'
import type { Route } from './routes/model'
import { routeTitle } from './routes/sac'
import { useRoutes } from './routes/useRoutes'
import { RoutesTab } from './ui/RoutesTab'
import { RoutePanel } from './ui/RoutePanel'
import { DrawToolbar } from './ui/DrawToolbar'

export default function App() {
  const containerRef = useRef<HTMLDivElement>(null)
  const [engine, setEngine] = useState<MapEngine | null>(null)
  const [pointer, setPointer] = useState<PointerInfo | null>(null)
  const [camera, setCamera] = useState<CameraInfo>({ headingDeg: 0, pitchDeg: -30, altitude: 0 })
  const [hover, setHover] = useState<{ lift: LiftInfo; x: number; y: number } | null>(null)
  const [selected, setSelected] = useState<LiftInfo | null>(null)
  const [liftCount, setLiftCount] = useState<number | null>(null)
  const [point, setPoint] = useState<(PointMeasure & { pending?: boolean }) | null>(null)
  const [routeHover, setRouteHover] = useState<{ route: Route; x: number; y: number } | null>(null)
  const routes = useRoutes(engine)
  const conditions = useConditions(engine)
  const [tab, setTab] = useState<Tab>('routes')
  // Real sun light and shadows (off: the relief map's own fixed light).
  const [sunOn, setSunOn] = useState(false)
  useEffect(() => engine?.setShadows(sunOn), [engine, sunOn])

  // Forecast at the selected route's high point.
  const routeSpot = useMemo<ForecastSpot | null>(() => {
    const r = routes.selected
    if (!r) return null
    let top: { lat: number; lon: number; h: number } | null = null
    for (const t of r.tracks) for (const p of routes.profiles.get(t.id) ?? []) if (!top || p.h > top.h) top = p
    if (!top) return null
    return { id: 'route', label: routeTitle(r).split(' / ')[0].slice(0, 22), lat: top.lat, lon: top.lon, elevation: top.h }
  }, [routes.selected, routes.profiles])
  const badgeRating = conditions.region ? mainRating(conditions.region) : null
  const selectRoute = routes.select

  useEffect(() => {
    if (!containerRef.current) return
    const e = new MapEngine(containerRef.current)
    e.onPointer = setPointer
    e.onCamera = setCamera
    e.onLiftHover = setHover
    e.onLiftSelect = setSelected
    e.onLiftsLoaded = setLiftCount
    e.onPointSelect = setPoint
    e.onRouteHover = setRouteHover
    setEngine(e)
    // Exposed for debugging in the browser console.
    ;(window as unknown as { engine: MapEngine }).engine = e
    return () => {
      e.destroy()
      setEngine(null)
    }
  }, [])

  useEffect(() => {
    if (engine) engine.onRouteClick = (r) => selectRoute(r)
  }, [engine, selectRoute])

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || routes.draft) return
      engine?.selectLift(null)
      engine?.clearPoint()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [engine, routes.draft])

  return (
    <div className="app">
      <div ref={containerRef} className="map" />
      <div className="vignette" aria-hidden />
      {engine && (
        <>
          <Sidebar
            engine={engine}
            liftCount={liftCount}
            tab={tab}
            setTab={setTab}
            critical={conditions.critical}
            setCritical={conditions.setCritical}
            sunOn={sunOn}
            setSunOn={setSunOn}
            routesTab={<RoutesTab engine={engine} state={routes} />}
            conditionsTab={<ConditionsTab engine={engine} state={conditions} routeSpot={routeSpot} />}
          />
          {conditions.region && badgeRating && !routes.draft && (
            <button className="glass danger-badge" onClick={() => setTab('conditions')} title="Avalanche bulletin (SLF)">
              <DangerLevel rating={badgeRating} />
              <span className="danger-badge-text">
                <span className="danger-badge-label">Avalanche danger</span>
                <span className="danger-badge-region">{conditions.region.name}</span>
              </span>
            </button>
          )}
          <NavControls engine={engine} headingDeg={camera.headingDeg} />
          {selected && <LiftCard engine={engine} lift={selected} />}
          {!selected && point && <PointCard engine={engine} point={point} />}
          {!routes.draft && <SunBar engine={engine} on={sunOn} setOn={setSunOn} />}
          <Readout pointer={pointer} camera={camera} />
          {hover && hover.lift.key !== selected?.key && <LiftTooltip {...hover} />}
          {routeHover && routeHover.route.id !== routes.selected?.id && (
            <div className="lift-tooltip" style={{ transform: `translate(${routeHover.x + 14}px, ${routeHover.y + 14}px)` }}>
              <span className="lift-swatch small" style={{ background: routeHover.route.source === 'sac' ? '#ffffff' : '#2fe0ff' }} />
              {routeTitle(routeHover.route)}
              <span className="lift-tooltip-meta">{routeHover.route.source === 'sac' ? `${routeHover.route.difficulty ?? ''} · SAC` : 'My route'}</span>
            </div>
          )}
          <RoutePanel engine={engine} state={routes} bulletins={conditions.bulletins} />
          <DrawToolbar engine={engine} state={routes} />
        </>
      )}
      <div className="attribution">
        Data © <a href="https://www.swisstopo.admin.ch" target="_blank" rel="noreferrer">swisstopo</a> ·{' '}
        <a href="https://www.slf.ch" target="_blank" rel="noreferrer">SLF</a> · Open-Meteo ·{' '}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors · CesiumJS
      </div>
    </div>
  )
}
