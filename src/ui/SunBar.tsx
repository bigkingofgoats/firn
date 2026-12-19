import { useEffect, useState } from 'react'
import { swissTime, type MapEngine } from '../map/MapEngine'
import { IconSun } from './icons'

function todayIso() {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function fmtHours(h: number) {
  const hh = Math.floor(h)
  const mm = Math.round((h - hh) * 60)
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

/**
 * The real sun: off by default (the map keeps its own fixed light), shown as a small button.
 * When on, sets the sun position (light and shadows) by date and Swiss time of day.
 */
export function SunBar({ engine, on, setOn }: { engine: MapEngine; on: boolean; setOn: (v: boolean) => void }) {
  const [date, setDate] = useState(todayIso)
  const [hours, setHours] = useState(10.5)

  useEffect(() => {
    const [y, m, d] = date.split('-').map(Number)
    if (!y || !m || !d) return
    engine.setSunTime(swissTime(y, m - 1, d, hours))
  }, [engine, date, hours])

  if (!on)
    return (
      <button className="glass sunbar-off" onClick={() => setOn(true)} title="Show real sun light and mountain shadows for a date and time">
        <IconSun className="sun-icon" />
        Real sun
      </button>
    )

  return (
    <div className="glass sunbar">
      <IconSun className="sun-icon" />
      <input
        className="date"
        type="date"
        value={date}
        onChange={(e) => setDate(e.target.value)}
        aria-label="Date for sun position"
      />
      <input
        className="time-slider"
        type="range"
        min={6}
        max={20}
        step={0.25}
        value={hours}
        onChange={(e) => setHours(Number(e.target.value))}
        aria-label="Time of day"
      />
      <span className="num time">{fmtHours(hours)}</span>
      <button
        className="chip"
        onClick={() => {
          const n = new Date()
          setDate(todayIso())
          const zurich = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(n)
          const [hh, mm] = zurich.split(':').map(Number)
          setHours(Math.min(20, Math.max(6, Math.round((hh + mm / 60) * 4) / 4)))
        }}
      >
        Now
      </button>
      <button className="chip" onClick={() => setOn(false)} title="Back to the map's fixed light">
        Off
      </button>
    </div>
  )
}
