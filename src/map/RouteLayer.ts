import {
  BoundingSphere,
  CallbackProperty,
  Cartesian2,
  Cartesian3,
  Cartographic,
  Color,
  ColorGeometryInstanceAttribute,
  ConstantPositionProperty,
  CustomDataSource,
  DistanceDisplayCondition,
  Entity,
  GeometryInstance,
  GroundPolylineGeometry,
  GroundPolylinePrimitive,
  HeightReference,
  Math as CesiumMath,
  PolylineColorAppearance,
  PolylineDashMaterialProperty,
  type Viewer,
} from 'cesium'
import { newId, TRACK_STYLE, type LonLat, type ProfilePoint, type Route, type TrackKind } from '../routes/model'
import { slopeClass } from './slope'

const OVERVIEW_SAC = Color.WHITE.withAlpha(0.7)
const OVERVIEW_USER = Color.fromCssColorString(TRACK_STYLE.ascent.color).withAlpha(0.85)

/** Draws all routes, the selected route coloured by steepness, and the route editor. */
export class RouteLayer {
  private overview = new CustomDataSource('routes')
  private editLayer = new CustomDataSource('route-edit')
  private selectedPrims: GroundPolylinePrimitive[] = []
  private hoverMarker: Entity
  private routes = new Map<string, Route>()
  private selectedId: string | null = null

  // Editor state
  private draft: Route | null = null
  private activeTrack: string | null = null
  private history: string[] = []
  private dragging: { trackId: string; index: number; moved: boolean } | null = null

  onDraftChange?: (route: Route, activeTrack: string | null) => void

  private viewer: Viewer

  constructor(viewer: Viewer) {
    this.viewer = viewer
    void viewer.dataSources.add(this.overview)
    void viewer.dataSources.add(this.editLayer)
    this.hoverMarker = viewer.entities.add({
      show: false,
      position: Cartesian3.ZERO,
      point: {
        pixelSize: 11,
        color: Color.WHITE,
        outlineColor: Color.fromCssColorString('#0b0f14'),
        outlineWidth: 3,
        heightReference: HeightReference.CLAMP_TO_GROUND,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    })
  }

  // ---------- Overview of all routes --------------------------------------------

  setRoutes(routes: Route[]) {
    this.routes = new Map(routes.map((r) => [r.id, r]))
    this.overview.entities.suspendEvents()
    this.overview.entities.removeAll()
    for (const r of routes) {
      r.tracks.forEach((t, i) => {
        if (t.points.length < 2) return
        this.overview.entities.add({
          id: `route:${r.id}:${i}`,
          show: r.id !== this.selectedId && r.id !== this.draft?.id,
          polyline: {
            positions: Cartesian3.fromDegreesArray(t.points.flat()),
            clampToGround: true,
            width: r.source === 'sac' ? 2.5 : 3,
            material: new PolylineDashMaterialProperty({
              color: r.source === 'sac' ? OVERVIEW_SAC : OVERVIEW_USER,
              gapColor: Color.fromCssColorString('#0b0f14').withAlpha(0.35),
              dashLength: 14,
            }),
            distanceDisplayCondition: new DistanceDisplayCondition(0, 45_000),
          },
        })
      })
    }
    this.overview.entities.resumeEvents()
  }

  setOverviewVisible(v: boolean) {
    this.overview.show = v
  }

  setSourceVisible(source: 'sac' | 'user', v: boolean) {
    for (const e of this.overview.entities.values) {
      const r = this.routes.get(routeIdOf(e.id) ?? '')
      if (r?.source === source) e.show = v && r.id !== this.selectedId
    }
  }

  routeForEntity(entity: unknown): Route | null {
    if (!(entity instanceof Entity)) return null
    const id = routeIdOf(entity.id)
    return id ? (this.routes.get(id) ?? null) : null
  }

  // ---------- Selected route, coloured by terrain steepness ------------------------

  showSelected(route: Route | null, profiles: Map<string, ProfilePoint[]>) {
    for (const p of this.selectedPrims) this.viewer.scene.groundPrimitives.remove(p)
    this.selectedPrims = []
    const prevId = this.selectedId
    this.selectedId = route?.id ?? null
    for (const id of [prevId, this.selectedId]) {
      if (!id) continue
      for (const e of this.overview.entities.values) if (routeIdOf(e.id) === id) e.show = id !== this.selectedId
    }
    if (!route || this.draft) return

    const outline: GeometryInstance[] = []
    const coloured: GeometryInstance[] = []
    for (const t of route.tracks) {
      const prof = profiles.get(t.id)
      if (!prof || prof.length < 2) continue
      const base = TRACK_STYLE[t.kind].color
      outline.push(instance(prof.map((p) => [p.lon, p.lat]), '#05080c', 9, 0.6))
      // Runs of equal colour: track colour under 30°, the SLF class colour above.
      let start = 0
      const colourAt = (i: number) => slopeClass(prof[i].slope)?.color ?? base
      for (let i = 1; i <= prof.length; i++) {
        if (i === prof.length || colourAt(i) !== colourAt(start)) {
          const end = Math.min(i, prof.length - 1)
          if (end > start) coloured.push(instance(prof.slice(start, end + 1).map((p) => [p.lon, p.lat]), colourAt(start), 5, 1))
          start = end
        }
      }
    }
    for (const instances of [outline, coloured]) {
      if (!instances.length) continue
      const prim = new GroundPolylinePrimitive({
        geometryInstances: instances,
        appearance: new PolylineColorAppearance(),
        asynchronous: true,
      })
      this.viewer.scene.groundPrimitives.add(prim)
      this.selectedPrims.push(prim)
    }
  }

  /** Marks a point on the map (from hovering the elevation profile). */
  setHoverPoint(p: ProfilePoint | null) {
    this.hoverMarker.show = !!p
    if (p) this.hoverMarker.position = new ConstantPositionProperty(Cartesian3.fromDegrees(p.lon, p.lat))
  }

  boundingSphere(route: Route): BoundingSphere | null {
    // Heights from terrain already loaded (fast and synchronous); 2,000 m where none is loaded yet.
    const globe = this.viewer.scene.globe
    const pts = route.tracks.flatMap((t) =>
      t.points.map(([lon, lat]) => Cartesian3.fromDegrees(lon, lat, globe.getHeight(Cartographic.fromDegrees(lon, lat)) ?? 2000)),
    )
    return pts.length ? BoundingSphere.fromPoints(pts) : null
  }

  // ---------- Editor -------------------------------------------------------------

  get editing() {
    return !!this.draft
  }

  startEditing(route: Route, trackKind: TrackKind = 'ascent') {
    this.draft = structuredClone(route)
    if (!this.draft.tracks.length) this.draft.tracks.push({ id: newId('trk'), kind: trackKind, points: [] })
    this.activeTrack = this.draft.tracks.find((t) => t.kind === trackKind)?.id ?? this.draft.tracks[0].id
    this.history = []
    this.showSelected(null, new Map())
    for (const e of this.overview.entities.values) if (routeIdOf(e.id) === route.id) e.show = false
    this.renderEditor()
    this.emit()
  }

  /** Ends editing and returns the edited route (or null when cancelled). */
  stopEditing(save: boolean): Route | null {
    const result = save ? this.draft : null
    this.draft = null
    this.activeTrack = null
    this.dragging = null
    this.editLayer.entities.removeAll()
    if (result) result.tracks = result.tracks.filter((t) => t.points.length >= 2)
    return result
  }

  /** Switches the track being drawn, creating it if the route has none of that kind. */
  setActiveTrack(kind: TrackKind) {
    if (!this.draft) return
    let t = this.draft.tracks.find((x) => x.kind === kind)
    if (!t) {
      this.snapshot()
      t = { id: newId('trk'), kind, points: [] }
      this.draft.tracks.push(t)
    }
    this.activeTrack = t.id
    this.renderEditor()
    this.emit()
  }

  undo() {
    const prev = this.history.pop()
    if (!prev || !this.draft) return
    this.draft.tracks = JSON.parse(prev)
    if (!this.draft.tracks.some((t) => t.id === this.activeTrack)) this.activeTrack = this.draft.tracks[0]?.id ?? null
    this.renderEditor()
    this.emit()
  }

  get canUndo() {
    return this.history.length > 0
  }

  /** Left click while editing: a midpoint handle inserts a point, empty terrain appends one. */
  handleClick(screen: Cartesian2, picked: unknown) {
    if (!this.draft) return
    const handle = handleOf(picked)
    if (handle?.type === 'mid') {
      const t = this.track(handle.trackId)
      if (!t) return
      this.snapshot()
      const [a, b] = [t.points[handle.index], t.points[handle.index + 1]]
      t.points.splice(handle.index + 1, 0, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])
      this.renderEditor()
      this.emit()
      return
    }
    if (handle?.type === 'vertex') return
    const ll = this.groundAt(screen)
    const t = this.track(this.activeTrack)
    if (!ll || !t) return
    this.snapshot()
    t.points.push(ll)
    this.renderEditor()
    this.emit()
  }

  /** Right click on a point deletes it. */
  handleRightClick(picked: unknown) {
    const handle = handleOf(picked)
    if (!this.draft || handle?.type !== 'vertex') return
    const t = this.track(handle.trackId)
    if (!t) return
    this.snapshot()
    t.points.splice(handle.index, 1)
    this.renderEditor()
    this.emit()
  }

  /** Returns true when a drag starts (the caller then pauses camera controls). */
  handleDown(picked: unknown): boolean {
    const handle = handleOf(picked)
    if (!this.draft || handle?.type !== 'vertex') return false
    this.snapshot()
    this.dragging = { trackId: handle.trackId, index: handle.index, moved: false }
    this.activeTrack = handle.trackId
    return true
  }

  handleDrag(screen: Cartesian2) {
    if (!this.dragging) return
    const ll = this.groundAt(screen)
    const t = this.track(this.dragging.trackId)
    if (!ll || !t) return
    t.points[this.dragging.index] = ll
    this.dragging.moved = true
    // Live: only the handle and line positions change (callback properties).
  }

  handleUp(): boolean {
    if (!this.dragging) return false
    if (!this.dragging.moved) this.history.pop() // a click on a point, not a drag
    this.dragging = null
    this.renderEditor()
    this.emit()
    return true
  }

  private track(id: string | null) {
    return this.draft?.tracks.find((t) => t.id === id)
  }

  private snapshot() {
    if (!this.draft) return
    this.history.push(JSON.stringify(this.draft.tracks))
    if (this.history.length > 100) this.history.shift()
  }

  private emit() {
    if (this.draft) this.onDraftChange?.(structuredClone(this.draft), this.activeTrack)
  }

  private groundAt(screen: Cartesian2): LonLat | null {
    const { scene, camera } = this.viewer
    const ray = camera.getPickRay(screen)
    const hit = ray ? scene.globe.pick(ray, scene) : undefined
    if (!hit) return null
    const c = Cartographic.fromCartesian(hit)
    return [Number(CesiumMath.toDegrees(c.longitude).toFixed(6)), Number(CesiumMath.toDegrees(c.latitude).toFixed(6))]
  }

  private renderEditor() {
    const ents = this.editLayer.entities
    ents.suspendEvents()
    ents.removeAll()
    for (const t of this.draft?.tracks ?? []) {
      const active = t.id === this.activeTrack
      const color = Color.fromCssColorString(TRACK_STYLE[t.kind].color)
      const tid = t.id
      // Positions read live from the draft so dragging updates without rebuilding.
      const positions = new CallbackProperty(() => {
        const tr = this.track(tid)
        return tr && tr.points.length >= 2 ? Cartesian3.fromDegreesArray(tr.points.flat()) : []
      }, false)
      if (t.points.length >= 2) {
        ents.add({
          polyline: {
            positions,
            clampToGround: true,
            width: active ? 4.5 : 3,
            material: active ? color : color.withAlpha(0.55),
          },
        })
      }
      t.points.forEach((_, i) => {
        ents.add({
          id: `edit:vertex:${tid}:${i}`,
          position: new CallbackProperty(() => {
            const p = this.track(tid)?.points[i]
            return p ? Cartesian3.fromDegrees(p[0], p[1]) : Cartesian3.ZERO
          }, false) as unknown as ConstantPositionProperty,
          point: {
            pixelSize: i === 0 || i === t.points.length - 1 ? 12 : 10,
            color: i === 0 ? Color.WHITE : Color.fromCssColorString('#0b0f14'),
            outlineColor: color,
            outlineWidth: active ? 3 : 2,
            heightReference: HeightReference.CLAMP_TO_GROUND,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        })
        if (active && i < t.points.length - 1) {
          const [a, b] = [t.points[i], t.points[i + 1]]
          ents.add({
            id: `edit:mid:${tid}:${i}`,
            position: Cartesian3.fromDegrees((a[0] + b[0]) / 2, (a[1] + b[1]) / 2),
            point: {
              pixelSize: 7,
              color: color.withAlpha(0.45),
              outlineColor: Color.WHITE.withAlpha(0.8),
              outlineWidth: 1,
              heightReference: HeightReference.CLAMP_TO_GROUND,
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            },
          })
        }
      })
    }
    ents.resumeEvents()
  }
}

function routeIdOf(id: string): string | null {
  const m = /^route:(.+):\d+$/.exec(id)
  return m ? m[1] : null
}

function handleOf(picked: unknown): { type: 'vertex' | 'mid'; trackId: string; index: number } | null {
  if (!(picked instanceof Entity)) return null
  const m = /^edit:(vertex|mid):(.+):(\d+)$/.exec(picked.id)
  return m ? { type: m[1] as 'vertex' | 'mid', trackId: m[2], index: Number(m[3]) } : null
}

function instance(points: LonLat[], css: string, width: number, alpha: number) {
  return new GeometryInstance({
    geometry: new GroundPolylineGeometry({ positions: Cartesian3.fromDegreesArray(points.flat()), width }),
    attributes: { color: ColorGeometryInstanceAttribute.fromColor(Color.fromCssColorString(css).withAlpha(alpha)) },
  })
}
