import { Cartesian2, Cartesian3, type Cesium3DTileset, type Viewer } from 'cesium'

/**
 * Speed meter (Shift+P) and a repeatable benchmark for tuning performance.
 *
 * The meter shows, per second: frames, average and worst frame interval, the CPU time of
 * Cesium's own render call, time spent on mouse handling, frames slower than 50 ms, and how
 * much is still loading. GPU time is not exposed by browsers, so "frame" minus "render CPU"
 * is roughly the GPU's share plus idle time.
 */
export class PerfMeter {
  private readonly el: HTMLDivElement
  private readonly body: HTMLPreElement
  private shown = false
  private frameStart = 0
  private lastEnd = 0
  // Per-second accumulators.
  private frames = 0
  private intervals: number[] = []
  private renderCpu = 0
  private inputMs = 0
  private slow = 0
  private totalSlow = 0
  private timer = 0

  private readonly viewer: Viewer
  private readonly tilesets: () => (Cesium3DTileset | undefined)[]
  private readonly benchmark: () => Promise<BenchmarkResult>

  constructor(viewer: Viewer, tilesets: () => (Cesium3DTileset | undefined)[], benchmark: () => Promise<BenchmarkResult>) {
    this.viewer = viewer
    this.tilesets = tilesets
    this.benchmark = benchmark
    const el = document.createElement('div')
    el.className = 'perf-meter'
    el.hidden = true
    const body = document.createElement('pre')
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.textContent = 'Run benchmark'
    btn.onclick = async () => {
      btn.disabled = true
      btn.textContent = 'Running…'
      const r = await this.benchmark()
      console.table(r)
      btn.textContent = 'Run benchmark'
      btn.disabled = false
      this.lastBenchmark = formatBenchmark(r)
    }
    el.append(body, btn)
    viewer.container.appendChild(el)
    this.el = el
    this.body = body

    const scene = viewer.scene
    scene.preUpdate.addEventListener(() => (this.frameStart = performance.now()))
    scene.postRender.addEventListener(() => {
      const now = performance.now()
      if (this.lastEnd) {
        const dt = now - this.lastEnd
        this.intervals.push(dt)
        if (dt > 50) {
          this.slow++
          this.totalSlow++
        }
      }
      this.lastEnd = now
      this.renderCpu += now - this.frameStart
      this.frames++
    })
    window.addEventListener('keydown', this.onKey)
  }

  private lastBenchmark = ''

  /** Mouse/input handling time, reported by the engine. */
  addInputTime(ms: number) {
    this.inputMs += ms
  }

  get visible() {
    return this.shown
  }

  setVisible(v: boolean) {
    this.shown = v
    this.el.hidden = !v
    clearInterval(this.timer)
    if (v) {
      this.reset()
      this.timer = window.setInterval(() => this.update(), 1000)
    }
  }

  destroy() {
    clearInterval(this.timer)
    window.removeEventListener('keydown', this.onKey)
    this.el.remove()
  }

  private onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
    if (e.shiftKey && (e.key === 'P' || e.key === 'p')) this.setVisible(!this.shown)
  }

  private reset() {
    this.frames = 0
    this.intervals = []
    this.renderCpu = 0
    this.inputMs = 0
    this.slow = 0
  }

  private update() {
    const n = Math.max(this.frames, 1)
    const sorted = [...this.intervals].sort((a, b) => a - b)
    const avg = sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : 0
    const worst = sorted.length ? sorted[sorted.length - 1] : 0
    const surface = (this.viewer.scene.globe as unknown as { _surface?: Record<string, unknown[]> })._surface
    const terrainQueue = surface
      ? (surface._tileLoadQueueHigh?.length ?? 0) + (surface._tileLoadQueueMedium?.length ?? 0) + (surface._tileLoadQueueLow?.length ?? 0)
      : 0
    let tilesPending = 0
    for (const ts of this.tilesets()) {
      // statistics is internal in Cesium's type definitions.
      const st = (ts as unknown as { statistics?: { numberOfPendingRequests: number; numberOfTilesProcessing: number } } | undefined)?.statistics
      if (ts?.show && st) tilesPending += st.numberOfPendingRequests + st.numberOfTilesProcessing
    }
    const f = (v: number) => v.toFixed(1).padStart(6)
    this.body.textContent = [
      `fps          ${String(this.frames).padStart(6)}`,
      `frame avg    ${f(avg)} ms`,
      `frame worst  ${f(worst)} ms`,
      `render CPU   ${f(this.renderCpu / n)} ms`,
      `mouse        ${f(this.inputMs / n)} ms/frame`,
      `slow (>50ms) ${String(this.slow).padStart(6)}  (total ${this.totalSlow})`,
      `loading      terrain ${terrainQueue}, 3D ${tilesPending}`,
      this.lastBenchmark,
    ]
      .filter(Boolean)
      .join('\n')
    this.reset()
  }
}

export interface BenchmarkResult {
  /** Median and 90th-percentile CPU time of one render while flying (ms). */
  renderCpuP50: number
  renderCpuP90: number
  /** Median and 90th-percentile time of one render including the GPU finishing it (ms). */
  frameP50: number
  frameP90: number
  /** The slowest single frame (ms): stalls from loading or shader compiles. */
  worstFrame: number
  /** Mouse handling per mouse move, as the app does it (ms, median). */
  mouseP50: number
  steps: number
}

function formatBenchmark(r: BenchmarkResult) {
  return [
    '— benchmark —',
    `render CPU   p50 ${r.renderCpuP50} / p90 ${r.renderCpuP90} ms`,
    `frame total  p50 ${r.frameP50} / p90 ${r.frameP90} ms`,
    `worst frame  ${r.worstFrame} ms`,
    `mouse move   p50 ${r.mouseP50} ms`,
  ].join('\n')
}

/** The benchmark flight: Grindelwald → First → Eiger → Lauterbrunnen (lon, lat, height m). */
const PATH: [number, number, number][] = [
  [8.035, 46.6245, 1800],
  [8.07, 46.66, 3200],
  [8.02, 46.6, 3500],
  [7.96, 46.58, 3000],
  [7.91, 46.56, 2600],
]

const percentile = (values: number[], p: number) => {
  const s = [...values].sort((a, b) => a - b)
  return +s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(1)
}

/**
 * Flies the benchmark path in fixed steps and times each frame with a forced render. This does
 * not depend on the browser's frame rate (which drops for hidden or unfocused windows), so runs
 * are comparable. `mouse` is called at each step with a screen position, to time mouse handling.
 */
export async function runBenchmark(viewer: Viewer, mouse: (pos: Cartesian2) => void, steps = 150): Promise<BenchmarkResult> {
  const scene = viewer.scene
  const gl = (scene as unknown as { context: { _gl: WebGL2RenderingContext } }).context._gl
  const px = new Uint8Array(4)
  const cam = viewer.camera
  const saved = { position: cam.position.clone(), heading: cam.heading, pitch: cam.pitch, roll: cam.roll }
  const cpu: number[] = []
  const total: number[] = []
  const mouseMs: number[] = []
  const canvas = scene.canvas
  for (let s = 0; s < steps; s++) {
    const f = s / (steps - 1)
    const k = f * (PATH.length - 1)
    const i = Math.min(PATH.length - 2, Math.floor(k))
    const u = k - i
    const a = PATH[i]
    const b = PATH[i + 1]
    cam.setView({
      destination: Cartesian3.fromDegrees(a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u),
      orientation: { heading: 0.5 + f * 2, pitch: -0.35, roll: 0 },
    })
    const t0 = performance.now()
    scene.render()
    const t1 = performance.now()
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
    const t2 = performance.now()
    cpu.push(t1 - t0)
    total.push(t2 - t0)
    const m0 = performance.now()
    mouse(new Cartesian2(canvas.clientWidth * (0.3 + 0.4 * ((s * 7) % 10) / 10), canvas.clientHeight * 0.6))
    mouseMs.push(performance.now() - m0)
    // Let the browser breathe (tile requests, workers) between frames.
    await new Promise((r) => setTimeout(r, 16))
  }
  cam.setView({
    destination: saved.position,
    orientation: { heading: saved.heading, pitch: saved.pitch, roll: saved.roll },
  })
  return {
    renderCpuP50: percentile(cpu, 0.5),
    renderCpuP90: percentile(cpu, 0.9),
    frameP50: percentile(total, 0.5),
    frameP90: percentile(total, 0.9),
    worstFrame: Math.round(Math.max(...total)),
    mouseP50: percentile(mouseMs, 0.5),
    steps,
  }
}
