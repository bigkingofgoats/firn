import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { slopeClass } from '../map/slope'
import type { ProfilePoint } from '../routes/model'

const H = 150
const PAD = { l: 44, r: 10, t: 10, b: 22 }

const niceStep = (span: number, target: number) => {
  const raw = span / target
  const pow = 10 ** Math.floor(Math.log10(raw))
  return [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw
}

/**
 * Elevation profile, filled by terrain steepness (track colour under 30°, SLF class colours
 * above). Hovering reports the point so the map can mark it.
 */
export function ProfileChart({
  profile,
  baseColor,
  onHover,
  marks = [],
}: {
  profile: ProfilePoint[]
  baseColor: string
  onHover: (p: ProfilePoint | null) => void
  /** Stretches to flag above the profile, e.g. critical avalanche terrain. */
  marks?: { from: number; to: number; color: string; title: string }[]
}) {
  const svgRef = useRef<SVGSVGElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<ProfilePoint | null>(null)
  const [W, setW] = useState(640)

  // Drawn at the real pixel width so the axis text never stretches.
  useLayoutEffect(() => {
    const el = boxRef.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, Math.round(e.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const geo = useMemo(() => {
    const maxD = profile[profile.length - 1]?.d || 1
    const hs = profile.map((p) => p.h)
    let minH = Math.min(...hs)
    let maxH = Math.max(...hs)
    const padH = Math.max(20, (maxH - minH) * 0.08)
    minH = Math.floor((minH - padH) / 10) * 10
    maxH = Math.ceil((maxH + padH) / 10) * 10
    const x = (d: number) => PAD.l + (d / maxD) * (W - PAD.l - PAD.r)
    const y = (h: number) => PAD.t + (1 - (h - minH) / (maxH - minH)) * (H - PAD.t - PAD.b)

    // One filled band per run of equal steepness colour.
    const bands: { d: string; color: string }[] = []
    let start = 0
    const colourAt = (i: number) => slopeClass(profile[i].slope)?.color ?? baseColor
    for (let i = 1; i <= profile.length; i++) {
      if (i === profile.length || colourAt(i) !== colourAt(start)) {
        const end = Math.min(i, profile.length - 1)
        const seg = profile.slice(start, end + 1)
        const top = seg.map((p) => `${x(p.d).toFixed(1)},${y(p.h).toFixed(1)}`).join(' L')
        bands.push({
          d: `M${x(seg[0].d).toFixed(1)},${H - PAD.b} L${top} L${x(seg[seg.length - 1].d).toFixed(1)},${H - PAD.b} Z`,
          color: colourAt(start),
        })
        start = end
      }
    }
    const line = profile.map((p, i) => `${i ? 'L' : 'M'}${x(p.d).toFixed(1)},${y(p.h).toFixed(1)}`).join('')

    const hStep = niceStep(maxH - minH, 4)
    const hTicks: number[] = []
    for (let h = Math.ceil(minH / hStep) * hStep; h <= maxH; h += hStep) hTicks.push(h)
    const dStep = niceStep(maxD, Math.max(3, Math.floor(W / 110)))
    const dTicks: number[] = []
    for (let d = 0; d <= maxD + 1; d += dStep) dTicks.push(d)
    return { x, y, bands, line, hTicks, dTicks, maxD }
  }, [profile, baseColor, W])

  const handleMove = (e: React.PointerEvent) => {
    const rect = svgRef.current!.getBoundingClientRect()
    const sx = ((e.clientX - rect.left) / rect.width) * W
    const d = ((sx - PAD.l) / (W - PAD.l - PAD.r)) * geo.maxD
    if (d < 0 || d > geo.maxD) return leave()
    // Binary search for the nearest point.
    let lo = 0
    let hi = profile.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (profile[mid].d < d) lo = mid
      else hi = mid
    }
    const p = d - profile[lo].d < profile[hi].d - d ? profile[lo] : profile[hi]
    setHover(p)
    onHover(p)
  }
  const leave = () => {
    setHover(null)
    onHover(null)
  }

  const km = (d: number) => (geo.maxD < 2000 ? `${Math.round(d)} m` : `${(d / 1000).toLocaleString('de-CH', { maximumFractionDigits: 1 })} km`)

  return (
    <div className="profile" ref={boxRef}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        onPointerMove={handleMove}
        onPointerLeave={leave}
        role="img"
        aria-label="Elevation profile coloured by slope steepness"
      >
        {geo.hTicks.map((h) => (
          <g key={h}>
            <line x1={PAD.l} x2={W - PAD.r} y1={geo.y(h)} y2={geo.y(h)} className="profile-grid" />
            <text x={PAD.l - 6} y={geo.y(h) + 3.5} textAnchor="end" className="profile-tick">
              {h.toLocaleString('de-CH')}
            </text>
          </g>
        ))}
        {geo.dTicks.map((d) => (
          <text key={d} x={geo.x(d)} y={H - 6} textAnchor="middle" className="profile-tick">
            {km(d)}
          </text>
        ))}
        {geo.bands.map((b, i) => (
          <path key={i} d={b.d} fill={b.color} fillOpacity={b.color === baseColor ? 0.22 : 0.75} />
        ))}
        {marks.map((m, i) => (
          <rect key={i} x={geo.x(m.from)} y={1} width={Math.max(2, geo.x(m.to) - geo.x(m.from))} height={5} rx={1.5} fill={m.color}>
            <title>{m.title}</title>
          </rect>
        ))}
        <path d={geo.line} fill="none" stroke="#e8edf2" strokeWidth="1.6" />
        {hover && (
          <g>
            <line x1={geo.x(hover.d)} x2={geo.x(hover.d)} y1={PAD.t} y2={H - PAD.b} className="profile-cursor" />
            <circle cx={geo.x(hover.d)} cy={geo.y(hover.h)} r="4" fill="#fff" stroke="#0b0f14" strokeWidth="2" />
          </g>
        )}
      </svg>
      {hover && (
        <div className="profile-readout num" style={{ left: `${(geo.x(hover.d) / W) * 100}%` }}>
          {Math.round(hover.h).toLocaleString('de-CH')} m · {Math.round(hover.slope)}° · {km(hover.d)}
        </div>
      )}
    </div>
  )
}
