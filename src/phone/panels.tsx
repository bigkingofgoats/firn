import { useEffect, useState } from 'react'
import { difficultyLabel } from '../routes/model'
import { direction, hoursUp, type Path } from './follow'
import { km } from './geo'
import type { Pack, PackRoute, Point3 } from './pack'
import type { Fix } from './PhoneMap'
import { Profile } from './Profile'
import { type Recorder, type TourInfo } from './recorder'
import { pathFor, startsReversed } from './useTour'

export const title = (r: PackRoute) => (r.summit ?? r.name ?? 'Route').split(' / ')[0]
export const sacTime = (r: PackRoute) => r.ascentTime?.replace(/^0/, '') ?? null
export const metres = (m: number) => `${Math.round(m)} m`
export const clock = (ms: number) => {
  const min = Math.max(0, Math.floor(ms / 60_000))
  return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')} h`
}
const about = (hours: number) => clock(Math.max(1, Math.round(hours * 12)) * 5 * 60_000)

export const Figures = ({ items }: { items: ([string, string] | null | false)[] }) => (
  <dl>{items.filter((i) => !!i).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
)

export function RoutePanel({ route, pack, onClose, onStart, onPart }: {
  route: PackRoute; pack: Pack; onClose: () => void; onStart: (part: number, reversed: boolean) => void
  /** Called with the part being looked at, to show it on the map. */
  onPart: (line: Point3[] | null) => void
}) {
  const [part, setPart] = useState(0)
  const [reversed, setReversed] = useState(startsReversed(route))
  const [path, setPath] = useState<Path | null>(null)
  useEffect(() => {
    let current = true
    void pathFor(pack, route.lines[part], reversed).then((p) => current && setPath(p))
    return () => { current = false }
  }, [pack, route, part, reversed])
  const several = route.lines.length > 1
  useEffect(() => {
    onPart(several ? route.lines[part] : null)
    return () => onPart(null)
  }, [several, route, part, onPart])

  return (
    <section className="sheet" aria-label="Selected route">
      <header>
        <div><h2>{title(route)}{route.summitAltitude ? <small> {route.summitAltitude} m</small> : null}</h2><p>{route.name}</p></div>
        <button onClick={onClose}>Close</button>
      </header>
      <Figures items={[
        !!route.difficulty && [difficultyLabel(route.difficulty) ?? 'Difficulty', route.difficulty],
        !!route.ascent && ['Ascent', metres(route.ascent)],
        !!route.descent && ['Descent', metres(route.descent)],
        !!sacTime(route) && ['Time up', sacTime(route)!],
      ]} />
      <Profile path={path} />
      <div className="row">
        {several && (
          <button onClick={() => setPart((part + 1) % route.lines.length)} aria-label={`Part ${part + 1} of ${route.lines.length}. Show the next part`}>
            Part {part + 1}/{route.lines.length}
          </button>
        )}
        <button onClick={() => setReversed(!reversed)}>Swap direction</button>
        <button className="go" onClick={() => onStart(part, reversed)}>Start</button>
      </div>
    </section>
  )
}

export function TourPanel({ tour, fix, onTurn, onFinish, onDark }: {
  tour: Recorder; fix: Fix | null; onTurn: () => void; onFinish: () => void; onDark: () => void
}) {
  const [asking, setAsking] = useState(false)
  const now = useNow()
  const { info, path, left } = tour
  const climbing = !!left && left.up > 40
  const toRoute = path && !tour.joined && tour.on
  return (
    <section className="sheet tour-panel" aria-label="Running tour">
      <header>
        <div><h2>{info.name}</h2><p><i className="rec" /> {clock(now - info.started)} · {km(info.distance)} · ↑ {metres(info.up)} · ↓ {metres(info.down)}</p></div>
        <button onClick={onDark}>Dim</button>
      </header>
      {path && left && <>
        {tour.off && fix && tour.on ? (
          <p className="alarm" role="alert"><b>Off the route</b> It is {metres(tour.on.off)} {direction([fix.lon, fix.lat], tour.on.at)} of you</p>
        ) : toRoute && fix ? (
          <p className="hint" role="status">The route is {km(tour.on!.off)} {direction([fix.lon, fix.lat], tour.on!.at)} of you</p>
        ) : tour.arrived ? (
          <p className="hint" role="status">You have reached the end. For the way back, tap Turn around.</p>
        ) : null}
        <Figures items={[
          ['Left', km(left.distance)],
          climbing ? ['Still up', metres(left.up)] : ['Still down', metres(left.down)],
          climbing && ['Time left', about(hoursUp(left.distance, left.up))],
        ]} />
        <Profile path={path} along={info.along} />
      </>}
      {asking ? (
        <div className="row">
          <button onClick={() => setAsking(false)}>Keep going</button>
          <button className="go" onClick={onFinish}>Finish and save</button>
        </div>
      ) : (
        <div className="row">
          {path && <button onClick={onTurn}>Turn around</button>}
          <button onClick={() => setAsking(true)}>Finish</button>
        </div>
      )}
    </section>
  )
}

/** Nearly black screen with the essentials: saves battery, and touches in a pocket do nothing. */
export function DarkScreen({ tour, onWake }: { tour: Recorder; onWake: () => void }) {
  const now = useNow()
  const [first, setFirst] = useState(0)
  const { info, left } = tour
  return (
    <button className="dark" onClick={(e) => (e.timeStamp - first < 900 ? onWake() : setFirst(e.timeStamp))}>
      {tour.off && <strong>Off the route</strong>}
      <b>{left ? km(left.distance) : km(info.distance)}</b>
      <span>{left ? (left.up > 40 ? `left, ${metres(left.up)} up` : `left, ${metres(left.down)} down`) : 'so far'}</span>
      <span>{clock(now - info.started)}</span>
      <small>Recording. Tap twice to wake.</small>
    </button>
  )
}

export function DonePanel({ info, onClose, onExport, onDelete }: { info: TourInfo; onClose: () => void; onExport: () => void; onDelete: () => void }) {
  const [asking, setAsking] = useState(false)
  return (
    <section className="sheet" aria-label="Saved tour">
      <header><div><h2>{info.name}</h2><p>{day(info.started)}</p></div><button onClick={onClose}>Close</button></header>
      <Figures items={[
        ['Time', clock((info.ended ?? info.started) - info.started)],
        ['Distance', km(info.distance)],
        ['Up', metres(info.up)],
        ['Down', metres(info.down)],
      ]} />
      <div className="row">
        {asking ? <>
          <button onClick={() => setAsking(false)}>Keep it</button>
          <button className="danger" onClick={onDelete}>Delete for good</button>
        </> : <>
          <button onClick={() => setAsking(true)}>Delete</button>
          <button className="go" onClick={onExport}>Save GPX file</button>
        </>}
      </div>
    </section>
  )
}

export const day = (t: number) => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })

function useNow() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 10_000)
    return () => clearInterval(id)
  }, [])
  return now
}
