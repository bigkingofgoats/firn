// Cartographic labels, in the manner of a printed relief map:
// - peaks and villages in letter-spaced serif capitals (peaks with their height),
// - glaciers, lakes, passes and rivers in serif italics, valleys in spaced italic capitals,
// - glacier and valley names lie along their direction, river and big lake names follow their
//   course glyph by glyph. These are sized in metres, as if printed on the terrain.
// A decluttering pass after each camera move hides labels that would overlap a more important
// one, and keeps rotated text reading left to right.
import {
  BillboardCollection,
  Cartesian2,
  Cartesian3,
  Cartographic,
  Ellipsoid,
  HorizontalOrigin,
  Math as CesiumMath,
  Matrix4,
  SceneTransforms,
  Transforms,
  VerticalOrigin,
  sampleTerrain,
  type Billboard,
  type TerrainProvider,
  type Viewer,
} from 'cesium'
import { PLACES } from '../config/region'

const SERIF = '"Source Serif 4 Variable", Georgia, serif'
/** Labels are drawn at twice their size, then shown at half scale, for crisp text. */
const RES = 2
const HALO = 'rgba(8, 13, 22, 0.82)'

type PointKind = 'town' | 'village' | 'hub' | 'peak' | 'pass' | 'glacier' | 'valley' | 'lake'

interface NamePoint {
  kind: PointKind
  name: string
  lat: number
  lon: number
  ele?: number | null
  tier: number
  dir?: number | null
}
interface NameLine {
  kind: 'river' | 'lake'
  name: string
  length: number
  coords: [number, number][]
}

/** One label as the declutter pass sees it. */
interface Item {
  priority: number
  /** Screen-space (pixel) labels: max camera distance. Metre labels: allowed pixel height. */
  maxDistance?: number
  minPx?: number
  maxPx?: number
  /** Text height in metres (metre-sized labels only). */
  heightM?: number
  /** Pixel box size (screen-space labels). */
  w?: number
  h?: number
  /** Anchor (screen labels) or centre (metre labels). */
  position: Cartesian3
  billboards: Billboard[]
  /** Text direction (metre labels): unit vector along the baseline, and the glyph layouts. */
  along?: Cartesian3
  flip?: (reversed: boolean) => void
  reversed?: boolean
  /** Screen label centred on its point (no mark below the text). */
  centred?: boolean
}

// --- Text rendering ----------------------------------------------------------------------------

interface TextStyle {
  size: number // CSS px (screen labels) or px of the texture (metre labels)
  weight?: number
  italic?: boolean
  caps?: boolean
  spacing?: number // em
  color: string
  halo?: number // halo width in px (0 = none)
}

let measureCtx: CanvasRenderingContext2D | null = null
function font(s: TextStyle, scale = 1) {
  return `${s.italic ? 'italic ' : ''}${s.weight ?? 500} ${s.size * scale}px ${SERIF}`
}
function prep(text: string, s: TextStyle) {
  return s.caps ? text.toLocaleUpperCase('de-CH') : text
}
function measure(text: string, s: TextStyle, scale = 1) {
  measureCtx ??= document.createElement('canvas').getContext('2d')!
  measureCtx.font = font(s, scale)
  measureCtx.letterSpacing = `${(s.spacing ?? 0) * s.size * scale}px`
  return measureCtx.measureText(prep(text, s)).width
}

function drawText(ctx: CanvasRenderingContext2D, text: string, s: TextStyle, x: number, y: number, scale: number) {
  ctx.font = font(s, scale)
  ctx.letterSpacing = `${(s.spacing ?? 0) * s.size * scale}px`
  ctx.textBaseline = 'alphabetic'
  const t = prep(text, s)
  if (s.halo) {
    ctx.lineJoin = 'round'
    ctx.lineWidth = s.halo * 2 * scale
    ctx.strokeStyle = HALO
    ctx.strokeText(t, x, y)
  }
  ctx.fillStyle = s.color
  ctx.fillText(t, x, y)
}

/** A one-line label image. Returns the canvas and its CSS size. */
function textImage(text: string, s: TextStyle) {
  const pad = (s.halo ?? 0) + 2
  const w = Math.ceil(measure(text, s) + pad * 2)
  const h = Math.ceil(s.size * 1.35 + pad * 2)
  const c = document.createElement('canvas')
  c.width = w * RES
  c.height = h * RES
  const ctx = c.getContext('2d')!
  drawText(ctx, text, s, pad * RES, (pad + s.size * 1.02) * RES, RES)
  return { canvas: c, w, h }
}

// Point label images: a mark at the bottom centre (the anchor) and text above it.
function pointImage(p: NamePoint) {
  const lines: { text: string; style: TextStyle }[] = []
  let mark: 'peak' | 'dot' | 'ring' | 'none' = 'none'
  let markColor = '#fff'
  switch (p.kind) {
    case 'town':
      lines.push({ text: p.name, style: { size: 15, weight: 640, caps: true, spacing: 0.14, color: '#ffffff', halo: 3 } })
      mark = 'dot'
      break
    case 'village':
      lines.push({
        text: p.name,
        style: p.tier <= 2
          ? { size: 12, weight: 600, caps: true, spacing: 0.13, color: '#eef1f4', halo: 2.6 }
          : { size: 10.5, weight: 560, caps: true, spacing: 0.1, color: '#d2d9e1', halo: 2.4 },
      })
      mark = 'dot'
      markColor = '#e6eaee'
      break
    case 'hub':
      lines.push({ text: p.name, style: { size: 11.5, weight: 600, caps: true, spacing: 0.1, color: '#cfe9ff', halo: 2.6 } })
      mark = 'ring'
      markColor = '#7fd0ff'
      break
    case 'peak': {
      const big = p.tier === 1
      lines.push({ text: p.name, style: { size: big ? 13.5 : 11.5, weight: big ? 650 : 600, caps: true, spacing: 0.12, color: '#f6f1e8', halo: 2.6 } })
      if (p.ele) lines.push({ text: `${Math.round(p.ele)}`, style: { size: big ? 11 : 10, italic: true, weight: 500, color: '#d9ccb6', halo: 2.4 } })
      mark = 'peak'
      markColor = '#f6f1e8'
      break
    }
    case 'pass':
      lines.push({ text: p.name, style: { size: 11, italic: true, weight: 520, color: '#e2e8ee', halo: 2.4 } })
      if (p.ele) lines.push({ text: `${Math.round(p.ele)}`, style: { size: 9.5, italic: true, weight: 480, color: '#c7cfd8', halo: 2.2 } })
      mark = 'none'
      break
    case 'lake':
      lines.push({
        text: p.name,
        style: { size: p.tier === 1 ? 16 : p.tier === 2 ? 13 : 11.5, italic: true, weight: 520, spacing: p.tier === 1 ? 0.12 : 0.03, color: '#a8cdef', halo: 2.4 },
      })
      mark = 'none'
      break
    default:
      lines.push({ text: p.name, style: { size: 12, color: '#fff', halo: 2.4 } })
  }
  const pad = 3
  const markH = mark === 'none' ? 0 : 9
  const widths = lines.map((l) => measure(l.text, l.style))
  const w = Math.ceil(Math.max(...widths, 12) + pad * 2)
  const heights = lines.map((l) => l.style.size * 1.18)
  const textH = heights.reduce((a, b) => a + b, 0)
  const h = Math.ceil(textH + markH + pad * 2)
  const c = document.createElement('canvas')
  c.width = w * RES
  c.height = h * RES
  const ctx = c.getContext('2d')!
  let y = pad
  lines.forEach((l, i) => {
    y += heights[i]
    drawText(ctx, l.text, l.style, ((w - widths[i]) / 2) * RES, (y - l.style.size * 0.2) * RES, RES)
  })
  // The mark sits at the bottom centre: that point is the label's anchor on the ground.
  const cx = (w / 2) * RES
  const cy = (h - 4.5) * RES
  ctx.lineWidth = 1.6 * RES
  ctx.strokeStyle = HALO
  ctx.fillStyle = markColor
  if (mark === 'peak') {
    ctx.beginPath()
    ctx.moveTo(cx, cy - 4 * RES)
    ctx.lineTo(cx + 4.4 * RES, cy + 3.4 * RES)
    ctx.lineTo(cx - 4.4 * RES, cy + 3.4 * RES)
    ctx.closePath()
    ctx.stroke()
    ctx.fill()
  } else if (mark === 'dot' || mark === 'ring') {
    ctx.beginPath()
    ctx.arc(cx, cy, (p.kind === 'town' ? 3.6 : 3) * RES, 0, Math.PI * 2)
    ctx.stroke()
    if (mark === 'ring') {
      ctx.strokeStyle = markColor
      ctx.lineWidth = 1.4 * RES
      ctx.stroke()
    } else ctx.fill()
  }
  // Labels without a mark are centred on their point instead.
  return { canvas: c, w, h, centred: mark === 'none' }
}

// --- Layout helpers ----------------------------------------------------------------------------

/** World unit vector of a compass bearing (degrees from north, clockwise) at a position. */
function bearingVector(position: Cartesian3, bearingDeg: number, out = new Cartesian3()) {
  const enu = Transforms.eastNorthUpToFixedFrame(position)
  const b = CesiumMath.toRadians(bearingDeg)
  const local = new Cartesian3(Math.sin(b), Math.cos(b), 0)
  Matrix4.multiplyByPointAsVector(enu, local, out)
  return Cartesian3.normalize(out, out)
}
/** The "up" axis for text running along `along`: horizontal, 90° to its left. */
function leftOf(position: Cartesian3, along: Cartesian3) {
  const up = Ellipsoid.WGS84.geodeticSurfaceNormal(position)
  return Cartesian3.normalize(Cartesian3.cross(up, along, new Cartesian3()), new Cartesian3())
}

const PRIORITY: Record<string, number> = {
  town: 100,
  peak1: 90,
  lake1: 86,
  valley1: 80,
  glacier1: 78,
  hub: 74,
  village2: 70,
  peak2: 66,
  lakeline: 64,
  river: 60,
  glacier2: 56,
  pass2: 54,
  lake2: 50,
  valley2: 46,
  village3: 40,
  peak3: 36,
  glacier3: 32,
  lake3: 30,
  pass3: 26,
  valley3: 24,
}
const MAX_DISTANCE: Record<string, number> = {
  town: 70_000,
  peak1: 70_000,
  hub: 26_000,
  village2: 22_000,
  peak2: 15_000,
  lake1: 60_000,
  lake2: 14_000,
  lake3: 5_000,
  pass2: 14_000,
  pass3: 5_500,
  village3: 7_000,
  peak3: 6_000,
}
/** Text heights (metres) for labels printed on the terrain. */
const HEIGHT_M = { glacier: [170, 110, 75], valley: [320, 180, 130], river: 42, lakeline: 260 }

export class LabelLayer {
  private readonly collection: BillboardCollection
  private items: Item[] = []
  private pending = 0
  private readonly removeListener: () => void
  private readonly viewer: Viewer

  constructor(viewer: Viewer) {
    this.viewer = viewer
    this.collection = viewer.scene.primitives.add(new BillboardCollection())
    this.removeListener = viewer.camera.changed.addEventListener(() => this.schedule())
  }

  set show(v: boolean) {
    this.collection.show = v
    this.viewer.scene.requestRender()
  }

  async load(terrain: TerrainProvider) {
    const [res] = await Promise.all([
      fetch(import.meta.env.BASE_URL + 'data/names.json'),
      document.fonts.load(`600 16px ${SERIF}`),
      document.fonts.load(`italic 500 16px ${SERIF}`),
    ])
    const data: { points: NamePoint[]; lines: NameLine[] } = await res.json()

    // The app's own places: towns lead, lift hubs get their own style. A town replaces the
    // village point of the same name.
    const towns = PLACES.filter((p) => p.kind === 'town')
    const townNames = new Set(towns.map((t) => t.name))
    const lineNames = new Set(data.lines.map((l) => l.name))
    const points: NamePoint[] = [
      ...towns.map((t) => ({ kind: 'town' as const, name: t.name, lat: t.lat, lon: t.lon, tier: 1 })),
      ...data.points.filter((p) => !(p.kind === 'village' && townNames.has(p.name)) && !(p.kind === 'lake' && lineNames.has(p.name))),
    ]
    for (const hub of PLACES.filter((p) => p.kind === 'hub')) {
      const dup = points.some((p) => p.name === hub.name && Math.abs(p.lat - hub.lat) < 0.008 && Math.abs(p.lon - hub.lon) < 0.012)
      if (!dup) points.push({ kind: 'hub', name: hub.name, lat: hub.lat, lon: hub.lon, tier: 2 })
    }
    // Repeated valley names: keep copies at least 4 km apart.
    const kept: NamePoint[] = []
    for (const p of points) {
      if (p.kind === 'valley' && kept.some((k) => k.kind === 'valley' && k.name === p.name && Math.hypot((k.lat - p.lat) * 111, (k.lon - p.lon) * 76) < 4)) continue
      kept.push(p)
    }

    // Ground heights, from a coarse terrain level (~30 m detail is plenty for labels, and it needs
    // a few dozen tile requests instead of thousands). Lines are sampled every 8th vertex.
    const STEP = 8
    const lineIdx = data.lines.map((l) => l.coords.map((_, i) => i).filter((i) => i % STEP === 0 || i === l.coords.length - 1))
    const carto = [
      ...kept.map((p) => Cartographic.fromDegrees(p.lon, p.lat)),
      ...data.lines.flatMap((l, j) => lineIdx[j].map((i) => Cartographic.fromDegrees(l.coords[i][0], l.coords[i][1]))),
    ]
    await sampleTerrain(terrain, 12, carto)
    let k = 0
    for (const p of kept) this.addPoint(p, carto[k++].height ?? 0)
    data.lines.forEach((l, j) => {
      const idx = lineIdx[j]
      const hs = idx.map(() => carto[k++].height ?? 0)
      // Interpolate the vertices in between.
      const heights = l.coords.map((_, i) => {
        let a = 0
        while (a < idx.length - 2 && idx[a + 1] < i) a++
        const i0 = idx[a]
        const i1 = idx[Math.min(a + 1, idx.length - 1)]
        const f = i1 === i0 ? 0 : (i - i0) / (i1 - i0)
        return hs[a] + (hs[Math.min(a + 1, hs.length - 1)] - hs[a]) * Math.min(1, Math.max(0, f))
      })
      this.addLine(l, heights)
    })
    this.items.sort((a, b) => b.priority - a.priority)
    this.update()
  }

  private addPoint(p: NamePoint, groundHeight: number) {
    const key = p.kind === 'town' || p.kind === 'hub' ? p.kind : `${p.kind}${p.tier}`
    const priority = PRIORITY[key] ?? 20
    if ((p.kind === 'glacier' || p.kind === 'valley') && p.dir != null) {
      this.addRotated(p, groundHeight, priority)
      return
    }
    const img = pointImage(p)
    const position = Cartesian3.fromDegrees(p.lon, p.lat, groundHeight + 4)
    const billboard = this.collection.add({
      position,
      image: img.canvas,
      scale: 1 / RES,
      verticalOrigin: img.centred ? VerticalOrigin.CENTER : VerticalOrigin.BOTTOM,
      horizontalOrigin: HorizontalOrigin.CENTER,
      // Pulled towards the camera so nearby slopes don't cut the label, while mountains in
      // front still hide it.
      eyeOffset: new Cartesian3(0, 0, -60),
      show: false,
    })
    this.items.push({
      priority: priority + (p.ele ? p.ele / 10_000 : 0),
      maxDistance: MAX_DISTANCE[key] ?? 6_000,
      w: img.w,
      h: img.h,
      position,
      billboards: [billboard],
      centred: img.centred,
    })
  }

  /** Glacier and valley names, lying along their direction, sized in metres. */
  private addRotated(p: NamePoint, groundHeight: number, priority: number) {
    const valley = p.kind === 'valley'
    const tierIndex = Math.min(2, Math.max(0, p.tier - 1))
    const heightM = (valley ? HEIGHT_M.valley : HEIGHT_M.glacier)[tierIndex]
    const style: TextStyle = valley
      ? { size: 40, italic: true, caps: true, spacing: 0.32, weight: 520, color: 'rgba(214, 224, 234, 0.92)', halo: 5 }
      : { size: 40, italic: true, spacing: 0.1, weight: 540, color: '#d4e9fb', halo: 5 }
    const img = textImage(p.name, style)
    const position = Cartesian3.fromDegrees(p.lon, p.lat, groundHeight + 25)
    // swisstopo's direction is the text rotation, clockwise from horizontal (east).
    const along = bearingVector(position, 90 + (p.dir ?? 0))
    const axis = leftOf(position, along)
    const scale = heightM / img.h
    const billboard = this.collection.add({
      position,
      image: img.canvas,
      sizeInMeters: true,
      width: img.w * scale,
      height: img.h * scale,
      alignedAxis: axis,
      eyeOffset: new Cartesian3(0, 0, -40),
      show: false,
    })
    const negAxis = Cartesian3.negate(axis, new Cartesian3())
    this.items.push({
      priority,
      minPx: 10,
      maxPx: 30,
      heightM: img.h * scale,
      w: img.w * scale, // metres
      position,
      billboards: [billboard],
      along,
      flip: (rev) => {
        billboard.alignedAxis = rev ? negAxis : axis
      },
    })
  }

  /** River and lake names that follow their course, one glyph per billboard. */
  private addLine(l: NameLine, heights: number[]) {
    const lakeLine = l.kind === 'lake'
    const heightM = lakeLine ? HEIGHT_M.lakeline : HEIGHT_M.river
    const style: TextStyle = lakeLine
      ? { size: 40, italic: true, weight: 520, color: '#a8cdef', halo: 5 }
      : { size: 40, italic: true, weight: 520, color: '#98c3ea', halo: 5 }
    const spacingEm = lakeLine ? 0.42 : 0.06
    const pts = l.coords.map(([lon, lat], i) => Cartesian3.fromDegrees(lon, lat, heights[i] + 12))
    const cum = [0]
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Cartesian3.distance(pts[i - 1], pts[i]))
    const total = cum[cum.length - 1]

    // Glyph widths in metres.
    const glyphs = [...l.name]
    const toM = heightM / (style.size * 1.35)
    const adv = glyphs.map((g) => (measure(g, style) + spacingEm * style.size) * toM)
    const textLen = adv.reduce((a, b) => a + b, 0)
    if (textLen > total * 0.9) return
    // One label per stretch: rivers every ~4.5 km, lakes once in the middle.
    const every = lakeLine ? Infinity : 4500
    const count = lakeLine ? 1 : Math.max(1, Math.floor(total / every))
    const images = glyphs.map((g) => textImage(g, style))

    const at = (s: number) => {
      let i = 1
      while (i < cum.length - 1 && cum[i] < s) i++
      const f = (s - cum[i - 1]) / Math.max(1e-6, cum[i] - cum[i - 1])
      return Cartesian3.lerp(pts[i - 1], pts[i], Math.min(1, Math.max(0, f)), new Cartesian3())
    }
    // Smoothed tangent: direction across ±(a glyph or two), so text doesn't wobble on bends.
    const tangent = (s: number) => {
      const d = Math.max(heightM * 1.2, 40)
      const a = at(Math.max(0, s - d))
      const b = at(Math.min(total, s + d))
      return Cartesian3.normalize(Cartesian3.subtract(b, a, new Cartesian3()), new Cartesian3())
    }
    // Straightness check: skip stretches that bend too sharply for text.
    const straightEnough = (s0: number) => {
      const t0 = tangent(s0)
      const t1 = tangent(s0 + textLen)
      return Cartesian3.dot(t0, t1) > 0.55
    }

    for (let n = 0; n < count; n++) {
      const centre = (total * (n + 0.5)) / count
      let s0 = centre - textLen / 2
      if (!straightEnough(s0)) {
        // Try a little up- or downstream.
        const alt = [s0 + textLen, s0 - textLen, s0 + 2 * textLen, s0 - 2 * textLen].find(
          (s) => s > 0 && s + textLen < total && straightEnough(s),
        )
        if (alt === undefined) continue
        s0 = alt
      }
      // Two layouts: along the line's direction, and reversed (for when that reads upside down).
      const layout = (reversed: boolean) => {
        let s = reversed ? s0 + textLen : s0
        return images.map((_, i) => {
          const half = adv[i] / 2
          s += reversed ? -half : half
          const pos = at(s)
          const t = tangent(s)
          if (reversed) Cartesian3.negate(t, t)
          s += reversed ? -half : half
          return { pos, axis: leftOf(pos, t) }
        })
      }
      const fwd = layout(false)
      const rev = layout(true)
      const billboards = images.map((img, i) =>
        this.collection.add({
          position: fwd[i].pos,
          image: img.canvas,
          sizeInMeters: true,
          width: img.w * toM,
          height: img.h * toM,
          alignedAxis: fwd[i].axis,
          eyeOffset: new Cartesian3(0, 0, -30),
          show: false,
        }),
      )
      const mid = at(s0 + textLen / 2)
      this.items.push({
        priority: lakeLine ? PRIORITY.lakeline : PRIORITY.river,
        minPx: 9,
        maxPx: 28,
        heightM: images[0].h * toM,
        w: textLen,
        position: mid,
        billboards,
        along: Cartesian3.normalize(Cartesian3.subtract(fwd[fwd.length - 1].pos, fwd[0].pos, new Cartesian3()), new Cartesian3()),
        flip: (r) => {
          const L = r ? rev : fwd
          billboards.forEach((b, i) => {
            b.position = L[i].pos
            b.alignedAxis = L[i].axis
          })
        },
      })
    }
  }

  // --- Decluttering ----------------------------------------------------------------------------

  private schedule() {
    if (this.pending) return
    this.pending = window.setTimeout(() => {
      this.pending = 0
      this.update()
    }, 90)
  }

  private update() {
    const { scene, camera } = this.viewer
    const canvas = scene.canvas
    const W = canvas.clientWidth
    const H = canvas.clientHeight
    const fovy = (camera.frustum as { fovy?: number }).fovy ?? CesiumMath.toRadians(60)
    const pxPerMAt1m = H / (2 * Math.tan(fovy / 2))
    const placed: [number, number, number, number][] = []
    const overlaps = (b: [number, number, number, number]) =>
      placed.some((p) => b[0] < p[2] && b[2] > p[0] && b[1] < p[3] && b[3] > p[1])
    const camPos = camera.positionWC
    const win = new Cartesian2()
    const tmp = new Cartesian3()

    for (const item of this.items) {
      let show = false
      const dist = Cartesian3.distance(camPos, item.position)
      // In front of the camera?
      const toItem = Cartesian3.subtract(item.position, camPos, tmp)
      const inFront = Cartesian3.dot(toItem, camera.directionWC) > 0
      const screen = inFront ? SceneTransforms.worldToWindowCoordinates(scene, item.position, win) : undefined
      if (screen && screen.x > -200 && screen.x < W + 200 && screen.y > -100 && screen.y < H + 100) {
        if (item.heightM) {
          // Printed-on-terrain label: shown while its text is a readable size.
          const px = (item.heightM * pxPerMAt1m) / dist
          if (px >= (item.minPx ?? 8) && px <= (item.maxPx ?? 60)) {
            // Keep it reading left to right.
            if (item.along && item.flip) {
              const ahead = Cartesian3.add(item.position, Cartesian3.multiplyByScalar(item.along, 50, new Cartesian3()), new Cartesian3())
              const s2 = SceneTransforms.worldToWindowCoordinates(scene, ahead)
              if (s2) {
                const rev = s2.x < screen.x
                if (rev !== !!item.reversed) {
                  item.reversed = rev
                  item.flip(rev)
                }
              }
            }
            // Box around the text as it lies on screen (it may run at any angle).
            const halfH = px / 2 + 4
            let box: [number, number, number, number]
            const halfLen = (item.w ?? 0) / 2
            const a = item.along
              ? SceneTransforms.worldToWindowCoordinates(scene, Cartesian3.add(item.position, Cartesian3.multiplyByScalar(item.along, -halfLen, new Cartesian3()), new Cartesian3()))
              : undefined
            const b = item.along
              ? SceneTransforms.worldToWindowCoordinates(scene, Cartesian3.add(item.position, Cartesian3.multiplyByScalar(item.along, halfLen, new Cartesian3()), new Cartesian3()))
              : undefined
            const flatLen = ((item.w ?? 0) * pxPerMAt1m) / dist
            // Text lying along a line that runs away from the camera gets squeezed on screen
            // (multi-glyph names stack into an unreadable column): hide it until the view turns.
            const squeezed = !!(a && b && item.billboards.length > 1 && Math.hypot(b.x - a.x, b.y - a.y) < flatLen * 0.6)
            if (a && b) box = [Math.min(a.x, b.x) - halfH, Math.min(a.y, b.y) - halfH, Math.max(a.x, b.x) + halfH, Math.max(a.y, b.y) + halfH]
            else box = [screen.x - flatLen / 2, screen.y - halfH, screen.x + flatLen / 2, screen.y + halfH]
            if (!squeezed && !overlaps(box)) {
              placed.push(box)
              show = true
            }
          }
        } else if (dist <= (item.maxDistance ?? 10_000)) {
          const w = item.w ?? 40
          const h = item.h ?? 16
          const box: [number, number, number, number] = item.centred
            ? [screen.x - w / 2, screen.y - h / 2, screen.x + w / 2, screen.y + h / 2]
            : [screen.x - w / 2, screen.y - h, screen.x + w / 2, screen.y]
          if (!overlaps(box)) {
            placed.push(box)
            show = true
          }
        }
      }
      for (const b of item.billboards) b.show = show
    }
    scene.requestRender()
  }

  destroy() {
    this.removeListener()
    if (this.pending) clearTimeout(this.pending)
    this.viewer.scene.primitives.remove(this.collection)
  }
}
