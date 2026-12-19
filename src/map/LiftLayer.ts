import {
  BoundingSphere,
  Cartesian3,
  Cartographic,
  Color,
  ColorMaterialProperty,
  ConstantProperty,
  CustomDataSource,
  DistanceDisplayCondition,
  EllipsoidGeodesic,
  Entity,
  PolylineDashMaterialProperty,
  PolylineOutlineMaterialProperty,
  sampleTerrainMostDetailed,
  type TerrainProvider,
  type Viewer,
} from 'cesium'
import { PLACES } from '../config/region'
import { LIFT_STYLE, type LiftInfo, type LiftKind, type LiftSection, type LiftsFile } from './lifts'
import { Lift3DLayer, type Lift3DInput } from './Lift3DLayer'
import { liftType } from './liftGeometry'

/** Closer than this, lifts are shown as 3D models and the coloured overview line is hidden (m). */
const OVERVIEW_NEAR = 1_800

// Cable height above ground: at stations, and at intermediate points (pylons / bends).
const STATION_HEIGHT = 8
const PYLON_HEIGHT = 18
const BASE_WIDTH = 3.5
const HOVER_WIDTH = 6

interface Drawn {
  info: LiftInfo
  kind: LiftKind
  lines: Entity[]
  markers: Entity[]
  positions: Cartesian3[]
}

/** Draws lifts and mountain railways: aerial lifts as 3D cables, the rest draped on the terrain. */
export class LiftLayer {
  readonly source = new CustomDataSource('lifts')
  private byKey = new Map<string, Drawn>()
  private visibleKinds = new Set<LiftKind>(Object.keys(LIFT_STYLE) as LiftKind[])
  private highlighted = new Set<string>()
  attribution = ''
  readonly models: Lift3DLayer
  /** Cable centre lines from the 3D layer, per section id. */
  private centres = new Map<string, Cartesian3[]>()

  constructor(viewer: Viewer) {
    void viewer.dataSources.add(this.source)
    this.models = new Lift3DLayer(viewer)
  }

  async load(terrain: TerrainProvider) {
    const res = await fetch(import.meta.env.BASE_URL + 'data/lifts.json')
    if (!res.ok) throw new Error(`lifts.json ${res.status}`)
    const file = (await res.json()) as LiftsFile
    this.attribution = `${file.sources.lifts}; ${file.sources.railways}`

    // Sample ground height for every vertex in one batch.
    const sections = file.lifts
    const carto = sections.flatMap((s) => s.coords.map(([lon, lat]) => Cartographic.fromDegrees(lon, lat)))
    await sampleTerrainMostDetailed(terrain, carto)
    let i = 0
    const heights = sections.map((s) => s.coords.map(() => carto[i++].height ?? 0))

    // Group sections: aerial lifts and drag lifts are one section each; railways merge by name.
    const groups = new Map<string, { sections: LiftSection[]; heights: number[][] }>()
    sections.forEach((s, idx) => {
      const railway = s.kind === 'funicular' || s.kind === 'rack_railway'
      const key = railway && s.name ? `rail:${s.kind}:${s.name}` : s.id
      const g = groups.get(key) ?? { sections: [], heights: [] }
      g.sections.push(s)
      g.heights.push(heights[idx])
      groups.set(key, g)
    })

    // 3D lifts: pylons, cables and cabins, for aerial lifts and drag lifts.
    const inputs: Lift3DInput[] = []
    sections.forEach((s, idx) => {
      const type = liftType(s.kind, s.name)
      if (!type || s.tunnel || s.coords.length < 2) return
      const h = heights[idx]
      const flip = h[0] > h[h.length - 1]
      inputs.push({
        key: s.id,
        kind: s.kind,
        type,
        coords: flip ? [...s.coords].reverse() : s.coords,
        ground: flip ? [...h].reverse() : h,
      })
    })
    try {
      this.centres = await this.models.load(terrain, inputs)
    } catch (err) {
      console.warn('3D lifts unavailable', err)
    }

    this.source.entities.suspendEvents()
    for (const [key, g] of groups) this.draw(key, g.sections, g.heights)
    this.source.entities.resumeEvents()
    this.applyVisibility()
  }

  private draw(key: string, sections: LiftSection[], heights: number[][]) {
    const kind = sections[0].kind
    const style = LIFT_STYLE[kind]
    const color = Color.fromCssColorString(style.color)
    const lines: Entity[] = []
    const markers: Entity[] = []
    const allPositions: Cartesian3[] = []
    let length = 0
    let bottom = Infinity
    let top = -Infinity
    let hasTunnel = false

    sections.forEach((s, si) => {
      const h = heights[si]
      // Tunnels (the Jungfraubahn inside the Eiger) are not drawn, and the ground above
      // them says nothing about the track height, so they are left out of the figures too.
      if (s.tunnel) {
        hasTunnel = true
        return
      }
      h.forEach((v) => {
        bottom = Math.min(bottom, v)
        top = Math.max(top, v)
      })

      for (let k = 1; k < s.coords.length; k++) length += surfaceDistance(s.coords[k - 1], s.coords[k])

      if (style.aerial) {
        const last = s.coords.length - 1
        const positions =
          this.centres.get(s.id) ??
          s.coords.map(([lon, lat], k) =>
            Cartesian3.fromDegrees(lon, lat, h[k] + (k === 0 || k === last ? STATION_HEIGHT : PYLON_HEIGHT)),
          )
        allPositions.push(...positions)
        lines.push(
          this.source.entities.add({
            id: `lift:${key}:${si}`,
            polyline: {
              positions,
              width: BASE_WIDTH,
              arcType: 0, // straight segments: a cable doesn't follow the ground
              material: new PolylineOutlineMaterialProperty({
                color,
                outlineColor: Color.fromCssColorString('#0b0f14').withAlpha(0.7),
                outlineWidth: 1,
              }),
              // Still visible, faintly, where a ridge hides the cable.
              depthFailMaterial: new ColorMaterialProperty(color.withAlpha(0.25)),
              distanceDisplayCondition: new DistanceDisplayCondition(OVERVIEW_NEAR, 60_000),
            },
          }),
        )
        for (const k of [0, last]) {
          markers.push(
            this.source.entities.add({
              id: `liftstation:${key}:${si}:${k}`,
              position: positions[k],
              point: {
                pixelSize: 7,
                color: Color.fromCssColorString('#0b0f14'),
                outlineColor: color,
                outlineWidth: 2,
                disableDepthTestDistance: 3_000,
                distanceDisplayCondition: new DistanceDisplayCondition(OVERVIEW_NEAR, 25_000),
              },
            }),
          )
        }
      } else {
        const positions = s.coords.map(([lon, lat], k) => Cartesian3.fromDegrees(lon, lat, h[k]))
        allPositions.push(...positions)
        lines.push(
          this.source.entities.add({
            id: `lift:${key}:${si}`,
            polyline: {
              positions,
              clampToGround: true,
              width: kind === 'drag_lift' ? 2.5 : BASE_WIDTH,
              material:
                kind === 'drag_lift'
                  ? new PolylineDashMaterialProperty({ color, dashLength: 10 })
                  : new PolylineOutlineMaterialProperty({
                      color,
                      outlineColor: Color.fromCssColorString('#0b0f14').withAlpha(0.7),
                      outlineWidth: 1,
                    }),
              // Drag lifts get 3D pylons and T-bars up close; railways keep their line.
              distanceDisplayCondition: new DistanceDisplayCondition(kind === 'drag_lift' ? OVERVIEW_NEAR : 0, 40_000),
            },
          }),
        )
      }
    })

    if (!lines.length) return
    const name = sections[0].name ?? nameFromEnds(sections[0].coords) ?? style.label
    this.byKey.set(key, {
      kind,
      lines,
      markers,
      positions: allPositions,
      info: {
        key,
        kind,
        name,
        bottom: Math.round(bottom),
        top: Math.round(top),
        length: Math.round(length),
        gradient: length > 0 ? Math.round(((top - bottom) / length) * 100) : 0,
        sections: sections.length,
        tunnel: hasTunnel,
      },
    })
  }

  /** Returns the lift for a picked entity, if it is one of ours. */
  infoForEntity(entity: unknown): LiftInfo | null {
    // 3D parts (pylons, cabins, cables) carry "lift3d:<section id>".
    if (typeof entity === 'string' && entity.startsWith('lift3d:')) return this.byKey.get(entity.slice(7))?.info ?? null
    if (!(entity instanceof Entity)) return null
    const m = /^lift(?:station)?:(.+?):\d+(?::\d+)?$/.exec(entity.id)
    if (!m) return null
    return this.byKey.get(m[1])?.info ?? null
  }

  setKindVisible(kinds: LiftKind[], visible: boolean) {
    for (const k of kinds) {
      if (visible) this.visibleKinds.add(k)
      else this.visibleKinds.delete(k)
    }
    this.applyVisibility()
    this.models.setKindVisible(kinds, visible)
  }

  setVisible(v: boolean) {
    this.source.show = v
    this.models.setVisible(v)
  }

  /** Thickens the given lifts (hovered and selected); thins all others. */
  setHighlighted(keys: (string | null | undefined)[]) {
    const next = new Set(keys.filter((k): k is string => !!k))
    for (const key of new Set([...this.highlighted, ...next])) {
      const d = this.byKey.get(key)
      if (!d) continue
      const on = next.has(key)
      const base = d.kind === 'drag_lift' ? 2.5 : BASE_WIDTH
      for (const e of d.lines) if (e.polyline) e.polyline.width = new ConstantProperty(on ? HOVER_WIDTH : base)
    }
    this.highlighted = next
  }

  boundingSphere(key: string): BoundingSphere | null {
    const d = this.byKey.get(key)
    return d && d.positions.length ? BoundingSphere.fromPoints(d.positions) : null
  }

  get count() {
    return this.byKey.size
  }

  private applyVisibility() {
    for (const d of this.byKey.values()) {
      const show = this.visibleKinds.has(d.kind)
      for (const e of [...d.lines, ...d.markers]) e.show = show
    }
  }
}

/** "Mürren – Birg" for a lift without a name, from the places nearest its two ends (within 1.2 km). */
function nameFromEnds(coords: [number, number][]): string | null {
  const nearest = ([lon, lat]: [number, number]) => {
    let best: { name: string; d: number } | null = null
    for (const p of PLACES) {
      const d = Math.hypot((p.lon - lon) * 76_500, (p.lat - lat) * 111_200) // metres, at 46.6° N
      if (d < 1200 && (!best || d < best.d)) best = { name: p.name, d }
    }
    return best?.name
  }
  const a = nearest(coords[0])
  const b = nearest(coords[coords.length - 1])
  return a && b && a !== b ? `${a} – ${b}` : null
}

const geodesic = new EllipsoidGeodesic()
function surfaceDistance(a: [number, number], b: [number, number]) {
  geodesic.setEndPoints(Cartographic.fromDegrees(a[0], a[1]), Cartographic.fromDegrees(b[0], b[1]))
  return geodesic.surfaceDistance
}
