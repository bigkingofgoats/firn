import { useRef, useState } from 'react'
import type { MapEngine } from '../map/MapEngine'
import { parseGpx } from '../routes/gpx'
import { difficultyLabel, type Route } from '../routes/model'
import { routeTitle } from '../routes/sac'
import type { RouteState } from '../routes/useRoutes'
import { IconSearch } from './icons'

// Areas in the order they matter for this app: the two touring hubs first.
const AREAS = ['First & Faulhorn', 'Schilthorn & Mürren', 'Kleine Scheidegg & Grindelwald', 'Lauterbrunnen & Saxeten', 'Lake Brienz side', 'Jungfrau glaciers']

export function RoutesTab({ engine, state }: { engine: MapEngine; state: RouteState }) {
  const [query, setQuery] = useState('')
  const [area, setArea] = useState<string>('First & Faulhorn')
  const [showSac, setShowSac] = useState(true)
  const [importError, setImportError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const drawing = !!state.draft

  const q = query.trim().toLowerCase()
  const match = (r: Route) => !q || `${r.summit ?? ''} ${r.name} ${r.area ?? ''}`.toLowerCase().includes(q)
  // With a search, look across all areas; otherwise show the chosen area.
  const sac = state.sac.filter((r) => (q || r.area === area) && match(r))
  const mine = state.mine.filter(match)

  const onFile = async (file: File) => {
    setImportError(null)
    try {
      state.importRoute(parseGpx(await file.text(), file.name))
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Could not read this file.')
    }
  }

  return (
    <>
      <div className="route-tools">
        <button className="chip primary" onClick={() => state.newRoute()} disabled={drawing}>
          + New route
        </button>
        <button className="chip" onClick={() => fileRef.current?.click()} disabled={drawing}>
          Import GPX
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".gpx,application/gpx+xml"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void onFile(f)
            e.target.value = ''
          }}
        />
      </div>
      {importError && <p className="error">{importError}</p>}

      <label className="search">
        <IconSearch width={16} height={16} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a route or summit" aria-label="Find a route or summit" />
      </label>

      <div className="sidebar-scroll">
        <section className="section">
          <h3 className="section-title">My routes</h3>
          {mine.length ? (
            <ul className="place-list">
              {mine.map((r) => (
                <RouteItem key={r.id} route={r} active={state.selected?.id === r.id} onClick={() => state.select(r)} />
              ))}
            </ul>
          ) : (
            <p className="empty small">{q ? 'None match.' : 'Draw a route, import a GPX file, or copy an SAC route.'}</p>
          )}
        </section>

        <section className="section">
          <div className="section-head">
            <h3 className="section-title">SAC routes</h3>
            <label className="mini-toggle" title="Show SAC routes on the map">
              <input
                type="checkbox"
                checked={showSac}
                onChange={(e) => {
                  setShowSac(e.target.checked)
                  engine.routes.setSourceVisible('sac', e.target.checked)
                }}
              />
              On map
            </label>
          </div>
          {!q && (
            <div className="area-chips" role="radiogroup" aria-label="Area">
              {AREAS.map((a) => (
                <button key={a} role="radio" aria-checked={area === a} className={`lift-filter ${area === a ? 'on' : ''}`} onClick={() => setArea(a)}>
                  {a}
                  <span className="count num">{state.sac.filter((r) => r.area === a).length}</span>
                </button>
              ))}
            </div>
          )}
          <ul className="place-list">
            {sac.map((r) => (
              <RouteItem key={r.id} route={r} active={state.selected?.id === r.id} onClick={() => state.select(r)} />
            ))}
          </ul>
          {!sac.length && <p className="empty small">{state.sac.length ? 'No SAC route matches.' : 'Loading SAC routes…'}</p>}
        </section>
      </div>
    </>
  )
}

function RouteItem({ route, active, onClick }: { route: Route; active: boolean; onClick: () => void }) {
  const sac = route.source === 'sac'
  return (
    <li>
      <button className={`place route-item ${active ? 'active' : ''}`} onClick={onClick}>
        <span className="route-item-text">
          <span className="place-name">{routeTitle(route)}</span>
          <span className="route-item-sub">{sac ? route.name : `${route.tracks.length} track${route.tracks.length === 1 ? '' : 's'}`}</span>
        </span>
        {route.difficulty && (
          <span className="badge diff small" title={difficultyLabel(route.difficulty) ?? undefined}>
            {route.difficulty}
          </span>
        )}
      </button>
    </li>
  )
}
