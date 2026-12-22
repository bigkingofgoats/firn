import type { Path } from './follow'
import { km } from './geo'

const W = 340
const H = 74

/** Height profile; with `along`, the part already done is filled. */
export function Profile({ path, along = null }: { path: Path | null; along?: number | null }) {
  if (!path) return <div className="profile" />
  const heights = path.points.map((p) => p[2])
  const low = Math.min(...heights)
  const high = Math.max(...heights)
  const span = Math.max(high - low, 80)
  const x = (d: number) => (d / path.length) * W
  const y = (h: number) => H - 3 - ((h - low) / span) * (H - 10)
  const line = path.points.map((p, i) => `${x(path.along[i]).toFixed(1)},${y(p[2]).toFixed(1)}`).join(' ')
  const area = `0,${H} ${line} ${W},${H}`
  const i = along === null ? -1 : path.along.findIndex((d) => d >= along)
  return (
    <figure className="profile">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Height profile from ${Math.round(heights[0])} to ${Math.round(heights.at(-1)!)} metres`}>
        <polygon points={area} className="ground" />
        {along !== null && <svg x="0" y="0" width={x(along)} height={H}><polygon points={area} className="walked" /></svg>}
        <polyline points={line} />
      </svg>
      {i >= 0 && <i style={{ left: `${(along! / path.length) * 100}%`, top: y(heights[i]) }} />}
      <figcaption><span>{Math.round(heights[0])} m</span><span>{km(path.length)}</span><span>{Math.round(heights.at(-1)!)} m</span></figcaption>
    </figure>
  )
}
