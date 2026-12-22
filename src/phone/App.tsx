import { useEffect, useMemo, useRef, useState } from 'react'
import { distance, km } from './geo'
import { downloadArea, listAreas, openStored, storedArea, type AreaInfo, type Pack, type Point3 } from './pack'
import { DarkScreen, day, DonePanel, metres, RoutePanel, sacTime, title, TourPanel } from './panels'
import { PhoneMap } from './PhoneMap'
import { toGpx, type TourInfo } from './recorder'
import { deleteTour, listTours, loadPoints } from './tours'
import { usePosition, watchCompass } from './usePosition'
import { useScreenOn, useTour } from './useTour'

type Follow = 'off' | 'on' | 'moved'
const mb = (bytes: number) => `${Math.round(bytes / 1e6)} MB`

export default function App() {
  const [pack, setPack] = useState<Pack | null>(null)
  const [opening, setOpening] = useState(true)
  const [offered, setOffered] = useState<AreaInfo | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    void (async () => {
      const stored = storedArea()
      const open = stored && (await openStored(stored).catch(() => null))
      if (open) setPack(open)
      setOpening(false)
      const areas = await listAreas().catch(() => null)
      if (!areas) return void (!open && setProblem('No connection. The map has to be downloaded once with internet.'))
      if (!open || areas[0].hash !== stored?.hash) setOffered(areas[0])
    })()
  }, [])

  const download = async () => {
    if (!offered) return location.reload()
    setProblem(null)
    setProgress(0)
    try {
      await downloadArea(offered, setProgress)
      const next = await openStored(offered)
      if (!next) throw new Error('Saved map could not be opened')
      setPack(next)
      setOffered(null)
    } catch (err) {
      console.error(err)
      setProblem('The download stopped. Check your connection and free storage, then try again.')
    } finally {
      setProgress(null)
    }
  }

  if (opening) return null
  if (!pack) {
    return (
      <main className="welcome">
        <img src={`${import.meta.env.BASE_URL}phone/icon-192.png`} alt="" width={88} height={88} />
        <h1>Firn Tour</h1>
        <p>Download the map once at home. After that it works without a connection.</p>
        <button className="primary" onClick={() => void download()} disabled={progress !== null}>
          {progress !== null ? `Downloading ${Math.round(progress * 100)} %` : offered ? `Download ${offered.name}` : 'Try again'}
        </button>
        {progress !== null ? <progress value={progress} aria-label="Download" /> : offered && <small>{mb(offered.bytes)}, best over Wi-Fi</small>}
        {problem && <p className="problem" role="alert">{problem}</p>}
      </main>
    )
  }
  return (
    <Tour key={pack.index.area.id + (offered ? '' : 'latest')} pack={pack}>
      {offered && (
        <button className="update" onClick={() => void download()} disabled={progress !== null}>
          {progress !== null ? `Downloading ${Math.round(progress * 100)} %` : problem ? 'Update failed. Try again' : `New map version (${mb(offered.bytes)})`}
        </button>
      )}
    </Tour>
  )
}

function Tour({ pack, children }: { pack: Pack; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const dock = useRef<HTMLDivElement>(null)
  const map = useRef<PhoneMap | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [is3d, set3d] = useState(false)
  const [bearing, setBearing] = useState(0)
  const [follow, setFollow] = useState<Follow>('off')
  const [selected, setSelected] = useState<string | null>(null)
  const [list, setList] = useState<'routes' | 'tours' | null>(null)
  const [tours, setTours] = useState<TourInfo[]>([])
  const [shown, setShown] = useState<TourInfo | null>(null)
  const [dark, setDark] = useState(false)
  const [height, setHeight] = useState<number | null>(null)
  const gps = usePosition(follow !== 'off')
  const { tour, ready, unsaved, start, turnAround, finish } = useTour(pack, gps)
  const running = tour !== null
  const screenOn = useScreenOn(running)

  const routes = useMemo(() => [...pack.index.data.routes].sort((a, b) => title(a).localeCompare(title(b))), [pack])
  const route = running ? null : (routes.find((r) => r.id === selected) ?? null)
  const inside = gps.fix && pack.contains(gps.fix.lon, gps.fix.lat)
  // Height of the panel at the bottom, which hides that part of the map.
  const covered = () => (innerWidth > innerHeight ? 0 : (dock.current?.lastElementChild?.clientHeight ?? 0))
  const refresh = () => void listTours().then((all) => setTours(all.filter((t) => t.ended !== null)), () => setTours([]))

  useEffect(refresh, [running])
  // A tour that was running when the app closed carries on.
  useEffect(() => { if (running) setFollow((f) => (f === 'off' ? 'on' : f)) }, [running])

  useEffect(() => {
    const m = new PhoneMap(box.current!, pack)
    map.current = m
    if (import.meta.env.DEV) Object.assign(window, { phoneMap: m })
    m.map.once('load', () => setLoaded(true))
    m.onMovedByHand = () => setFollow((f) => (f === 'on' ? 'moved' : f))
    m.onBearing = setBearing
    return () => { m.destroy(); map.current = null; setLoaded(false) }
  }, [pack])
  useEffect(() => {
    // During a tour a stray touch must not swap the route.
    if (map.current) map.current.onRoute = running ? undefined : (id) => { setSelected(id); setShown(null) }
  }, [running, pack])

  useEffect(() => map.current?.set3d(is3d), [is3d])
  useEffect(() => {
    if (loaded) map.current?.select(running ? null : selected, covered())
  }, [selected, loaded, running])

  const [part, setPart] = useState<Point3[] | null>(null)
  const guide = tour ? (tour.path?.points ?? null) : part
  useEffect(() => {
    if (loaded) map.current?.guide(guide)
  }, [guide, loaded])

  const recorded = tour?.points.length ?? 0
  useEffect(() => {
    if (!loaded) return
    if (tour) return map.current?.track(tour.points)
    if (!shown) return map.current?.track([])
    let current = true
    void loadPoints(shown.id).then((points) => current && map.current?.track(points, true, covered()))
    return () => { current = false }
  }, [tour, recorded, shown, loaded])

  useEffect(() => {
    if (loaded) map.current?.setPosition(inside ? gps.fix : null, follow === 'on', covered())
    if (!inside || !gps.fix) return setHeight(null)
    let current = true
    void pack.heightAt(gps.fix.lon, gps.fix.lat).then((h) => current && setHeight(h))
    return () => { current = false }
  }, [gps.fix, inside, follow, pack, loaded])

  useEffect(() => {
    if (follow === 'off') return
    map.current?.setHeading(null)
    return watchCompass((deg) => map.current?.setHeading(deg))
  }, [follow])

  const begin = (name: string, following: TourInfo['route']) => {
    setSelected(null)
    setShown(null)
    setFollow('on')
    void start(name, following)
  }
  const end = async () => {
    const done = await finish()
    setFollow('off')
    if (!done) return
    if (done.points.length > 1) setShown(done.info)
    else await deleteTour(done.info.id)
    refresh()
  }
  const exportGpx = async (info: TourInfo) => {
    const url = URL.createObjectURL(new Blob([toGpx(info, await loadPoints(info.id))], { type: 'application/gpx+xml' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `${new Date(info.started).toISOString().slice(0, 10)} ${info.name}.gpx`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }

  const a = pack.index.area
  const away = gps.fix && !inside ? distance([gps.fix.lon, gps.fix.lat], [(a.west + a.east) / 2, (a.south + a.north) / 2]) : null
  const message =
    gps.status === 'denied' ? 'Location is blocked. Allow it for this app in your phone settings.'
    : gps.status === 'unavailable' ? 'This browser gives no position.'
    : gps.status === 'searching' ? (running && recorded ? 'GPS signal lost. Searching…' : 'Looking for GPS…')
    : away ? `You are ${km(away)} from ${a.name}, outside this map.`
    : null

  return (
    <div className="tour">
      <div ref={box} className="map" />
      <div className="top">
        {!running && children}
        {message && <p className="note" role="status">{message}</p>}
        {unsaved && <p className="note" role="alert">The track can't be saved. Free up storage on your phone.</p>}
        {running && !screenOn && <p className="note" role="alert">Keep the screen on, or recording stops. Battery saver may be switching it off.</p>}
        {inside && height !== null && (
          <p className="note height" role="status">
            <b>{Math.round(height)} m</b> <span>GPS ± {Math.round(gps.fix!.accuracy)} m</span>
          </p>
        )}
      </div>

      <div className="dock" ref={dock}>
        <div className="buttons">
          {Math.abs(bearing) > 1 && (
            <button onClick={() => map.current?.north()} aria-label="Turn north up">
              <svg viewBox="0 0 24 24" style={{ transform: `rotate(${-bearing}deg)` }}><path d="M12 3l5 9H7z" fill="#ff5a4e" /><path d="M12 21l5-9H7z" fill="#e8edf2" /></svg>
            </button>
          )}
          <button className="mode" onClick={() => set3d(!is3d)} aria-label={is3d ? 'Switch to flat map' : 'Switch to 3D'}>{is3d ? '2D' : '3D'}</button>
          <button
            className={follow === 'on' ? 'on' : ''}
            aria-pressed={follow !== 'off'}
            aria-label={follow === 'on' ? (running ? 'Position is centred' : 'Turn GPS off') : 'Show my position'}
            onClick={() => setFollow((f) => (f === 'on' && !running ? 'off' : 'on'))}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="6" /><path d="M12 2v4M12 18v4M2 12h4M18 12h4" />{follow !== 'off' && <circle cx="12" cy="12" r="2.4" fill="currentColor" />}</svg>
          </button>
        </div>
        {tour ? (
          <TourPanel tour={tour} fix={gps.fix} onTurn={() => void turnAround()} onFinish={() => void end()} onDark={() => setDark(true)} />
        ) : shown ? (
          <DonePanel key={shown.id} info={shown} onClose={() => setShown(null)} onExport={() => void exportGpx(shown)}
            onDelete={() => void deleteTour(shown.id).then(() => { setShown(null); refresh() })} />
        ) : route ? (
          <RoutePanel key={route.id} route={route} pack={pack} onPart={setPart} onClose={() => setSelected(null)}
            onStart={(part, reversed) => begin(title(route), { id: route.id, part, reversed })} />
        ) : (
          <div className="bar">
            <button onClick={() => setList('routes')}>Routes <span>{routes.length}</span></button>
            <button disabled={!ready} onClick={() => begin('My tour', null)}><i className="rec" /> Record</button>
          </div>
        )}
      </div>

      {list && (
        <section className="sheet list" aria-label="Routes and tours">
          <header>
            <div className="tabs" role="tablist">
              <button role="tab" aria-selected={list === 'routes'} onClick={() => setList('routes')}>Ski routes</button>
              <button role="tab" aria-selected={list === 'tours'} onClick={() => setList('tours')}>My tours</button>
            </div>
            <button onClick={() => setList(null)}>Close</button>
          </header>
          {list === 'routes' ? (
            <ul>
              {routes.map((r) => (
                <li key={r.id}>
                  <button onClick={() => { setSelected(r.id); setShown(null); setList(null) }}>
                    <span><b>{title(r)}</b><small>{r.name}</small></span>
                    <span className="figures"><b>{r.difficulty}</b><small>{[r.ascent ? `↑ ${r.ascent} m` : r.descent ? `↓ ${r.descent} m` : null, sacTime(r)].filter(Boolean).join(' · ')}</small></span>
                  </button>
                </li>
              ))}
            </ul>
          ) : tours.length ? (
            <ul>
              {tours.map((t) => (
                <li key={t.id}>
                  <button onClick={() => { setShown(t); setSelected(null); setList(null) }}>
                    <span><b>{t.name}</b><small>{day(t.started)}</small></span>
                    <span className="figures"><b>{km(t.distance)}</b><small>↑ {metres(t.up)}</small></span>
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="empty">No tours yet. Start a route or tap Record, and your track is kept here on your phone.</p>}
        </section>
      )}
      {dark && tour && <DarkScreen tour={tour} onWake={() => setDark(false)} />}
    </div>
  )
}
