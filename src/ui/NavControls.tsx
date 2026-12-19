import type { MapEngine } from '../map/MapEngine'
import { IconHome, IconMinus, IconPlus } from './icons'

export function NavControls({ engine, headingDeg }: { engine: MapEngine; headingDeg: number }) {
  return (
    <div className="nav">
      <button
        className="glass compass"
        onClick={() => engine.faceNorth()}
        title="Face north"
        aria-label={`Compass, facing ${Math.round((headingDeg + 360) % 360)} degrees. Click to face north.`}
      >
        <svg viewBox="0 0 40 40" width="40" height="40" style={{ transform: `rotate(${-headingDeg}deg)` }}>
          <path d="M20 5 L25 20 L20 18 L15 20 Z" fill="#ff5a4e" />
          <path d="M20 35 L15 20 L20 22 L25 20 Z" fill="rgba(232,237,242,0.55)" />
          <text x="20" y="4.5" textAnchor="middle" fontSize="6" fill="#e8edf2" fontWeight="700">N</text>
        </svg>
      </button>
      <div className="glass nav-group">
        <button className="icon-btn" onClick={() => engine.zoom(1.8)} title="Zoom in" aria-label="Zoom in">
          <IconPlus />
        </button>
        <div className="nav-sep" />
        <button className="icon-btn" onClick={() => engine.zoom(1 / 1.8)} title="Zoom out" aria-label="Zoom out">
          <IconMinus />
        </button>
      </div>
      <button className="glass icon-btn" onClick={() => engine.goHome()} title="Whole region" aria-label="Show whole region">
        <IconHome />
      </button>
    </div>
  )
}
