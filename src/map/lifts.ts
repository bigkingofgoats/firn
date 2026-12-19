export type LiftKind = 'cable_car' | 'gondola' | 'chair_lift' | 'drag_lift' | 'funicular' | 'rack_railway'

export interface LiftSection {
  id: string
  kind: LiftKind
  name: string | null
  tunnel: boolean
  coords: [number, number][]
}

export interface LiftsFile {
  sources: { lifts: string; railways: string }
  fetched: string
  lifts: LiftSection[]
}

/** One lift as shown to the user. Railways are grouped by name across their OSM sections. */
export interface LiftInfo {
  key: string
  kind: LiftKind
  name: string
  bottom: number
  top: number
  /** Horizontal length in metres (open-air parts only for railways). */
  length: number
  /** Average gradient in percent. */
  gradient: number
  sections: number
  /** Part of the line runs in a tunnel (not drawn, not in the figures). */
  tunnel: boolean
}

export const LIFT_KINDS: { kind: LiftKind; label: string; color: string; aerial: boolean }[] = [
  { kind: 'cable_car', label: 'Cable car', color: '#ff5a4e', aerial: true },
  { kind: 'gondola', label: 'Gondola', color: '#ff9b3d', aerial: true },
  { kind: 'chair_lift', label: 'Chairlift', color: '#ffd166', aerial: true },
  { kind: 'drag_lift', label: 'Drag lift', color: '#c9a8ff', aerial: false },
  { kind: 'funicular', label: 'Funicular', color: '#4fd8b0', aerial: false },
  { kind: 'rack_railway', label: 'Mountain railway', color: '#4fd8b0', aerial: false },
]

export const LIFT_STYLE = Object.fromEntries(LIFT_KINDS.map((k) => [k.kind, k])) as Record<
  LiftKind,
  (typeof LIFT_KINDS)[number]
>

/** Filter groups shown in the sidebar (funicular and rack railway share one switch). */
export const LIFT_FILTERS: { id: string; label: string; color: string; kinds: LiftKind[] }[] = [
  { id: 'cable_car', label: 'Cable cars', color: LIFT_STYLE.cable_car.color, kinds: ['cable_car'] },
  { id: 'gondola', label: 'Gondolas', color: LIFT_STYLE.gondola.color, kinds: ['gondola'] },
  { id: 'chair_lift', label: 'Chairlifts', color: LIFT_STYLE.chair_lift.color, kinds: ['chair_lift'] },
  { id: 'drag_lift', label: 'Drag lifts', color: LIFT_STYLE.drag_lift.color, kinds: ['drag_lift'] },
  { id: 'railway', label: 'Railways', color: LIFT_STYLE.funicular.color, kinds: ['funicular', 'rack_railway'] },
]
