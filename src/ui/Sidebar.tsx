import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { PLACES, type Place, type PlaceKind } from '../config/region'
import type { BaseMap, MapEngine, Quality, Season } from '../map/MapEngine'
import { LIFT_FILTERS } from '../map/lifts'
import { ASPECTS, SLOPE_CLASSES } from '../map/slope'
import { IconMountain, IconPanel, IconSearch } from './icons'

const GROUPS: { kind: PlaceKind; title: string }[] = [
  { kind: 'hub', title: 'Touring hubs & lifts' },
  { kind: 'summit', title: 'Summits' },
  { kind: 'town', title: 'Villages' },
]

const BASE_MAPS: { id: BaseMap; label: string }[] = [
  { id: 'relief', label: 'Relief' },
  { id: 'aerial', label: 'Aerial' },
  { id: 'winter', label: 'Winter' },
  { id: 'summer', label: 'Topo' },
]

const ASPECT_MIN_SLOPES = [20, 25, 30]

export type Tab = 'places' | 'routes' | 'conditions' | 'layers'
const TABS: Tab[] = ['places', 'routes', 'conditions', 'layers']
const TAB_LABEL: Record<Tab, string> = { places: 'Places', routes: 'Routes', conditions: 'Snow', layers: 'Layers' }

export function Sidebar({
  engine,
  liftCount,
  routesTab,
  conditionsTab,
  tab,
  setTab,
  critical,
  setCritical,
  sunOn,
  setSunOn,
}: {
  engine: MapEngine
  liftCount: number | null
  routesTab: ReactNode
  conditionsTab: ReactNode
  tab: Tab
  setTab: (t: Tab) => void
  critical: boolean
  setCritical: (v: boolean) => void
  sunOn: boolean
  setSunOn: (v: boolean) => void
}) {
  const [open, setOpen] = useState(true)

  // Places
  const [query, setQuery] = useState('')
  const [active, setActive] = useState<string | null>(null)

  // Layers (kept here so they survive switching tabs)
  const [slopeOn, setSlopeOn] = useState(false)
  const [slopeOpacity, setSlopeOpacity] = useState(65)
  const [aspectOn, setAspectOn] = useState(false)
  const [aspectMin, setAspectMin] = useState(25)
  const [liftsOn, setLiftsOn] = useState(true)
  const [liftKinds, setLiftKinds] = useState<Set<string>>(() => new Set(LIFT_FILTERS.map((f) => f.id)))
  const [base, setBase] = useState<BaseMap>('relief')
  const [season, setSeason] = useState<Season>('winter')
  const [overlay, setOverlay] = useState(0)
  const [labels, setLabels] = useState(true)
  const [buildings, setBuildings] = useState(true)
  const [trees, setTrees] = useState(true)
  const [cliffs, setCliffs] = useState(true)
  const [quality, setQuality] = useState<Quality>(engine.qualitySetting)

  // The critical-slopes view and the aspect view both colour the terrain: only one at a time.
  useEffect(() => {
    if (!critical) return
    setAspectOn(false)
    engine.setAspectView(null)
  }, [critical, engine])

  // Opening a tab from outside (e.g. the danger badge) also opens a collapsed panel.
  useEffect(() => setOpen(true), [tab])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? PLACES.filter((p) => p.name.toLowerCase().includes(q)) : PLACES
  }, [query])

  const go = (p: Place) => {
    setActive(p.id)
    void engine.flyToPlace(p)
  }

  if (!open) {
    return (
      <button className="glass icon-btn sidebar-open" onClick={() => setOpen(true)} aria-label="Show panel" title="Show panel">
        <IconPanel />
      </button>
    )
  }

  return (
    <aside className="glass sidebar">
      <header className="brand">
        <div className="brand-mark">
          <IconMountain width={20} height={20} />
        </div>
        <div className="brand-text">
          <div className="brand-name">Firn</div>
          <div className="brand-sub">Jungfrau Region · Ski touring</div>
        </div>
        <button className="icon-btn ghost" onClick={() => setOpen(false)} aria-label="Hide panel" title="Hide panel">
          <IconPanel />
        </button>
      </header>

      <div className="tabs" role="tablist" aria-label="Panel">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {TAB_LABEL[t]}
            {t === 'layers' && (slopeOn || aspectOn || critical) && <span className="tab-dot" aria-label="analysis layers on" />}
          </button>
        ))}
      </div>

      {tab === 'routes' ? (
        routesTab
      ) : tab === 'conditions' ? (
        conditionsTab
      ) : tab === 'places' ? (
        <>
          <label className="search">
            <IconSearch width={16} height={16} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find a place or summit"
              aria-label="Find a place or summit"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && filtered[0]) go(filtered[0])
              }}
            />
          </label>
          <div className="sidebar-scroll">
            {GROUPS.map((g) => {
              const items = filtered.filter((p) => p.kind === g.kind)
              if (!items.length) return null
              return (
                <section key={g.kind} className="section">
                  <h3 className="section-title">{g.title}</h3>
                  <ul className="place-list">
                    {items.map((p) => (
                      <li key={p.id}>
                        <button className={`place ${active === p.id ? 'active' : ''}`} onClick={() => go(p)}>
                          <span className={`place-dot ${p.kind}`} />
                          <span className="place-name">{p.name}</span>
                          <span className="place-elev">{p.elevation.toLocaleString('de-CH')} m</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )
            })}
            {!filtered.length && <p className="empty">No place called “{query}” in this area.</p>}
          </div>
        </>
      ) : (
        <div className="sidebar-scroll layers">
          <Group title="Avalanche terrain">
            <Toggle
              label="Slope steepness"
              checked={slopeOn}
              onChange={(v) => {
                setSlopeOn(v)
                engine.setSlopeVisible(v)
              }}
            />
            {slopeOn && (
              <div className="layer-detail">
                <div className="slope-legend" aria-label="Slope classes">
                  {SLOPE_CLASSES.map((c) => (
                    <div key={c.label} className="slope-legend-item">
                      <span className="slope-legend-bar" style={{ background: c.color }} />
                      <span className="num">{c.label}</span>
                    </div>
                  ))}
                </div>
                <Slider
                  label="Opacity"
                  value={slopeOpacity}
                  onChange={(v) => {
                    setSlopeOpacity(v)
                    engine.setSlopeOpacity(v / 100)
                  }}
                />
                <p className="layer-note">swisstopo, slope classes recommended by SLF (10 m terrain).</p>
              </div>
            )}

            <Toggle
              label="Aspect (slope direction)"
              checked={aspectOn}
              onChange={(v) => {
                setAspectOn(v)
                if (v) setCritical(false)
                engine.setAspectView(v ? aspectMin : null)
              }}
            />
            {aspectOn && (
              <div className="layer-detail">
                <AspectRose />
                <div className="segmented small" role="radiogroup" aria-label="Show slopes steeper than">
                  {ASPECT_MIN_SLOPES.map((m) => (
                    <button
                      key={m}
                      role="radio"
                      aria-checked={aspectMin === m}
                      className={aspectMin === m ? 'on' : ''}
                      onClick={() => {
                        setAspectMin(m)
                        engine.setAspectView(m)
                      }}
                    >
                      &gt; {m}°
                    </button>
                  ))}
                </div>
                <p className="layer-note">Tints slopes steeper than the chosen angle by the way they face.</p>
              </div>
            )}
            <Toggle label="Today's critical slopes (SLF)" checked={critical} onChange={setCritical} />
            {critical && (
              <p className="layer-note layer-detail">
                Slopes over 30° stay bright in the aspects and elevations of today's avalanche problems; the rest is dimmed. Details in the Snow tab.
              </p>
            )}
            <p className="hint">Click anywhere on the terrain to measure its slope and aspect.</p>
          </Group>

          <Group title="Lifts & railways">
            <Toggle
              label={liftCount === null ? 'Show lifts' : `Show lifts · ${liftCount}`}
              checked={liftsOn}
              onChange={(v) => {
                setLiftsOn(v)
                engine.lifts.setVisible(v)
                if (!v) engine.selectLift(null)
              }}
            />
            <div className={`lift-filters ${liftsOn ? '' : 'disabled'}`} role="group" aria-label="Lift types">
              {LIFT_FILTERS.map((f) => {
                const on = liftKinds.has(f.id)
                return (
                  <button
                    key={f.id}
                    className={`lift-filter ${on ? 'on' : ''}`}
                    aria-pressed={on}
                    disabled={!liftsOn}
                    onClick={() => {
                      const next = new Set(liftKinds)
                      if (on) next.delete(f.id)
                      else next.add(f.id)
                      setLiftKinds(next)
                      engine.lifts.setKindVisible(f.kinds, !on)
                    }}
                  >
                    <span className="lift-swatch small" style={{ background: f.color }} />
                    {f.label}
                  </button>
                )
              })}
            </div>
          </Group>

          <Group title="Base map">
            <div className="segmented four" role="radiogroup" aria-label="Base map">
              {BASE_MAPS.map((b) => (
                <button
                  key={b.id}
                  role="radio"
                  aria-checked={base === b.id}
                  className={base === b.id ? 'on' : ''}
                  onClick={() => {
                    setBase(b.id)
                    engine.setBaseMap(b.id)
                  }}
                >
                  {b.label}
                </button>
              ))}
            </div>
            {base === 'relief' && (
              <div className="segmented season" role="radiogroup" aria-label="Season">
                {(['winter', 'summer'] as const).map((s) => (
                  <button
                    key={s}
                    role="radio"
                    aria-checked={season === s}
                    className={season === s ? 'on' : ''}
                    onClick={() => {
                      setSeason(s)
                      engine.setSeason(s)
                    }}
                  >
                    {s === 'winter' ? 'Winter' : 'Summer'}
                  </button>
                ))}
              </div>
            )}
            {base === 'aerial' && <Slider
              label="Map over photo"
              value={overlay}
              disabled={base !== 'aerial'}
              onChange={(v) => {
                setOverlay(v)
                engine.setTopoOverlay(v / 100)
              }}
            />}
          </Group>

          <Group title="Display">
            <Toggle label="Place names" checked={labels} onChange={(v) => { setLabels(v); engine.setLabelsVisible(v) }} />
            <Toggle label="3D buildings" checked={buildings} onChange={(v) => { setBuildings(v); engine.setBuildingsVisible(v) }} />
            <Toggle label="3D trees" checked={trees} onChange={(v) => { setTrees(v); engine.setTreesVisible(v) }} />
            {base === 'relief' && <Toggle label="Live terrain detail" checked={cliffs} onChange={(v) => { setCliffs(v); engine.setCliffs(v) }} />}
            <Toggle label="Real sun & shadows" checked={sunOn} onChange={setSunOn} />
          </Group>

          <Group title="Quality">
            <div className="segmented season" role="radiogroup" aria-label="Quality">
              {(['low', 'high'] as const).map((q) => (
                <button
                  key={q}
                  role="radio"
                  aria-checked={quality === q}
                  className={quality === q ? 'on' : ''}
                  onClick={() => {
                    setQuality(q)
                    engine.setQuality(q)
                  }}
                >
                  {q === 'low' ? 'Low' : 'High'}
                </button>
              ))}
            </div>
            <p className="hint">
              {quality === 'low'
                ? 'Faster on laptops and phones: trees and lift cabins only close by, live terrain on cliffs only, simpler edges and shadows.'
                : 'Sharpest terrain, live terrain up close, trees to 1.5 km, soft shadows. Needs a good graphics card.'}
            </p>
          </Group>
        </div>
      )}
    </aside>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="section layer-group">
      <h3 className="section-title">{title}</h3>
      {children}
    </section>
  )
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="toggle-row">
      <span>{label}</span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="switch" aria-hidden />
    </label>
  )
}

function Slider({ label, value, onChange, disabled }: { label: string; value: number; onChange: (v: number) => void; disabled?: boolean }) {
  return (
    <label className={`slider-row ${disabled ? 'disabled' : ''}`}>
      <span>{label}</span>
      <input type="range" min={0} max={100} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="num">{value}%</span>
    </label>
  )
}

/** Eight-sector compass legend for the aspect colours. */
function AspectRose() {
  const r = 34
  const c = 44
  return (
    <div className="aspect-rose">
      <svg viewBox="0 0 88 88" width="88" height="88" aria-label="Aspect colours">
        {ASPECTS.map((a, i) => {
          const a0 = ((i * 45 - 22.5 - 90) * Math.PI) / 180
          const a1 = ((i * 45 + 22.5 - 90) * Math.PI) / 180
          const d = `M${c},${c} L${c + r * Math.cos(a0)},${c + r * Math.sin(a0)} A${r},${r} 0 0 1 ${c + r * Math.cos(a1)},${c + r * Math.sin(a1)} Z`
          const lm = ((i * 45 - 90) * Math.PI) / 180
          return (
            <g key={a.id}>
              <path d={d} fill={a.color} stroke="#0b0f14" strokeWidth="1.2" />
              <text x={c + (r + 0.5) * 0.62 * Math.cos(lm)} y={c + (r + 0.5) * 0.62 * Math.sin(lm) + 3} textAnchor="middle" fontSize="8" fontWeight="700" fill="#0b0f14">
                {a.id}
              </text>
            </g>
          )
        })}
      </svg>
      <p className="layer-note">Blue for shady north faces, warm for sunny south faces.</p>
    </div>
  )
}
