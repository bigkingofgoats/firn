// Lifts in 3D: pylons, sagging cables and moving cabins, chairs and T-bars. Everything is built
// lazily for the lifts near the camera, so a view of one ski area only costs that area.
import {
  Axis,
  BoundingSphere,
  Cartesian3,
  Cartographic,
  Color,
  Material,
  Matrix3,
  Matrix4,
  Model,
  PolylineCollection,
  PrimitiveCollection,
  sampleTerrain,
  ShadowMode,
  Transforms,
  type TerrainProvider,
  type Viewer,
} from 'cesium'
import {
  cabinLoop,
  fitHeights,
  planLift,
  pointAt,
  track,
  type LiftPlan,
  type PathPoint,
  type Lift3DType,
} from './liftGeometry'
import type { LiftKind } from './lifts'

/** Show pylons and cables within this distance of the camera (m). */
const STRUCTURE_RANGE = 9_000
/** Create and animate cabins within this distance (m); beyond it they are a pixel or two. */
const CABIN_RANGE: Record<Lift3DType, number> = { chair: 2_200, drag: 1_800, gondola: 3_500, gondola3s: 6_000, cablecar: 7_000 }
const CABLE_COLOR = Color.fromCssColorString('#1c2026').withAlpha(0.9)

export interface Lift3DInput {
  key: string
  kind: LiftKind
  type: Lift3DType
  /** Bottom → top. */
  coords: [number, number][]
  ground: number[]
}

interface Built {
  key: string
  kind: LiftKind
  plan: LiftPlan
  sphere: BoundingSphere
  structure?: PrimitiveCollection
  cabins?: { models: Model[]; loop?: PathPoint[]; tracks?: [PathPoint[], PathPoint[]] }
  cabinRoot?: PrimitiveCollection
}

const MODEL_URL = (name: string) => `${import.meta.env.BASE_URL}models/lifts/${name}.glb`

export class Lift3DLayer {
  private readonly viewer: Viewer
  private readonly root = new PrimitiveCollection()
  private lifts: Built[] = []
  private visibleKinds = new Set<LiftKind>()
  private shown = true
  private lastCheck = 0
  /** Multiplies the distances at which pylons and cabins appear (quality setting). */
  rangeScale = 1
  private readonly scratch: PathPoint = { x: 0, y: 0, h: 0, angle: 0, s: 0 }
  private readonly enu = new Matrix4()
  private readonly rot = new Matrix4()
  private readonly pos = new Cartesian3()

  constructor(viewer: Viewer) {
    this.viewer = viewer
    viewer.scene.primitives.add(this.root)
    viewer.scene.preUpdate.addEventListener(this.tick)
  }

  /**
   * Works out pylon heights and cable lines for each lift. Returns the cable's centre line per
   * lift (for the coloured overview line), in bottom → top order.
   */
  async load(terrain: TerrainProvider, inputs: Lift3DInput[]): Promise<Map<string, Cartesian3[]>> {
    const plans = inputs.map((i) => ({ input: i, plan: planLift(i.type, i.coords, i.ground) }))
    // Ground under the spans, at ~10 m detail: enough to keep cables clear of the slope.
    const carto = plans.flatMap(({ plan }) =>
      plan.samples.map((s) => {
        const [lon, lat] = plan.plane.toLonLat(s.x, s.y)
        return Cartographic.fromDegrees(lon, lat)
      }),
    )
    await sampleTerrain(terrain, 14, carto)
    let k = 0
    const centres = new Map<string, Cartesian3[]>()
    for (const { input, plan } of plans) {
      const g = plan.samples.map(() => carto[k++].height ?? -1e4)
      fitHeights(plan, g)
      const centre = track(plan, 1, -plan.spec.gauge / 2).map((p) => this.toCartesian(plan, p))
      centres.set(input.key, centre)
      this.lifts.push({
        key: input.key,
        kind: input.kind,
        plan,
        sphere: BoundingSphere.fromPoints(centre),
      })
      this.visibleKinds.add(input.kind)
    }
    return centres
  }

  setKindVisible(kinds: LiftKind[], visible: boolean) {
    for (const k of kinds) {
      if (visible) this.visibleKinds.add(k)
      else this.visibleKinds.delete(k)
    }
    this.lastCheck = 0
  }

  setVisible(v: boolean) {
    this.shown = v
    this.root.show = v
  }

  destroy() {
    this.viewer.scene.preUpdate.removeEventListener(this.tick)
    this.viewer.scene.primitives.remove(this.root)
  }

  private toCartesian(plan: LiftPlan, p: { x: number; y: number; h: number }, result?: Cartesian3) {
    const [lon, lat] = plan.plane.toLonLat(p.x, p.y)
    return Cartesian3.fromDegrees(lon, lat, p.h, undefined, result)
  }

  /** Model matrix: placed at a point, X axis along `angle` (counter-clockwise from east). */
  private placeMatrix(position: Cartesian3, angle: number, result: Matrix4, scale?: Cartesian3) {
    Transforms.eastNorthUpToFixedFrame(position, undefined, this.enu)
    const r = Matrix3.fromRotationZ(angle, scratchM3)
    Matrix4.fromRotationTranslation(r, Cartesian3.ZERO, this.rot)
    if (scale) Matrix4.multiplyByScale(this.rot, scale, this.rot)
    return Matrix4.multiply(this.enu, this.rot, result)
  }

  private model(name: string, matrix: Matrix4, key: string) {
    return Model.fromGltfAsync({
      url: MODEL_URL(name),
      modelMatrix: matrix,
      forwardAxis: Axis.X,
      id: `lift3d:${key}`,
      shadows: ShadowMode.ENABLED,
      // Lift parts are thin: keep them from flickering out of picking at a distance.
      allowPicking: true,
    })
  }

  private async buildStructure(b: Built) {
    const { plan } = b
    const coll = new PrimitiveCollection()
    b.structure = coll
    this.root.add(coll)
    const { spec } = plan
    // Pylons: a tube scaled to height, and the head with sheaves on top.
    const parts = plan.supports
      .filter((p) => !p.station)
      .flatMap((p) => {
        const headZ = p.top - 0.5
        const base = this.toCartesian(plan, { x: p.x, y: p.y, h: p.ground - 1 })
        const scale = new Cartesian3(spec.tube, spec.tube, headZ - (p.ground - 1))
        return [
          this.model('pylon-tube', this.placeMatrix(base, p.angle, new Matrix4(), scale), b.key),
          this.model(spec.head, this.placeMatrix(this.toCartesian(plan, { x: p.x, y: p.y, h: headZ }), p.angle, new Matrix4()), b.key),
        ]
      })
    for (const m of await Promise.all(parts)) coll.add(m)
    // Cables.
    const lines = new PolylineCollection()
    const material = Material.fromType('Color', { color: CABLE_COLOR })
    for (const side of [1, -1] as const) {
      lines.add({
        positions: track(plan, side).map((p) => this.toCartesian(plan, p)),
        width: plan.type === 'cablecar' || plan.type === 'gondola3s' ? 2 : 1.4,
        material,
        id: `lift3d:${b.key}`,
      })
    }
    coll.add(lines)
  }

  private async buildCabins(b: Built) {
    const { plan } = b
    const root = new PrimitiveCollection()
    b.cabinRoot = root
    this.root.add(root)
    const models: Model[] = []
    let count: number
    if (plan.spec.reversible) {
      b.cabins = { models, tracks: [track(plan, 1), track(plan, -1)] }
      count = 2
    } else {
      const loop = cabinLoop(plan)
      b.cabins = { models, loop }
      count = Math.max(2, Math.round(loop[loop.length - 1].s / plan.spec.interval))
    }
    const all = await Promise.all(Array.from({ length: count }, () => this.model(plan.spec.model, new Matrix4(), b.key)))
    for (const m of all) {
      models.push(m)
      root.add(m)
    }
  }

  private tick = () => {
    if (!this.shown || !this.lifts.length) return
    const now = performance.now()
    const camera = this.viewer.camera.positionWC
    // Distance checks a few times a second are plenty.
    if (now - this.lastCheck > 400) {
      this.lastCheck = now
      for (const b of this.lifts) {
        const d = Math.max(0, Cartesian3.distance(camera, b.sphere.center) - b.sphere.radius)
        const on = this.visibleKinds.has(b.kind)
        const near = on && d < STRUCTURE_RANGE * this.rangeScale
        if (near && !b.structure) void this.buildStructure(b)
        if (b.structure) b.structure.show = near
        const close = on && d < CABIN_RANGE[b.plan.type] * this.rangeScale
        if (close && !b.cabinRoot) void this.buildCabins(b)
        if (b.cabinRoot) b.cabinRoot.show = close
      }
    }
    const t = Date.now() / 1000
    for (const b of this.lifts) {
      if (!b.cabinRoot?.show || !b.cabins) continue
      this.animate(b, t)
    }
  }

  private animate(b: Built, t: number) {
    const { plan, cabins } = b
    const p = this.scratch
    if (cabins!.loop) {
      const loop = cabins!.loop
      const total = loop[loop.length - 1].s
      const n = cabins!.models.length
      cabins!.models.forEach((m, i) => {
        const s = (((t + (i * total) / n) % total) + total) % total
        pointAt(loop, s, p)
        this.placeMatrix(this.toCartesian(plan, p, this.pos), p.angle, m.modelMatrix)
      })
    } else if (cabins!.tracks) {
      // Reversible: wait, travel up (smooth start and stop), wait, travel down.
      const [up, down] = cabins!.tracks
      const len = up[up.length - 1].s
      const travel = len / plan.spec.speed + 20
      const dwell = plan.spec.dwell ?? 40
      const cycle = 2 * (travel + dwell)
      const c = ((t % cycle) + cycle) % cycle
      let f: number
      if (c < dwell) f = 0
      else if (c < dwell + travel) f = ease((c - dwell) / travel)
      else if (c < 2 * dwell + travel) f = 1
      else f = 1 - ease((c - 2 * dwell - travel) / travel)
      const lineAngle = Math.atan2(up[up.length - 1].y - up[0].y, up[up.length - 1].x - up[0].x)
      ;[
        [up, f],
        [down, 1 - f],
      ].forEach(([path, frac], i) => {
        const tr = path as PathPoint[]
        pointAt(tr, (frac as number) * tr[tr.length - 1].s, p)
        const m = cabins!.models[i]
        if (m) this.placeMatrix(this.toCartesian(plan, p, this.pos), lineAngle, m.modelMatrix)
      })
    }
  }
}

const scratchM3 = new Matrix3()
/** Smooth start and stop. */
const ease = (u: number) => u - Math.sin(2 * Math.PI * u) / (2 * Math.PI)
