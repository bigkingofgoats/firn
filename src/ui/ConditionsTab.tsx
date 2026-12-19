import { useEffect, useState } from 'react'
import type { MapEngine } from '../map/MapEngine'
import { ASPECTS } from '../map/slope'
import {
  DANGER,
  formatRange,
  mainRating,
  MAIN_REGIONS,
  PERIOD_LABEL,
  PROBLEMS,
  ratingLabel,
  SLF_BULLETIN_PAGE,
  type AvalancheProblem,
  type DangerRating,
} from '../conditions/bulletin'
import { compass, type StationReading } from '../conditions/stations'
import { loadForecast, weatherIcon, weatherLabel, type Forecast } from '../conditions/forecast'
import type { ConditionsState } from '../conditions/useConditions'

const fmt = (n: number) => Math.round(n).toLocaleString('de-CH')
const time = (d: Date) => d.toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' })

// Forecast points for the touring areas: valley-top elevations where tours start.
const FORECAST_SPOTS = [
  { id: 'first', label: 'First', lat: 46.668, lon: 8.06, elevation: 2400 },
  { id: 'schilthorn', label: 'Schilthorn', lat: 46.565, lon: 7.84, elevation: 2600 },
  { id: 'scheidegg', label: 'Kl. Scheidegg', lat: 46.585, lon: 7.96, elevation: 2100 },
]

export interface ForecastSpot {
  id: string
  label: string
  lat: number
  lon: number
  elevation: number
}

export function ConditionsTab({ engine, state, routeSpot }: { engine: MapEngine; state: ConditionsState; routeSpot: ForecastSpot | null }) {
  const b = state.region
  const rating = b ? mainRating(b) : null
  const [allRegions, setAllRegions] = useState(false)
  const shown = state.bulletins.filter((r) => allRegions || MAIN_REGIONS.includes(r.name) || r.regionId === b?.regionId)
  const hidden = state.bulletins.length - shown.length

  return (
    <div className="sidebar-scroll conditions">
      <section className="section">
        <div className="section-head">
          <h3 className="section-title">Avalanche bulletin</h3>
          <a className="mini-link" href={SLF_BULLETIN_PAGE} target="_blank" rel="noreferrer">
            SLF ↗
          </a>
        </div>

        {state.bulletinError && <p className="error">Couldn't load the SLF bulletin: {state.bulletinError}</p>}
        {!b && !state.bulletinError && <p className="empty small">Loading today's bulletin…</p>}

        {b && (
          <>
            {state.bulletins.length > 1 && (
              <div className="area-chips" role="radiogroup" aria-label="Warning region">
                {shown.map((r) => {
                  const rr = mainRating(r)
                  return (
                    <button
                      key={r.regionId}
                      role="radio"
                      aria-checked={r.regionId === b.regionId}
                      className={`lift-filter ${r.regionId === b.regionId ? 'on' : ''}`}
                      onClick={() => state.setRegionId(r.regionId)}
                    >
                      {rr && <span className="danger-dot" style={{ background: DANGER[rr.value].color }} />}
                      {r.name}
                    </button>
                  )
                })}
                {(hidden > 0 || allRegions) && (
                  <button className="lift-filter more" onClick={() => setAllRegions(!allRegions)}>
                    {allRegions ? 'Fewer' : `+${hidden} bordering`}
                  </button>
                )}
              </div>
            )}

            <div className="danger-card">
              {rating && <DangerLevel rating={rating} large />}
              <div className="danger-meta">
                <div className="danger-region">{b.name}</div>
                <div className="danger-valid num">
                  Valid {time(b.validFrom)} – {time(b.validTo)}
                </div>
                {b.ratings.length > 1 && (
                  <div className="danger-periods">
                    {b.ratings.map((r, i) => (
                      <span key={i}>
                        {PERIOD_LABEL[r.period] || 'All day'}: <DangerLevel rating={r} />
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="layer-toggles">
              <MiniToggle label="Critical slopes on the map" checked={state.critical} onChange={state.setCritical} />
              <MiniToggle label="Danger regions on the map" checked={state.dangerMap} onChange={state.setDangerMap} />
            </div>
            {state.critical && (
              <p className="layer-note">
                Slopes over 30° (swisstopo slope classes) stay bright where today's avalanche problems apply. Terrain in other aspects and elevations is dimmed.
              </p>
            )}

            {b.problems.map((p, i) => (
              <ProblemCard key={i} problem={p} />
            ))}
            {!b.problems.length && <p className="empty small">No avalanche problem in this region today.</p>}

            <Details title="Snowpack" text={b.snowpack} />
            <Details title="Weather" text={b.weatherForecast || b.weatherReview} />
            <Details title="Tendency" text={b.tendency} />
          </>
        )}
      </section>

      <Stations engine={engine} state={state} />
      <ForecastSection routeSpot={routeSpot} />

      <p className="layer-note conditions-note">
        Bulletin and stations: WSL Institute for Snow and Avalanche Research SLF. Forecast: Open-Meteo (MeteoSwiss models). Always read
        the full bulletin before a tour.
      </p>
    </div>
  )
}

export function DangerLevel({ rating, large }: { rating: DangerRating; large?: boolean }) {
  const r = ratingLabel(rating)
  return (
    <span className={`danger-level ${large ? 'large' : ''}`} style={{ background: r.color, color: r.text }} title={`Danger level ${r.short} ${r.label}`}>
      <span className="num">{r.short}</span>
      {large && <span className="danger-label">{r.label}</span>}
    </span>
  )
}

function ProblemCard({ problem: p }: { problem: AvalancheProblem }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="problem">
      <div className="problem-head">
        <AspectRoseSmall aspects={p.aspects} />
        <div className="problem-text">
          <div className="problem-name">
            {PROBLEMS[p.type] ?? p.type}
            {p.period !== 'all_day' && <span className="problem-period">{PERIOD_LABEL[p.period]}</span>}
          </div>
          <div className="problem-range num">{formatRange(p)}</div>
          <div className="problem-aspects">{p.aspects.length === 8 ? 'All aspects' : p.aspects.join(' · ')}</div>
        </div>
        {DANGER[p.rating] && <DangerLevel rating={{ value: p.rating, period: p.period }} />}
      </div>
      {p.comment && (
        <>
          <button className="text-btn" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? 'Hide details' : 'Details'}
          </button>
          {open && <p className="problem-comment">{p.comment}</p>}
        </>
      )}
    </div>
  )
}

/** Eight-sector rose with the problem's aspects filled. */
function AspectRoseSmall({ aspects }: { aspects: string[] }) {
  const r = 20
  const c = 22
  return (
    <svg width="44" height="44" viewBox="0 0 44 44" className="rose-small" aria-label={`Aspects: ${aspects.join(', ') || 'none'}`}>
      {ASPECTS.map((a, i) => {
        const a0 = ((i * 45 - 22.5 - 90) * Math.PI) / 180
        const a1 = ((i * 45 + 22.5 - 90) * Math.PI) / 180
        const on = aspects.includes(a.id)
        return (
          <path
            key={a.id}
            d={`M${c},${c} L${c + r * Math.cos(a0)},${c + r * Math.sin(a0)} A${r},${r} 0 0 1 ${c + r * Math.cos(a1)},${c + r * Math.sin(a1)} Z`}
            fill={on ? '#e8edf2' : 'rgba(255,255,255,0.06)'}
            stroke="#101722"
            strokeWidth="1"
          />
        )
      })}
      <text x={c} y="8" textAnchor="middle" className="rose-n">
        N
      </text>
    </svg>
  )
}

function Details({ title, text }: { title: string; text: string }) {
  if (!text) return null
  return (
    <details className="bulletin-text">
      <summary>{title}</summary>
      <p>{text}</p>
    </details>
  )
}

function Stations({ engine, state }: { engine: MapEngine; state: ConditionsState }) {
  const snow = state.stations.filter((s) => s.station.type === 'SNOW_FLAT')
  const wind = state.stations.filter((s) => s.station.type === 'WIND')
  return (
    <section className="section">
      <div className="section-head">
        <h3 className="section-title">Snow stations</h3>
        <label className="mini-toggle" title="Show stations on the map">
          <input type="checkbox" checked={state.stationsOn} onChange={(e) => state.setStationsOn(e.target.checked)} />
          On map
        </label>
      </div>
      {state.stationsError && <p className="error">{state.stationsError}</p>}
      {!state.stations.length && !state.stationsError && <p className="empty small">Loading station data…</p>}
      <ul className="station-list">
        {[...snow, ...wind].map((r) => (
          <StationRow key={r.station.code} reading={r} onClick={() => engine.flyToPoint(r.station.lat, r.station.lon, r.station.elevation)} />
        ))}
      </ul>
      {state.stations[0] && (
        <p className="layer-note num">
          Measured {time(state.stations[0].time)} · 24 h change is new snow minus settling.
        </p>
      )}
    </section>
  )
}

function StationRow({ reading: r, onClick }: { reading: StationReading; onClick: () => void }) {
  const s = r.station
  const snow = s.type === 'SNOW_FLAT'
  return (
    <li>
      <button className="station" onClick={onClick} title="Show on the map">
        <span className="station-name">
          {s.name}
          <span className="station-elev num">{fmt(s.elevation)} m</span>
        </span>
        <span className="station-values num">
          {snow && r.snow != null && (
            <span className="station-main">
              {Math.round(r.snow)} cm
              {r.snowChange24h != null && (
                <span className={`station-delta ${r.snowChange24h >= 1 ? 'up' : ''}`}>
                  {r.snowChange24h >= 0 ? '+' : '−'}
                  {Math.abs(Math.round(r.snowChange24h))}
                </span>
              )}
            </span>
          )}
          {r.airTemp != null && <span>{r.airTemp.toFixed(1)}°</span>}
          {r.wind != null && (
            <span title={r.gust != null ? `Gusts ${Math.round(r.gust)} km/h` : undefined}>
              {r.windDir != null ? compass(r.windDir) + ' ' : ''}
              {Math.round(r.wind)} km/h
            </span>
          )}
        </span>
      </button>
    </li>
  )
}

function ForecastSection({ routeSpot }: { routeSpot: ForecastSpot | null }) {
  const spots: ForecastSpot[] = routeSpot ? [routeSpot, ...FORECAST_SPOTS] : FORECAST_SPOTS
  const [spotId, setSpotId] = useState('first')
  const spot = spots.find((s) => s.id === spotId) ?? spots[0]
  const [forecast, setForecast] = useState<Forecast | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Follow the selected route when one is opened.
  useEffect(() => {
    if (routeSpot) setSpotId('route')
    else setSpotId((id) => (id === 'route' ? 'first' : id))
  }, [routeSpot?.label])

  const key = `${spot.lat.toFixed(3)},${spot.lon.toFixed(3)},${Math.round(spot.elevation)}`
  useEffect(() => {
    let alive = true
    setError(null)
    loadForecast(spot.lat, spot.lon, spot.elevation).then(
      (f) => alive && setForecast(f),
      (err) => alive && setError(err instanceof Error ? err.message : String(err)),
    )
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return (
    <section className="section">
      <h3 className="section-title">Forecast</h3>
      <div className="area-chips" role="radiogroup" aria-label="Forecast place">
        {spots.map((s) => (
          <button key={s.id} role="radio" aria-checked={s.id === spot.id} className={`lift-filter ${s.id === spot.id ? 'on' : ''}`} onClick={() => setSpotId(s.id)}>
            {s.label}
            <span className="count num">{fmt(s.elevation)} m</span>
          </button>
        ))}
      </div>
      {error && <p className="error">Forecast unavailable: {error}</p>}
      {forecast && (
        <table className="forecast num">
          <thead>
            <tr>
              <th />
              <th title="Temperature at this elevation">°C</th>
              <th title="Fresh snow">Snow</th>
              <th title="Max wind, gusts">Wind</th>
              <th title="Freezing level range">0° line</th>
            </tr>
          </thead>
          <tbody>
            {forecast.days.map((d, i) => (
              <tr key={d.date}>
                <th scope="row">
                  <span className="fc-day">{i === 0 ? 'Today' : new Date(d.date + 'T12:00').toLocaleDateString('en-GB', { weekday: 'short' })}</span>
                  <span className="fc-icon" title={weatherLabel(d.code)} aria-label={weatherLabel(d.code)}>
                    {weatherIcon(d.code)}
                  </span>
                </th>
                <td>
                  {Math.round(d.tMin)} / {Math.round(d.tMax)}
                </td>
                <td className={d.snowfall >= 1 ? 'fc-snow' : ''}>{d.snowfall >= 0.5 ? `${Math.round(d.snowfall)} cm` : '–'}</td>
                <td>
                  {compass(d.windDir)} {Math.round(d.wind)}
                  <span className="fc-gust">/{Math.round(d.gust)}</span>
                </td>
                <td>{Number.isFinite(d.freezingMax) ? `${fmt(Math.round(d.freezingMin / 100) * 100)}–${fmt(Math.round(d.freezingMax / 100) * 100)}` : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!forecast && !error && <p className="empty small">Loading forecast…</p>}
    </section>
  )
}


function MiniToggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="toggle-row">
      <span>{label}</span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="switch" aria-hidden />
    </label>
  )
}
