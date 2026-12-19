import type { CameraInfo, PointerInfo } from '../map/MapEngine'
import { formatLV95 } from '../map/swiss'

export function Readout({ pointer, camera }: { pointer: PointerInfo | null; camera: CameraInfo }) {
  return (
    <div className="glass readout" aria-live="off">
      <div className="readout-main">
        <span className="readout-label">Elevation</span>
        <span className="readout-value num">
          {pointer ? Math.round(pointer.elevation).toLocaleString('de-CH') : '—'}
          <small> m</small>
        </span>
      </div>
      <dl className="readout-grid">
        <dt>LV95</dt>
        <dd className="num">{pointer ? formatLV95(pointer.lat, pointer.lon) : '—'}</dd>
        <dt>WGS84</dt>
        <dd className="num">{pointer ? `${pointer.lat.toFixed(5)}°, ${pointer.lon.toFixed(5)}°` : '—'}</dd>
        <dt>View</dt>
        <dd className="num">
          {Math.round(camera.altitude).toLocaleString('de-CH')} m · {Math.round((camera.headingDeg + 360) % 360)}°
        </dd>
      </dl>
    </div>
  )
}
