import { LIFT_STYLE, type LiftInfo } from '../map/lifts'
import type { MapEngine } from '../map/MapEngine'

const fmt = (n: number) => n.toLocaleString('de-CH')

function lengthText(m: number) {
  return m >= 1000 ? `${(m / 1000).toLocaleString('de-CH', { maximumFractionDigits: 1 })} km` : `${fmt(m)} m`
}

/** Details of the selected lift. */
export function LiftCard({ engine, lift }: { engine: MapEngine; lift: LiftInfo }) {
  const style = LIFT_STYLE[lift.kind]
  const rise = lift.top - lift.bottom
  // Railway data has several parallel tracks and sidings, so only heights are meaningful.
  const railway = lift.kind === 'funicular' || lift.kind === 'rack_railway'
  // Schematic side view: the line steepens with the lift's average gradient.
  const topY = 58 - Math.min(50, Math.max(6, (rise / Math.max(lift.length, 1)) * 90))
  return (
    <section className="glass lift-card" aria-label={`${lift.name}, ${style.label}`}>
      <header className="lift-card-head">
        <span className="lift-swatch" style={{ background: style.color }} />
        <div className="lift-card-title">
          <h2>{lift.name}</h2>
          <span>{style.label}</span>
        </div>
        <button className="icon-btn ghost" onClick={() => engine.selectLift(null)} aria-label="Close" title="Close">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </header>

      <div className="lift-profile" aria-hidden>
        <svg viewBox="0 0 240 64">
          <path d={`M4 58 L236 ${topY}`} stroke={style.color} strokeWidth="2.5" fill="none" />
          <circle cx="4" cy="58" r="3.5" fill="#0b0f14" stroke={style.color} strokeWidth="2" />
          <circle cx="236" cy={topY} r="3.5" fill="#0b0f14" stroke={style.color} strokeWidth="2" />
        </svg>
        <span className="lift-profile-top num">{fmt(lift.top)} m</span>
        <span className="lift-profile-bottom num">{fmt(lift.bottom)} m</span>
      </div>

      <dl className={`lift-stats ${railway ? 'single' : ''}`}>
        <div>
          <dt>Vertical</dt>
          <dd className="num">{fmt(rise)} m</dd>
        </div>
        {!railway && (
          <>
            <div>
              <dt>Length</dt>
              <dd className="num">{lengthText(lift.length)}</dd>
            </div>
            <div>
              <dt>Avg. gradient</dt>
              <dd className="num">{lift.gradient}%</dd>
            </div>
          </>
        )}
      </dl>

      {lift.tunnel && <p className="lift-note">Part of this line runs in a tunnel. It is not drawn, and it is not counted in these figures.</p>}

      <div className="lift-actions">
        <button className="chip" onClick={() => engine.flyToLift(lift.key)}>
          Zoom to lift
        </button>
      </div>
    </section>
  )
}

/** Small label that follows the mouse over a lift. */
export function LiftTooltip({ lift, x, y }: { lift: LiftInfo; x: number; y: number }) {
  return (
    <div className="lift-tooltip" style={{ transform: `translate(${x + 14}px, ${y + 14}px)` }}>
      <span className="lift-swatch small" style={{ background: LIFT_STYLE[lift.kind].color }} />
      {lift.name}
      <span className="lift-tooltip-meta num">
        {lift.bottom.toLocaleString('de-CH')}–{lift.top.toLocaleString('de-CH')} m
      </span>
    </div>
  )
}
