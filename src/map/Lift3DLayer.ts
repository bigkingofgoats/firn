// Lifts in 3D: pylons, sagging cables and moving cabins, chairs and T-bars. Everything is built
// lazily for the lifts near the camera, so a view of one ski area only costs that area.
import {
  Axis,
  BoundingSphere,
  Cartesian3,
  Cartographic,
  Color,
  CustomShader,
  Intersect,
  PixelDatatype,
  PixelFormat,
  TextureMagnificationFilter,
  TextureMinificationFilter,
  TextureUniform,
  UniformType,
  VaryingType,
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
import { instancedGlb } from './instancedGlb'

/**
 * Supports that are real structures in a hand-built model (scripts/terminal/build-model.mjs):
 * the cable rests at their height and no generic pylon is drawn there.
 */
const MODELLED_SUPPORTS = [
  // Eiger Express gantry on the riverbank at the Grindelwald Terminal: top 955.1 m + sheave beam.
  { lon: 8.019258, lat: 46.624236, top: 955.7 },
]

/**
 * Stations inside a hand-built model: every station point within `radius` of the given point gets
 * its rope at `top`, so cabins run on the model's station rails instead of at ground height.
 */
const MODELLED_STATIONS = [
  // Männlichen gondola valley station in the Grindelwald Terminal: rails at 947.1 m, so the cabin
  // floors (4.55 m below the rope) come in level with the 942.5 m boarding platform.
  { lon: 8.018523, lat: 46.624703, radius: 35, top: 947.1 },
]

/** Show pylons and cables within this distance of the camera (m). */
const STRUCTURE_RANGE = 9_000
/** Create and animate cabins within this distance (m); beyond it they are a pixel or two. */
/** Height the lattice tower model is built at (scripts/build-lift-models.mjs, TOWER3S_H). */
const TOWER_MODEL_HEIGHT = 60
const CABIN_RANGE: Record<Lift3DType, number> = { chair: 2_200, drag: 1_800, gondola: 3_500, gondolaM: 3_500, gondolaF: 3_500, gondola3s: 6_000, cablecar: 7_000 }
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
  cabins?: { models: Model[]; loop?: PathPoint[]; tracks?: [PathPoint[], PathPoint[]]; shader?: CustomShader; total?: number }
  /** The lift's own frame (east-north-up at its bottom end), in which its batches are placed. */
  frame: Matrix4
  frameInv: Matrix4
  cabinRoot?: PrimitiveCollection
  /** Within range of the camera (pylons, cabins); refreshed a few times a second. */
  near?: boolean
  close?: boolean
  /** Bounding sphere padded for pylon bases and shadows, for the per-frame view test. */
  viewSphere: BoundingSphere
}

/** Extra radius for the view test: pylons hang below the cable, and lifts cast shadows (m). */
const VIEW_MARGIN = 150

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
    // The map only draws when something changes, and the range check runs while it draws: check
    // once more where the camera came to rest, so lifts that just came into range get built.
    viewer.camera.moveEnd.addEventListener(this.recheck)
  }

  /**
   * The lift piece built last, until its models have finished their graphics setup (Cesium does
   * that in the frames after creating them): the next piece waits, so two don't set up in the
   * same frame. Pieces out of view don't set up until they come into view, so they aren't waited
   * for. Checked in tick, once per drawn frame.
   */
  private settling?: { coll: PrimitiveCollection; frames: number }

  private isSettled() {
    const st = this.settling
    if (!st) return true
    st.frames++
    let ready = true
    for (let i = 0; i < st.coll.length; i++) {
      const m = st.coll.get(i)
      if (m instanceof Model && !m.ready) ready = false
    }
    if (ready || (st.frames > 2 && !st.coll.show) || st.frames > 90) this.settling = undefined
    return !this.settling
  }

  /** The lift piece being built right now (see tick). */
  private building?: Promise<unknown>

  private recheck = () => {
    this.lastCheck = 0
    this.viewer.scene.requestRender()
  }

  /**
   * Works out pylon heights and cable lines for each lift. Returns the cable's centre line per
   * lift (for the coloured overview line), in bottom → top order.
   */
  async load(terrain: TerrainProvider, inputs: Lift3DInput[]): Promise<Map<string, Cartesian3[]>> {
    const plans = inputs.map((i) => ({ input: i, plan: planLift(i.type, i.coords, i.ground) }))
    for (const { plan } of plans)
      for (const m of MODELLED_SUPPORTS) {
        const [mx, my] = plan.plane.toXY([m.lon, m.lat])
        for (const p of plan.supports)
          if (!p.station && Math.hypot(p.x - mx, p.y - my) < 5) Object.assign(p, { fixed: true, top: m.top })
      }
    for (const { plan } of plans)
      for (const m of MODELLED_STATIONS) {
        const [mx, my] = plan.plane.toXY([m.lon, m.lat])
        for (const p of plan.supports) if (p.station && Math.hypot(p.x - mx, p.y - my) < m.radius) p.top = m.top
      }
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
      const sphere = BoundingSphere.fromPoints(centre)
      const frame = Transforms.eastNorthUpToFixedFrame(this.toCartesian(plan, { x: 0, y: 0, h: plan.supports[0].ground }))
      this.lifts.push({
        key: input.key,
        kind: input.kind,
        plan,
        sphere,
        viewSphere: new BoundingSphere(sphere.center, sphere.radius + VIEW_MARGIN),
        frame,
        frameInv: Matrix4.inverseTransformation(frame, new Matrix4()),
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
    this.recheck()
  }

  setVisible(v: boolean) {
    this.shown = v
    this.root.show = v
    this.recheck()
  }

  destroy() {
    this.viewer.scene.preUpdate.removeEventListener(this.tick)
    this.viewer.camera.moveEnd.removeEventListener(this.recheck)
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
      // Cesium otherwise re-renders a light probe around every model as the camera moves
      // (6–14 ms per model), with no visible difference for these small, simply lit models.
      environmentMapOptions: { enabled: false },
      // Lift parts are thin: keep them from flickering out of picking at a distance.
      allowPicking: true,
    })
  }

  private glbCache = new Map<string, Promise<ArrayBuffer>>()

  private glb(name: string) {
    let p = this.glbCache.get(name)
    if (!p) {
      p = fetch(MODEL_URL(name)).then((r) => {
        if (!r.ok) throw new Error(`${name}: ${r.status}`)
        return r.arrayBuffer()
      })
      this.glbCache.set(name, p)
    }
    return p
  }

  /**
   * Many copies of one model, drawn as one batch, placed in the lift's own frame. The lift layer
   * already hides lifts outside the view, so Cesium's own culling is off: it would test against
   * the bounds of the copies' starting positions, which don't move with the cabins.
   */
  private async batch(name: string, b: Built, count: number, transforms?: Matrix4[], customShader?: CustomShader) {
    const glb = instancedGlb(await this.glb(name), count, transforms, !!customShader)
    // `gltf` (in-memory glTF) works at runtime but is missing from Cesium's type definitions.
    // Cesium caches loaded glTF by base path, so each batch needs its own or they'd all share one.
    return Model.fromGltfAsync({
      gltf: glb,
      basePath: `${new URL(MODEL_URL(name), location.href).href}?batch=${++batchSeq}`,
      modelMatrix: b.frame,
      forwardAxis: Axis.X,
      id: `lift3d:${b.key}`,
      shadows: ShadowMode.ENABLED,
      environmentMapOptions: { enabled: false },
      allowPicking: true,
      cull: false,
      customShader,
    } as unknown as Parameters<typeof Model.fromGltfAsync>[0])
  }

  private async buildStructure(b: Built) {
    const { plan } = b
    const coll = new PrimitiveCollection()
    b.structure = coll
    this.root.add(coll)
    const { spec } = plan
    // Pylons: a tube scaled to height on a concrete foundation (or, for the 3S, a lattice tower),
    // and the head with sheaves on top; one batch each per lift.
    const tubes: Matrix4[] = []
    const bases: Matrix4[] = []
    const heads: Matrix4[] = []
    for (const p of plan.supports) {
      if (p.station || p.fixed) continue
      const headZ = p.top - 0.5
      if (spec.tower) {
        // Lattice tower: its top sits 3.2 m under the head point (the head's arm reaches down to it).
        const base = this.toCartesian(plan, { x: p.x, y: p.y, h: p.ground })
        const scale = new Cartesian3(1, 1, Math.max(5, headZ - 3.2 - p.ground) / TOWER_MODEL_HEIGHT)
        tubes.push(this.local(b, this.placeMatrix(base, p.angle, new Matrix4(), scale)))
      } else {
        const base = this.toCartesian(plan, { x: p.x, y: p.y, h: p.ground - 1 })
        const scale = new Cartesian3(spec.tube, spec.tube, headZ - (p.ground - 1))
        tubes.push(this.local(b, this.placeMatrix(base, p.angle, new Matrix4(), scale)))
        const foot = this.toCartesian(plan, { x: p.x, y: p.y, h: p.ground })
        bases.push(this.local(b, this.placeMatrix(foot, p.angle, new Matrix4(), new Cartesian3(spec.tube, spec.tube, 1))))
      }
      heads.push(this.local(b, this.placeMatrix(this.toCartesian(plan, { x: p.x, y: p.y, h: headZ }), p.angle, new Matrix4())))
    }
    if (tubes.length) {
      const parts = await Promise.all([
        this.batch(spec.tower ?? 'pylon-tube', b, tubes.length, tubes),
        this.batch(spec.head, b, heads.length, heads),
        ...(bases.length ? [this.batch('pylon-base', b, bases.length, bases)] : []),
      ])
      for (const part of parts) coll.add(part)
      this.viewer.scene.requestRender()
    }
    // Cables.
    const lines = new PolylineCollection()
    const material = Material.fromType('Color', { color: CABLE_COLOR })
    const tr = plan.spec.trackRopes
    for (const side of [1, -1] as const) {
      if (tr) {
        // 3S: two track ropes the carriage runs on, and the haul rope just below, between them.
        for (const o of [-tr, tr]) lines.add({ positions: track(plan, side, o).map((p) => this.toCartesian(plan, p)), width: 1.6, material, id: `lift3d:${b.key}` })
        lines.add({ positions: track(plan, side).map((p) => this.toCartesian(plan, { ...p, h: p.h - 0.32 })), width: 1.2, material, id: `lift3d:${b.key}` })
        continue
      }
      lines.add({
        positions: track(plan, side).map((p) => this.toCartesian(plan, p)),
        width: plan.type === 'cablecar' ? 2 : 1.4,
        material,
        id: `lift3d:${b.key}`,
      })
    }
    coll.add(lines)
  }

  /** A world placement matrix expressed in the lift's own frame. */
  private local(b: Built, world: Matrix4) {
    return Matrix4.multiply(b.frameInv, world, world)
  }

  private async buildCabins(b: Built) {
    const { plan } = b
    const root = new PrimitiveCollection()
    b.cabinRoot = root
    this.root.add(root)
    if (plan.spec.reversible) {
      // Two cable cars: two ordinary models, moved from here.
      const models: Model[] = []
      b.cabins = { models, tracks: [track(plan, 1), track(plan, -1)] }
      const all = await Promise.all([0, 1].map(() => this.model(plan.spec.model, new Matrix4(), b.key)))
      for (const m of all) {
        models.push(m)
        root.add(m)
      }
      this.viewer.scene.requestRender()
      return
    }
    // Circulating lifts: all cabins in one batch; the graphics card moves each along the loop.
    const loop = cabinLoop(plan)
    const total = loop[loop.length - 1].s
    const count = plan.spec.cabins ?? Math.max(2, Math.round(total / plan.spec.interval))
    const path = this.pathTexture(b, loop, count)
    const shader = cabinShader(path, total, count, plan.spec.vip ?? -1)
    b.cabins = { models: [], loop, shader, total }
    // Each cabin starts at its own point on the loop, so Cesium's bounds for the batch cover the
    // whole lift (it decides near and far from them); the shader takes that start back off.
    root.add(await this.batch(plan.spec.model, b, count, path.starts.map((c) => Matrix4.fromTranslation(c)), shader))
    this.viewer.scene.requestRender()
  }

  /**
   * The cabin loop sampled at even time steps, in the lift's frame: per step one texel with the
   * position (east, north, up) and one with the heading's cosine and sine. After those, one texel
   * per cabin with its starting position (see buildCabins).
   */
  private pathTexture(b: Built, loop: PathPoint[], count: number) {
    const total = loop[loop.length - 1].s
    const n = Math.min(MAX_PATH_SAMPLES, Math.max(2, Math.ceil(total / PATH_STEP) + 1))
    const dt = total / (n - 1)
    const rows = Math.ceil((2 * n + count) / PATH_TEX_WIDTH)
    const data = new Float32Array(PATH_TEX_WIDTH * rows * 4)
    const p = this.scratch
    const c = new Cartesian3()
    // Converting every sample to globe coordinates is the slow part (up to 16000 per lift). The
    // difference between the exact position and the plane's own x, y, height changes smoothly
    // (the Earth's curve and a tiny rotation), so it is computed every few samples and
    // interpolated in between: well under a centimetre off.
    const corr = new Float64Array(Math.ceil(n / PATH_EXACT_EVERY + 1) * 3)
    const exactAt = (k: number, j: number) => {
      pointAt(loop, Math.min(k, n - 1) * dt, p)
      Matrix4.multiplyByPoint(b.frameInv, this.toCartesian(b.plan, p, c), c)
      corr[j * 3] = c.x - p.x
      corr[j * 3 + 1] = c.y - p.y
      corr[j * 3 + 2] = c.z - p.h
    }
    for (let j = 0; j * PATH_EXACT_EVERY < n + PATH_EXACT_EVERY; j++) exactAt(j * PATH_EXACT_EVERY, j)
    for (let k = 0; k < n; k++) {
      pointAt(loop, k * dt, p)
      const j = Math.floor(k / PATH_EXACT_EVERY)
      const f = (k - j * PATH_EXACT_EVERY) / PATH_EXACT_EVERY
      const o = k * 8
      for (let a = 0; a < 3; a++) {
        const cv = corr[j * 3 + a] + (corr[(j + 1) * 3 + a] - corr[j * 3 + a]) * f
        data[o + a] = (a === 0 ? p.x : a === 1 ? p.y : p.h) + cv
      }
      data[o + 4] = Math.cos(p.angle)
      data[o + 5] = Math.sin(p.angle)
    }
    const starts: Cartesian3[] = []
    for (let i = 0; i < count; i++) {
      pointAt(loop, (i * total) / count, p)
      const start = Matrix4.multiplyByPoint(b.frameInv, this.toCartesian(b.plan, p), new Cartesian3())
      // Stored as float32 in both places, so the shader takes off exactly what was added.
      start.x = Math.fround(start.x)
      start.y = Math.fround(start.y)
      start.z = Math.fround(start.z)
      starts.push(start)
      const o = (2 * n + i) * 4
      data[o] = start.x
      data[o + 1] = start.y
      data[o + 2] = start.z
    }
    return { starts, texture: new TextureUniform({ typedArray: data, width: PATH_TEX_WIDTH, height: rows, pixelFormat: PixelFormat.RGBA, pixelDatatype: PixelDatatype.FLOAT, repeat: false, minificationFilter: TextureMinificationFilter.NEAREST, magnificationFilter: TextureMagnificationFilter.NEAREST }), rows, n, dt }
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
        b.near = on && d < STRUCTURE_RANGE * this.rangeScale
        b.close = on && d < CABIN_RANGE[b.plan.type] * this.rangeScale
      }
    }
    // Build what came into range one piece at a time, nearest first: building takes a few
    // milliseconds each, and many lifts can come into range in the same moment.
    if (!this.building && this.isSettled()) {
      let next: { b: Built; cabins: boolean; d: number } | undefined
      for (const b of this.lifts) {
        const wantS = b.near && !b.structure
        const wantC = b.close && !b.cabinRoot
        if (!wantS && !wantC) continue
        const d = Cartesian3.distance(camera, b.sphere.center)
        if (!next || d < next.d) next = { b, cabins: !wantS, d }
      }
      if (next) {
        const { b, cabins } = next
        this.building = (cabins ? this.buildCabins(b) : this.buildStructure(b)).finally(() => {
          this.building = undefined
          const coll = cabins ? b.cabinRoot : b.structure
          if (coll) this.settling = { coll, frames: 0 }
          this.viewer.scene.requestRender()
        })
      }
    }
    // The map only draws on change: keep it drawing while lift pieces are still being set up.
    if (this.building || this.settling) this.viewer.scene.requestRender()
    // Lifts outside the view are hidden, so Cesium skips their models entirely (each model costs
    // processor time every frame, even when it is off screen) and their cabins aren't moved.
    const cam = this.viewer.camera
    const cull = cam.frustum.computeCullingVolume(cam.positionWC, cam.directionWC, cam.upWC)
    const t = Date.now() / 1000
    for (const b of this.lifts) {
      if (!b.structure && !b.cabinRoot) continue
      const inView = !!(b.near || b.close) && cull.computeVisibility(b.viewSphere) !== Intersect.OUTSIDE
      if (b.structure) b.structure.show = !!b.near && inView
      if (b.cabinRoot) b.cabinRoot.show = !!b.close && inView
      if (b.cabinRoot?.show && b.cabins) this.animate(b, t)
    }
  }

  /** True while moving cabins are on screen (the map must keep redrawing for them). */
  get animating() {
    return this.shown && this.lifts.some((b) => b.cabinRoot?.show)
  }

  private animate(b: Built, t: number) {
    const { plan, cabins } = b
    const p = this.scratch
    if (cabins!.shader) {
      const total = cabins!.total!
      cabins!.shader.setUniform('u_time', ((t % total) + total) % total)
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
let batchSeq = 0

/** Cabin paths: time step (s), most samples per lift, and texture width (texels). */
const PATH_STEP = 0.1
const MAX_PATH_SAMPLES = 16_000
const PATH_TEX_WIDTH = 2048
/** Path samples between exact globe conversions (see pathTexture). */
const PATH_EXACT_EVERY = 32

/**
 * Moves each cabin of a batch along its lift: cabin i is at time (now + i·loop/count) on the loop,
 * read from the path texture. Positions are in the lift frame (Z up); the model is glTF (Y up).
 */
function cabinShader(path: { texture: TextureUniform; rows: number; n: number; dt: number }, total: number, count: number, vip = -1) {
  // The per-cabin start positions follow the path samples in the texture.
  return new CustomShader({
    uniforms: {
      u_path: { type: UniformType.SAMPLER_2D, value: path.texture },
      u_time: { type: UniformType.FLOAT, value: 0 },
      u_total: { type: UniformType.FLOAT, value: total },
      u_count: { type: UniformType.FLOAT, value: count },
      u_dt: { type: UniformType.FLOAT, value: path.dt },
      u_n: { type: UniformType.FLOAT, value: path.n },
      u_rows: { type: UniformType.FLOAT, value: path.rows },
      u_vip: { type: UniformType.FLOAT, value: vip },
    },
    varyings: { v_cabinNormalEC: VaryingType.VEC3, v_vip: VaryingType.FLOAT },
    vertexShaderText: /* glsl */ `
      vec4 cabinTexel(float j) {
        float row = floor(j / ${PATH_TEX_WIDTH}.0);
        float column = j - row * ${PATH_TEX_WIDTH}.0;
        return texture(u_path, (vec2(column, row) + 0.5) / vec2(${PATH_TEX_WIDTH}.0, u_rows));
      }
      void vertexMain(VertexInput vsInput, inout czm_modelVertexOutput vsOutput) {
        float id = float(vsInput.featureIds.instanceFeatureId_0);
        v_vip = abs(id - u_vip) < 0.5 ? 1.0 : 0.0;
        float s = mod(u_time + id * u_total / u_count, u_total);
        float f = s / u_dt;
        float k = min(floor(f), u_n - 2.0);
        float a = clamp(f - k, 0.0, 1.0);
        vec3 pos = mix(cabinTexel(2.0 * k).xyz, cabinTexel(2.0 * k + 2.0).xyz, a);
        vec2 cs = normalize(mix(cabinTexel(2.0 * k + 1.0).xy, cabinTexel(2.0 * k + 3.0).xy, a));
        vec3 start = cabinTexel(2.0 * u_n + id).xyz;
        vec3 v = vsOutput.positionMC - vec3(start.x, start.z, -start.y);
        vec3 c = vec3(v.x, -v.z, v.y);
        c = vec3(c.x * cs.x - c.y * cs.y, c.x * cs.y + c.y * cs.x, c.z) + pos;
        vsOutput.positionMC = vec3(c.x, c.z, -c.y);
        vec3 nm = vsInput.attributes.normalMC;
        vec3 cn = vec3(nm.x, -nm.z, nm.y);
        cn = vec3(cn.x * cs.x - cn.y * cs.y, cn.x * cs.y + cn.y * cs.x, cn.z);
        v_cabinNormalEC = czm_normal * vec3(cn.x, cn.z, -cn.y);
      }
    `,
    fragmentShaderText: /* glsl */ `
      void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
        material.normalEC = normalize(v_cabinNormalEC);
        // VIP cabin: the body paint becomes gold. The 3S cabin's body paint is the only material with
        // roughness 0.41 (scripts/lifts/build-atria.mjs), which is how it is recognised here.
        if (v_vip > 0.5 && abs(material.roughness - 0.41) < 0.004) {
          material.diffuse = vec3(0.34, 0.24, 0.085);
          material.specular = vec3(0.45, 0.36, 0.2);
          material.roughness = 0.3;
        }
      }
    `,
  })
}

/** Smooth start and stop. */
const ease = (u: number) => u - Math.sin(2 * Math.PI * u) / (2 * Math.PI)
