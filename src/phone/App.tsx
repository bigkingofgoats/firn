import { useEffect, useMemo, useRef, useState } from 'react'
import { difficultyLabel } from '../routes/model'
import { distance, km, lengthOf } from './geo'
import { downloadArea, listAreas, openStored, storedArea, type AreaInfo, type Pack, type PackRoute } from './pack'
import { PhoneMap } from './PhoneMap'
import { usePosition, watchCompass } from './usePosition'

type Follow = 'off' | 'on' | 'moved'
const mb = (bytes: number) => `${Math.round(bytes / 1e6)} MB`
const title = (r: PackRoute) => (r.summit ?? r.name ?? 'Route').split(' / ')[0]
const time = (r: PackRoute) => r.ascentTime?.replace(/^0/, '') ?? null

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
  const map = useRef<PhoneMap | null>(null)
  const [is3d, set3d] = useState(false)
  const [bearing, setBearing] = useState(0)
  const [follow, setFollow] = useState<Follow>('off')
  const [selected, setSelected] = useState<string | null>(null)
  const [list, setList] = useState(false)
  const [height, setHeight] = useState<number | null>(null)
  const gps = usePosition(follow !== 'off')

  const routes = useMemo(() => [...pack.index.data.routes].sort((a, b) => title(a).localeCompare(title(b))), [pack])
  const route = routes.find((r) => r.id === selected) ?? null
  const inside = gps.fix && pack.contains(gps.fix.lon, gps.fix.lat)

  useEffect(() => {
    const m = new PhoneMap(box.current!, pack)
    map.current = m
    if (import.meta.env.DEV) Object.assign(window, { phoneMap: m })
    m.onRoute = (id) => { setSelected(id); setList(false) }
    m.onMovedByHand = () => setFollow((f) => (f === 'on' ? 'moved' : f))
    m.onBearing = setBearing
    return () => { m.destroy(); map.current = null }
  }, [pack])

  useEffect(() => map.current?.set3d(is3d), [is3d])
  useEffect(() => {
    const m = map.current
    if (!m) return
    const go = () => m.select(selected, 190)
    if (m.map.isStyleLoaded()) go()
    else if (selected) m.map.once('load', go)
  }, [selected])

  useEffect(() => {
    map.current?.setPosition(inside ? gps.fix : null, follow === 'on')
    if (!inside || !gps.fix) return setHeight(null)
    let current = true
    void pack.heightAt(gps.fix.lon, gps.fix.lat).then((h) => current && setHeight(h))
    return () => { current = false }
  }, [gps.fix, inside, follow, pack])

  useEffect(() => {
    if (follow === 'off') return
    map.current?.setHeading(null)
    return watchCompass((deg) => map.current?.setHeading(deg))
  }, [follow])

  const a = pack.index.area
  const away = gps.fix && !inside ? distance([gps.fix.lon, gps.fix.lat], [(a.west + a.east) / 2, (a.south + a.north) / 2]) : null
  const message =
    gps.status === 'denied' ? 'Location is blocked. Allow it for this app in your phone settings.'
    : gps.status === 'unavailable' ? 'This browser gives no position.'
    : gps.status === 'searching' ? 'Looking for GPS…'
    : away ? `You are ${km(away)} from ${a.name}, outside this map.`
    : null

  return (
    <div className="tour">
      <div ref={box} className="map" />
      <div className="top">
        {children}
        {message && <p className="note" role="status">{message}</p>}
        {inside && height !== null && (
          <p className="note height" role="status">
            <b>{Math.round(height)} m</b> <span>GPS ± {Math.round(gps.fix!.accuracy)} m</span>
          </p>
        )}
      </div>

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
          aria-label={follow === 'on' ? 'Turn GPS off' : 'Show my position'}
          onClick={() => setFollow((f) => (f === 'on' ? 'off' : 'on'))}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="6" /><path d="M12 2v4M12 18v4M2 12h4M18 12h4" />{follow !== 'off' && <circle cx="12" cy="12" r="2.4" fill="currentColor" />}</svg>
        </button>
      </div>

      {list ? (
        <section className="sheet list" aria-label="Ski routes">
          <header><h2>Ski routes</h2><button onClick={() => setList(false)}>Close</button></header>
          <ul>
            {routes.map((r) => (
              <li key={r.id}>
                <button onClick={() => { setSelected(r.id); setList(false) }}>
                  <span><b>{title(r)}</b><small>{r.name}</small></span>
                  <span className="figures"><b>{r.difficulty}</b><small>{[r.ascent ? `↑ ${r.ascent} m` : r.descent ? `↓ ${r.descent} m` : null, time(r)].filter(Boolean).join(' · ')}</small></span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : route ? (
        <section className="sheet" aria-label="Selected route">
          <header><div><h2>{title(route)}{route.summitAltitude ? <small> {route.summitAltitude} m</small> : null}</h2><p>{route.name}</p></div><button onClick={() => setSelected(null)}>Close</button></header>
          <dl>
            {route.difficulty && <div><dt>{difficultyLabel(route.difficulty) ?? 'Difficulty'}</dt><dd>{route.difficulty}</dd></div>}
            {!!route.ascent && <div><dt>Ascent</dt><dd>{route.ascent} m</dd></div>}
            {!!route.descent && <div><dt>Descent</dt><dd>{route.descent} m</dd></div>}
            {time(route) ? <div><dt>Time up</dt><dd>{time(route)}</dd></div> : <div><dt>Length</dt><dd>{km(route.lines.reduce((s, l) => s + lengthOf(l), 0))}</dd></div>}
          </dl>
        </section>
      ) : (
        <button className="open-list" onClick={() => setList(true)}>Ski routes <span>{routes.length}</span></button>
      )}
    </div>
  )
}
