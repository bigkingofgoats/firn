import { useEffect, useMemo, useState } from 'react'
import type { MapEngine } from '../map/MapEngine'
import { difficultyLabel, TRACK_STYLE, type TrackKind } from '../routes/model'
import { formatHours } from '../routes/profile'
import { downloadText, toGpx } from '../routes/gpx'
import { routeTitle } from '../routes/sac'
import type { RouteState } from '../routes/useRoutes'
import { ProfileChart } from './ProfileChart'
import { routeRisk } from '../conditions/routeRisk'
import { DANGER, PROBLEMS, type RegionBulletin } from '../conditions/bulletin'

const LEVEL_COLOR = ['#9aa4ae', DANGER.low.color, DANGER.moderate.color, DANGER.considerable.color, DANGER.high.color, DANGER.very_high.color]

const fmt = (n: number) => Math.round(n).toLocaleString('de-CH')
const km = (m: number) => (m < 1000 ? `${fmt(m)} m` : `${(m / 1000).toLocaleString('de-CH', { maximumFractionDigits: 1 })} km`)

/** Bottom panel for the selected or edited route: stats, elevation profile and actions. */
export function RoutePanel({ engine, state, bulletins }: { engine: MapEngine; state: RouteState; bulletins: RegionBulletin[] }) {
  const route = state.draft ?? state.selected
  const editing = !!state.draft
  const [trackId, setTrackId] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)

  const risk = useMemo(() => {
    const r = state.draft ?? state.selected
    return r ? routeRisk(r, state.profiles, bulletins) : null
  }, [state.draft, state.selected, state.profiles, bulletins])

  useEffect(() => {
    setRenaming(false)
    setConfirmDelete(false)
  }, [route?.id])

  if (!route) return null
  const tracks = route.tracks.filter((t) => t.points.length >= 2 || editing)
  // While editing, follow the track being drawn.
  const shownId = editing ? state.activeTrack : tracks.some((t) => t.id === trackId) ? trackId : tracks[0]?.id
  const track = tracks.find((t) => t.id === shownId) ?? tracks[0]
  const profile = track ? state.profiles.get(track.id) : undefined
  const stats = track ? state.stats.get(track.id) : undefined
  const sac = route.source === 'sac'
  const diff = difficultyLabel(route.difficulty)

  const exportGpx = () => {
    const safe = routeTitle(route).replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'route'
    downloadText(`${safe}.gpx`, toGpx(route, state.profiles))
  }

  return (
    <section className={`glass route-panel ${editing ? 'editing' : ''}`} aria-label={`Route: ${routeTitle(route)}`}>
      <div className="route-info">
        <header className="route-head">
          {renaming ? (
            <form
              className="rename"
              onSubmit={(e) => {
                e.preventDefault()
                state.rename(route, name)
                setRenaming(false)
              }}
            >
              <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onBlur={() => setRenaming(false)} aria-label="Route name" />
            </form>
          ) : (
            <h2
              title={route.source === 'user' && !editing ? 'Click to rename' : undefined}
              className={route.source === 'user' && !editing ? 'renamable' : ''}
              onClick={() => {
                if (route.source !== 'user' || editing) return
                setName(route.name)
                setRenaming(true)
              }}
            >
              {routeTitle(route)}
            </h2>
          )}
          {!editing && (
            <button className="icon-btn ghost" onClick={() => state.select(null)} aria-label="Close route" title="Close">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          )}
        </header>
        <div className="route-sub">
          {sac && route.name}
          {sac && route.summitAltitude ? ` · ${fmt(route.summitAltitude)} m` : ''}
          {!sac && (editing ? 'Drawing' : 'My route')}
        </div>
        <div className="badges">
          {route.difficulty && (
            <span className="badge diff" title={diff ? `SAC ski scale: ${diff}` : 'SAC ski scale'}>
              {route.difficulty}
              {diff && <span className="badge-sub">{diff}</span>}
            </span>
          )}
          {route.area && <span className="badge">{route.area}</span>}
          {sac && <span className="badge src">SAC route</span>}
        </div>

        {tracks.length > 1 && (
          <div className="segmented small track-tabs" role="tablist" aria-label="Track">
            {tracks.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={t.id === track?.id}
                className={t.id === track?.id ? 'on' : ''}
                onClick={() => (editing ? state.setActiveTrack(t.kind as TrackKind) : setTrackId(t.id))}
              >
                <span className="lift-swatch small" style={{ background: TRACK_STYLE[t.kind].color }} />
                {t.kind === 'route' ? `Part ${tracks.indexOf(t) + 1}` : TRACK_STYLE[t.kind].label}
              </button>
            ))}
          </div>
        )}

        <dl className="route-stats">
          <Stat label="Distance" value={stats ? km(stats.length) : '—'} />
          <Stat label="Climb" value={stats ? `${fmt(stats.ascent)} m` : '—'} />
          <Stat label="Descent" value={stats ? `${fmt(stats.descent)} m` : '—'} />
          <Stat label="High point" value={stats ? `${fmt(stats.maxH)} m` : '—'} />
          <Stat
            label="Steepest"
            value={stats ? `${Math.round(stats.maxSlope)}°` : '—'}
            hint={stats && stats.steepLength > 0 ? `${km(stats.steepLength)} over 30°` : undefined}
          />
          <Stat
            label={sac ? 'SAC time' : 'Est. time'}
            value={sac ? route.ascentTime || '—' : stats?.hours != null ? formatHours(stats.hours) : '—'}
            hint={!sac && stats?.hours != null ? '400 m/h, 4 km/h' : undefined}
          />
        </dl>

        {risk && stats && (
          <div className={`risk ${risk.length >= 10 ? 'hit' : 'clear'}`} role="status">
            {risk.length >= 10 ? (
              <>
                <span className="risk-dot" style={{ background: LEVEL_COLOR[risk.maxLevel] }} />
                <span>
                  <strong>{km(risk.length)}</strong> in today's critical terrain
                  <span className="risk-sub">
                    {[...new Set(risk.problems.map((p) => PROBLEMS[p.type] ?? p.type))].join(', ')} · slopes ≥ 30° in the bulletin's aspects and elevations
                  </span>
                </span>
              </>
            ) : (
              <>
                <span className="risk-dot" style={{ background: '#5fd08a' }} />
                <span>
                  Doesn't cross today's critical terrain
                  <span className="risk-sub">Check the slopes above and beside the route, too.</span>
                </span>
              </>
            )}
          </div>
        )}

        {!editing && (
          <div className="route-actions">
            {sac ? (
              <>
                <button className="chip primary" onClick={() => state.copyToMine(route)}>
                  Copy to my routes
                </button>
                {route.url && (
                  <a className="chip" href={route.url} target="_blank" rel="noreferrer">
                    SAC page ↗
                  </a>
                )}
              </>
            ) : (
              <button className="chip primary" onClick={() => state.edit(route)}>
                Edit
              </button>
            )}
            <button className="chip" onClick={exportGpx} disabled={!state.profiles.size}>
              Export GPX
            </button>
            <button className="chip" onClick={() => engine.flyToRoute(route)}>
              Zoom to route
            </button>
            {!sac &&
              (confirmDelete ? (
                <button className="chip danger" onClick={() => state.remove(route)} onBlur={() => setConfirmDelete(false)} autoFocus>
                  Delete for good?
                </button>
              ) : (
                <button className="chip" onClick={() => setConfirmDelete(true)}>
                  Delete
                </button>
              ))}
          </div>
        )}
      </div>

      <div className="route-profile">
        {profile && profile.length > 1 ? (
          <ProfileChart
            profile={profile}
            baseColor={TRACK_STYLE[track!.kind].color}
            onHover={(p) => engine.routes.setHoverPoint(p)}
            marks={(risk?.spans ?? [])
              .filter((s) => s.trackId === track!.id)
              .map((s) => ({ from: s.from, to: s.to, color: LEVEL_COLOR[s.level], title: 'Critical terrain in the avalanche bulletin' }))}
          />
        ) : (
          <div className="profile-empty">
            {editing && (track?.points.length ?? 0) < 2
              ? 'Click on the terrain to start drawing. The profile appears after two points.'
              : state.computing
                ? 'Reading the terrain…'
                : 'No profile yet.'}
          </div>
        )}
        {sac && (
          <p className="route-note">
            Official SAC route line via swisstopo. Always check the route, the avalanche bulletin and the conditions before you go.
          </p>
        )}
      </div>
    </section>
  )
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div title={hint}>
      <dt>{label}</dt>
      <dd className="num">{value}</dd>
      {hint && <span className="stat-hint num">{hint}</span>}
    </div>
  )
}
