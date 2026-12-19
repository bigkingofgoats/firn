import { useEffect } from 'react'
import type { MapEngine } from '../map/MapEngine'
import { TRACK_STYLE } from '../routes/model'
import type { RouteState } from '../routes/useRoutes'

/** Floating toolbar while a route is being drawn or edited. */
export function DrawToolbar({ engine, state }: { engine: MapEngine; state: RouteState }) {
  const draft = state.draft
  const active = draft?.tracks.find((t) => t.id === state.activeTrack)

  useEffect(() => {
    if (!draft) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        engine.routes.undo()
      } else if (e.key === 'Enter') {
        state.finishEditing(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [draft, engine, state])

  if (!draft) return null
  const hasPoints = draft.tracks.some((t) => t.points.length >= 2)

  return (
    <div className="glass draw-toolbar" role="toolbar" aria-label="Route drawing">
      <div className="segmented small" role="radiogroup" aria-label="Track being drawn">
        {(['ascent', 'descent'] as const).map((k) => (
          <button
            key={k}
            role="radio"
            aria-checked={active?.kind === k}
            className={active?.kind === k ? 'on' : ''}
            onClick={() => state.setActiveTrack(k)}
          >
            <span className="lift-swatch small" style={{ background: TRACK_STYLE[k].color }} />
            {TRACK_STYLE[k].label}
          </button>
        ))}
      </div>
      <span className="draw-hint">Click to add · drag to move · right-click to delete · ● between points to insert</span>
      <button className="chip" onClick={() => engine.routes.undo()} title="Undo (Ctrl+Z)">
        Undo
      </button>
      <button className="chip" onClick={() => state.finishEditing(false)}>
        Cancel
      </button>
      <button className="chip primary" onClick={() => state.finishEditing(true)} disabled={!hasPoints} title="Save (Enter)">
        Save route
      </button>
    </div>
  )
}
