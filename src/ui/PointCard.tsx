import type { MapEngine } from '../map/MapEngine'
import { aspectOf, MEASURE_SPACING, slopeClass, type PointMeasure } from '../map/slope'
import { formatLV95 } from '../map/swiss'

/** Slope angle and aspect at the clicked point. */
export function PointCard({ engine, point }: { engine: MapEngine; point: PointMeasure & { pending?: boolean } }) {
  const cls = point.pending ? null : slopeClass(point.slope)
  const aspect = aspectOf(point.bearing)
  const flat = point.slope < 3

  return (
    <section className="glass point-card" aria-label="Measured point" aria-busy={point.pending}>
      <header className="lift-card-head">
        <div className="lift-card-title">
          <h2>Slope at this point</h2>
          <span className="num">{formatLV95(point.lat, point.lon)}</span>
        </div>
        <button className="icon-btn ghost" onClick={() => engine.clearPoint()} aria-label="Close" title="Close">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </header>

      {point.pending ? (
        <p className="point-pending">Measuring…</p>
      ) : (
        <>
          <div className="point-main">
            <div className="point-angle">
              <span className="point-angle-value num">{Math.round(point.slope)}°</span>
              <span className="point-class">
                <span className="lift-swatch small" style={{ background: cls?.color ?? 'rgba(255,255,255,0.25)' }} />
                {cls ? `${cls.label} class` : 'Under 30°'}
              </span>
            </div>
            {!flat && (
              <div className="point-aspect">
                <svg viewBox="0 0 48 48" width="48" height="48" aria-hidden>
                  <circle cx="24" cy="24" r="21" fill="none" stroke="rgba(255,255,255,0.18)" />
                  <text x="24" y="9" textAnchor="middle" fontSize="7" fill="#8b97a5" fontWeight="700">N</text>
                  <g transform={`rotate(${point.bearing} 24 24)`}>
                    <path d="M24 8 L29 26 L24 23 L19 26 Z" fill={aspect.color} />
                  </g>
                </svg>
                <div>
                  <div className="point-aspect-label">{aspect.label}</div>
                  <div className="point-aspect-sub num">faces {Math.round(point.bearing)}°</div>
                </div>
              </div>
            )}
          </div>

          <dl className="lift-stats two">
            <div>
              <dt>Elevation</dt>
              <dd className="num">{Math.round(point.elevation).toLocaleString('de-CH')} m</dd>
            </div>
            <div>
              <dt>Aspect</dt>
              <dd>{flat ? 'Flat' : aspect.id}</dd>
            </div>
          </dl>
          <p className="lift-note">
            Averaged over {MEASURE_SPACING * 2} × {MEASURE_SPACING * 2} m, as for SLF slope classes. Steeper spots can hide inside that area.
          </p>
        </>
      )}
    </section>
  )
}
