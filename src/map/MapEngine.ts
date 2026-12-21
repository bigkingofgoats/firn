import {
  RequestScheduler,
  BoundingSphere,
  Cartesian2,
  Cartesian3,
  Cartographic,
  CesiumTerrainProvider,
  Cesium3DTileset,
  CustomShader,
  Color,
  ConstantPositionProperty,
  ConstantProperty,
  Entity,
  Credit,
  Ellipsoid,
  HeadingPitchRange,
  HeightReference,
  ImageryLayer,
  JulianDate,
  Math as CesiumMath,
  Rectangle,
  sampleTerrainMostDetailed,
  type TerrainProvider,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  ShadowMode,
  SunLight,
  DirectionalLight,
  Matrix4,
  Model,
  ClippingPolygon,
  ClippingPolygonCollection,
  Axis,
  Transforms,
  UrlTemplateImageryProvider,
  Viewer,
  WebMercatorTilingScheme,
  Material,
  UniformType,
} from 'cesium'
import { LiftLayer } from './LiftLayer'
import { RouteLayer } from './RouteLayer'
import type { Route } from '../routes/model'
import type { LiftInfo } from './lifts'
import { measurePoint, slopeClass, type PointMeasure } from './slope'
import { aspectFabric } from './aspectMaterial'
import { TerrainShading } from './terrainMaterial'
import { criticalFabric } from './criticalMaterial'
import { ConditionsLayer } from './ConditionsLayer'
import { LabelLayer } from './LabelLayer'
import { PerfMeter, runBenchmark, type BenchmarkResult } from './perf'
import { createDetailedBuildingShader } from './buildingShader'
import { createTreeShader } from './treeShader'
import { SURROUND_NAVY, SURROUND_RECT, surroundVeil } from './surround'
import type { RegionBulletin } from '../conditions/bulletin'
import { CAMERA_MARGIN, CAMERA_MAX_HEIGHT, HOME_VIEW, REGION, type Place } from '../config/region'


const TERRAIN_URL = 'https://3d.geo.admin.ch/ch.swisstopo.terrain.3d/v1/'
const QUALITY: Record<Quality, { msaa: number; terrain: number; buildings: number; trees: number; liftRange: number; liveTerrain: number; shadowSize: number; softShadows: boolean }> = {
  // trees: screen-space error of the tree tiles; 16 shows them within ~1.5 km, 44 within ~500 m.
  high: { msaa: 4, terrain: 1.5, buildings: 8, trees: 16, liftRange: 1, liveTerrain: 2000, shadowSize: 4096, softShadows: true },
  low: { msaa: 1, terrain: 2.5, buildings: 16, trees: 44, liftRange: 0.5, liveTerrain: 0, shadowSize: 2048, softShadows: false },
}

/**
 * Cesium re-renders a light probe for each tileset whenever the camera has moved about a
 * kilometre (a 25–70 ms frame). The buildings draw their own light and the trees look the same
 * without it, so it is off.
 */
const NO_LIGHT_PROBE = { enabled: false }
/** The camera is pushed back up when it gets closer to the ground than this (m)… */
const MIN_CLEARANCE = 8
/** …to this height above it. */
const SAFE_CLEARANCE = 35

/** The Terminal model's versions: detailed (near) and light (far), each in summer and winter. */
type TerminalVariant = 'summer' | 'winter' | 'far-summer' | 'far-winter'
const TERMINAL_FILES: Record<TerminalVariant, string> = {
  summer: 'terminal.glb',
  winter: 'terminal-winter.glb',
  'far-summer': 'terminal-far.glb',
  'far-winter': 'terminal-far-winter.glb',
}

/** Per-frame time (ms) for preparing loaded terrain and map tiles: while moving, and when still. */
const LOAD_SLICE_MOVING = 3
const LOAD_SLICE_STILL = 14

/** Engine methods that only read or schedule, so calling them needs no new frame. */
const NO_REDRAW = new Set(['destroy', 'boundingSphere', 'routeForEntity', 'infoForEntity', 'benchmark', 'qualitySetting', 'groundHeight', 'pickCentre', 'scheduleReadout', 'scheduleHover', 'timedInput', 'pointerWork', 'updateReadout'])

/** Mouse handling rate limits (ms): elevation readout and hover on lifts and routes. */
const READOUT_INTERVAL = 66
const HOVER_INTERVAL = 100

/** Our own detailed buildings (scripts/buildings/build-tiles.mjs, swissBUILDINGS3D 3.0) inside the app region. */
const DETAILED_BUILDINGS_URL = import.meta.env.BASE_URL + 'tiles/buildings/tileset.json'
const wmts = (layer: string, ext: 'jpeg' | 'png') =>
  `https://wmts.geo.admin.ch/1.0.0/${layer}/default/current/3857/{z}/{x}/{y}.${ext}`

// Extent of swisstopo's tiles (Switzerland plus a margin), so no requests go out for the rest of the globe.
const SWISS_EXTENT = Rectangle.fromDegrees(5.6, 45.6, 10.7, 47.9)

export type Quality = 'low' | 'high'

/** Low for phones and small machines, High otherwise; the user's choice is remembered. */
export function initialQuality(): Quality {
  const saved = localStorage.getItem('firn.quality')
  if (saved === 'low' || saved === 'high') return saved
  const nav = navigator as Navigator & { deviceMemory?: number }
  const small = matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 4
  return small ? 'low' : 'high'
}

export type BaseMap = 'relief' | 'aerial' | 'winter' | 'summer'
export type Season = 'winter' | 'summer'

// Our own relief map tiles (scripts/relief/tiles.mjs, RES=0.5), z8–17 over the app region.
// The extent follows the z17 tile edges, so no finest tile is requested that was never rendered.
const RELIEF_MAX_Z = 17
function reliefExtent() {
  const n = 2 ** RELIEF_MAX_Z
  const x0 = Math.floor(((REGION.west + 180) / 360) * n)
  const x1 = Math.floor(((REGION.east + 180) / 360) * n) + 1
  const y = (lat: number) => {
    const r = (lat * Math.PI) / 180
    return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n
  }
  const y0 = Math.floor(y(REGION.north))
  const y1 = Math.floor(y(REGION.south)) + 1
  const lat = (t: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * t) / n))) * 180) / Math.PI
  return Rectangle.fromDegrees((x0 / n) * 360 - 180, lat(y1), (x1 / n) * 360 - 180, lat(y0))
}

function reliefLayer(season: Season) {
  return new UrlTemplateImageryProvider({
    url: `${import.meta.env.BASE_URL}tiles/relief-${season}/{z}/{x}/{y}.webp`,
    tilingScheme: new WebMercatorTilingScheme(),
    rectangle: reliefExtent(),
    minimumLevel: 8,
    maximumLevel: RELIEF_MAX_Z,
    credit: SWISSTOPO_CREDIT,
  })
}

/**
 * The sharp village level (scripts/relief/village.mjs): z18–19 tiles over built-up areas only. The
 * tiles that exist are listed in /data/village-tiles.json; for any other tile the layer returns a
 * transparent image, so the relief below shows through without a failed request.
 */
const VILLAGE_MIN_Z = 18
const VILLAGE_MAX_Z = 19
let villageTiles: Set<string> | undefined
let villageTilesLoading: Promise<void> | undefined
function villageLayer(season: Season) {
  villageTilesLoading ??= fetch(import.meta.env.BASE_URL + 'data/village-tiles.json')
    .then((r) => r.json() as Promise<Record<string, [number, number][]>>)
    .then((j) => {
      villageTiles = new Set(Object.entries(j).flatMap(([z, list]) => list.map(([x, y]) => `${z}/${x}/${y}`)))
    })
    .catch(() => {
      villageTiles = new Set()
    })
  const provider = new UrlTemplateImageryProvider({
    url: `${import.meta.env.BASE_URL}tiles/village-${season}/{z}/{x}/{y}.webp`,
    tilingScheme: new WebMercatorTilingScheme(),
    rectangle: reliefExtent(),
    // A low minimum: with 18, Cesium would build millions of placeholder tiles for coarse views.
    minimumLevel: 12,
    maximumLevel: VILLAGE_MAX_Z,
    credit: SWISSTOPO_CREDIT,
  })
  const blank = document.createElement('canvas')
  blank.width = blank.height = 1
  const request = provider.requestImage.bind(provider)
  // Returning undefined means "busy, ask again later" to Cesium: used until the list has loaded,
  // and passed on when the browser's request queue is full.
  provider.requestImage = (x, y, level, req) => {
    if (level < VILLAGE_MIN_Z) return Promise.resolve(blank)
    if (!villageTiles) return undefined
    return villageTiles.has(`${level}/${x}/${y}`) ? request(x, y, level, req) : Promise.resolve(blank)
  }
  return provider
}

export interface PointerInfo {
  lat: number
  lon: number
  /** Metres above sea level (LN02). */
  elevation: number
}

export interface CameraInfo {
  headingDeg: number
  pitchDeg: number
  altitude: number
}

const SWISSTOPO_CREDIT = new Credit('© swisstopo', true)

function swissLayer(url: string, maximumLevel: number) {
  return new UrlTemplateImageryProvider({
    url,
    tilingScheme: new WebMercatorTilingScheme(),
    rectangle: SWISS_EXTENT,
    minimumLevel: 6,
    maximumLevel,
    credit: SWISSTOPO_CREDIT,
  })
}

export class MapEngine {
  readonly viewer: Viewer
  private baseLayers: Record<Exclude<BaseMap, 'relief'>, ImageryLayer>
  private relief: Record<Season, ImageryLayer>
  private village: Record<Season, ImageryLayer>
  /** Hillshade around the relief map, under a navy veil that deepens with distance. */
  private reliefSurround: ImageryLayer
  private reliefVeil: ImageryLayer
  private base: BaseMap = 'relief'
  private season: Season = 'winter'
  private sunOn = false
  private topoOverlay: ImageryLayer
  private slopeOverlay: ImageryLayer
  private pointMarker?: Entity
  private measureSeq = 0
  private readonly labels: LabelLayer
  private detailedBuildings?: Cesium3DTileset
  /** The hand-built Grindelwald Terminal (scripts/terminal), in place of its tiled building: a summer and a snowy-roof version. */
  private terminal: Partial<Record<TerminalVariant, Model>> = {}
  /** Where the Terminal stands (for the near/far switch) and whether the camera is close. */
  private terminalAt?: Cartesian3
  private terminalNear = false
  /**
   * The river at the Terminal moves: small waves drift downstream (west) and light streaks flow
   * through the white water. Only the water material is touched: it is the one with roughness 0.137
   * (scripts/terminal/build-model.mjs). Strongest close up, gone by 600 m so it never shimmers.
   */
  private waterShader = new CustomShader({
    uniforms: { u_waterTime: { type: UniformType.FLOAT, value: 0 } },
    fragmentShaderText: /* glsl */ `
      float fw_hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float fw_noise(vec2 p) {
        vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
        return mix(mix(fw_hash(i), fw_hash(i + vec2(1.0, 0.0)), u.x), mix(fw_hash(i + vec2(0.0, 1.0)), fw_hash(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      // Wave height (m) at a point m metres along / across the river, at time t.
      float fw_waves(vec2 m, float t) {
        return 0.05 * fw_noise(vec2(m.x + t * 2.6, m.y) * vec2(0.8, 2.0))
             + 0.025 * fw_noise(vec2(m.x + t * 1.9, m.y + 3.7) * vec2(2.1, 4.4))
             + 0.012 * fw_noise(vec2(m.x + t * 3.3, m.y - 5.1) * vec2(5.3, 8.2));
      }
      void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
        if (abs(material.roughness - 0.137) > 0.004) return;
        vec2 uv = fsInput.attributes.texCoord_0;
        vec3 pos = fsInput.attributes.positionEC;
        // Tangent frame from screen derivatives: T along the river (u), B across it (v).
        vec3 dpx = dFdx(pos), dpy = dFdy(pos);
        vec2 dux = dFdx(uv), duy = dFdy(uv);
        float det = dux.x * duy.y - dux.y * duy.x;
        if (abs(det) < 1e-12) return;
        vec3 T = normalize((dpx * duy.y - dpy * dux.y) / det);
        vec3 B = normalize((dpy * dux.x - dpx * duy.x) / det);
        vec3 N = normalize(material.normalEC);
        float fade = 1.0 - smoothstep(150.0, 600.0, length(pos));
        if (fade <= 0.0) return;
        vec2 m = vec2(uv.x * 532.0, uv.y * 14.0);
        float t = u_waterTime;
        float h = fw_waves(m, t);
        float gx = (fw_waves(m + vec2(0.08, 0.0), t) - h) / 0.08;
        float gy = (fw_waves(m + vec2(0.0, 0.08), t) - h) / 0.08;
        material.normalEC = normalize(N - (gx * T + gy * B) * 1.6 * fade);
        // Streaks drifting through the white water (the texture's bright parts).
        float foam = smoothstep(0.62, 0.85, dot(material.diffuse, vec3(0.33)));
        float streak = fw_noise(vec2(m.x + t * 2.8, m.y * 3.0) * vec2(0.6, 1.0)) * 0.6 + fw_noise(vec2(m.x + t * 3.6, m.y * 6.0) * vec2(1.7, 1.0)) * 0.4;
        material.diffuse *= mix(1.0, 0.86 + 0.24 * streak, foam * fade);
      }
    `,
  })
  private terminalLoading = new Set<string>()
  private terminalSnowy = true
  private terminalClip?: ClippingPolygonCollection
  private detailedShaders = new Map<string, CustomShader>()
  private buildingsOn = true
  private trees?: Cesium3DTileset
  private readonly treeShader = createTreeShader(true)
  private treesOn = true
  private terrainShade = new TerrainShading()
  private cliffsOn = true
  private cliffUniforms?: Record<string, unknown>
  private globeSerial = 0
  private quality: Quality = initialQuality()
  private handler: ScreenSpaceEventHandler
  private destroyed = false

  onPointer?: (info: PointerInfo | null) => void
  /** Lift under the mouse, with its screen position for a tooltip. */
  onLiftHover?: (hover: { lift: LiftInfo; x: number; y: number } | null) => void
  onLiftSelect?: (lift: LiftInfo | null) => void
  /** A measured point (null when cleared); `pending` while the terrain is being sampled. */
  onPointSelect?: (point: (PointMeasure & { pending?: boolean }) | null) => void
  onLiftsLoaded?: (count: number) => void
  readonly lifts: LiftLayer
  readonly routes: RouteLayer
  readonly conditions: ConditionsLayer
  // Terrain colouring on the globe: the critical-slopes view wins over the aspect view.
  private aspectMin: number | null = null
  private critical: RegionBulletin[] | null = null
  /** swisstopo terrain, once loaded (sampling before that would read the flat globe). */
  readonly terrainReady: Promise<TerrainProvider>
  /** Route line under the mouse (outside editing). */
  onRouteHover?: (hover: { route: Route; x: number; y: number } | null) => void
  onRouteClick?: (route: Route) => void
  private hoveredLift: string | null = null
  private selectedLift: string | null = null
  onCamera?: (info: CameraInfo) => void

  constructor(container: HTMLElement) {
    // More map files in flight at once (Cesium allows 18 per server, 50 in all). swisstopo's and
    // GitHub's servers handle many parallel requests: a new view loaded ~25% faster in tests.
    RequestScheduler.maximumRequestsPerServer = 48
    RequestScheduler.maximumRequests = 120
    this.viewer = new Viewer(container, {
      showRenderLoopErrors: false,
      baseLayer: false,
      animation: false,
      timeline: false,
      baseLayerPicker: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      fullscreenButton: false,
      infoBox: false,
      selectionIndicator: false,
      shouldAnimate: false,
      msaaSamples: 4,
    })

    const { scene } = this.viewer
    const globe = scene.globe

    // Look: dark globe outside Switzerland, lighting from the sun, soft haze.
    globe.baseColor = Color.fromCssColorString(SURROUND_NAVY)
    globe.enableLighting = true
    // A little brighter than Cesium's default sun so winter-morning light stays readable.
    scene.light = this.sunLight
    // Ambient floor for slopes facing away from the sun, so shaded valleys keep detail.
    globe.vertexShadowDarkness = 0.5
    globe.lambertDiffuseMultiplier = 0.8
    globe.dynamicAtmosphereLighting = true
    globe.dynamicAtmosphereLightingFromSun = true
    globe.depthTestAgainstTerrain = true
    globe.maximumScreenSpaceError = 1.5 // sharper terrain than the default 2
    globe.tileCacheSize = 1000 // keep more terrain in memory: less reloading when panning back
    globe.loadingDescendantLimit = 40
    globe.preloadSiblings = true
    // How long per frame Cesium may spend turning downloaded terrain and map tiles into graphics
    // data (default 5 ms). Little while the camera moves, so moving stays smooth; more while it
    // is still, so the view sharpens faster.
    const surface = (globe as unknown as { _surface: { _loadQueueTimeSlice: number } })._surface
    const setSlice = (ms: number) => (surface._loadQueueTimeSlice = ms)
    setSlice(LOAD_SLICE_STILL)
    this.viewer.camera.moveStart.addEventListener(() => setSlice(LOAD_SLICE_MOVING))
    this.viewer.camera.moveEnd.addEventListener(() => setSlice(LOAD_SLICE_STILL))
    scene.fog.enabled = true
    scene.fog.density = 1.2e-4
    scene.highDynamicRange = false
    if (scene.skyAtmosphere) scene.skyAtmosphere.show = true
    scene.backgroundColor = Color.fromCssColorString(SURROUND_NAVY)

    // Shadows from the terrain itself (mountains cast shade on the slopes).
    this.viewer.shadows = true
    this.viewer.terrainShadows = ShadowMode.ENABLED
    const sm = this.viewer.shadowMap
    sm.softShadows = true
    sm.size = 4096
    sm.maximumDistance = 25_000
    sm.darkness = 0.62

    // Imagery: our relief map (default), aerial photos, winter map, summer map, plus a topo
    // overlay for the aerial view.
    const layers = this.viewer.imageryLayers
    this.reliefSurround = layers.addImageryProvider(
      new UrlTemplateImageryProvider({
        url: wmts('ch.swisstopo.swissalti3d-reliefschattierung', 'png'),
        tilingScheme: new WebMercatorTilingScheme(),
        rectangle: SURROUND_RECT,
        minimumLevel: 6,
        maximumLevel: 16,
        credit: SWISSTOPO_CREDIT,
      }),
    )
    this.reliefSurround.brightness = 0.62
    this.reliefSurround.contrast = 1.15
    this.reliefVeil = layers.addImageryProvider(surroundVeil())
    this.relief = {
      winter: layers.addImageryProvider(reliefLayer('winter')),
      summer: layers.addImageryProvider(reliefLayer('summer')),
    }
    // Only attached to fine terrain tiles: coarser views never touch this layer.
    const addVillage = (season: Season) => {
      const layer = new ImageryLayer(villageLayer(season), { minimumTerrainLevel: 15 })
      layers.add(layer)
      return layer
    }
    this.village = { winter: addVillage('winter'), summer: addVillage('summer') }
    this.baseLayers = {
      aerial: layers.addImageryProvider(swissLayer(wmts('ch.swisstopo.swissimage', 'jpeg'), 20)),
      winter: layers.addImageryProvider(swissLayer(wmts('ch.swisstopo.pixelkarte-farbe-winter', 'jpeg'), 19)),
      summer: layers.addImageryProvider(swissLayer(wmts('ch.swisstopo.pixelkarte-farbe', 'jpeg'), 19)),
    }
    this.topoOverlay = layers.addImageryProvider(swissLayer(wmts('ch.swisstopo.pixelkarte-farbe-winter', 'jpeg'), 19))
    this.topoOverlay.alpha = 0
    this.topoOverlay.show = false
    // SLF / swisstopo slope classes over 30°, on top of whichever base map is shown.
    this.slopeOverlay = layers.addImageryProvider(
      swissLayer(wmts('ch.swisstopo.hangneigung-ueber_30', 'png'), 17),
    )
    this.slopeOverlay.alpha = 0.65
    this.slopeOverlay.show = false
    this.setBaseMap('relief')
    this.setShadows(false)

    // Camera behaviour.
    const ctrl = scene.screenSpaceCameraController
    ctrl.minimumZoomDistance = 40
    ctrl.maximumZoomDistance = CAMERA_MAX_HEIGHT
    ctrl.enableCollisionDetection = true
    scene.preRender.addEventListener(this.keepCameraInRegion)
    scene.preRender.addEventListener(this.syncCliffs)
    this.viewer.camera.percentageChanged = 0.001
    this.viewer.camera.changed.addEventListener(this.emitCamera)
    this.viewer.camera.changed.addEventListener(this.checkTerminalDistance)

    // Hide Cesium's own credit box; we show our own attribution.
    ;(this.viewer.cesiumWidget.creditContainer as HTMLElement).style.display = 'none'

    this.handler = new ScreenSpaceEventHandler(scene.canvas)
    this.handler.setInputAction(this.handleMouseMove, ScreenSpaceEventType.MOUSE_MOVE)
    this.handler.setInputAction(this.handleClick, ScreenSpaceEventType.LEFT_CLICK)
    this.viewer.camera.moveStart.addEventListener(this.onCameraMoveStart)
    this.viewer.camera.moveEnd.addEventListener(this.onCameraMoveEnd)
    scene.canvas.addEventListener('pointerdown', this.onPointerDown)
    window.addEventListener('pointerup', this.onPointerUp)
    window.addEventListener('pointercancel', this.onPointerUp)
    const stopWarm = scene.globe.tileLoadProgressEvent.addEventListener((pending: number) => {
      if (pending !== 0) return
      stopWarm()
      this.warmUpPicking()
    })

    this.lifts = new LiftLayer(this.viewer)
    this.routes = new RouteLayer(this.viewer)

    // A failed tile or worker download can stop Cesium's render loop; restart it instead of freezing.
    let restarts = 0
    this.viewer.scene.renderError.addEventListener((_scene, err) => {
      console.warn('Render error, restarting', err)
      if (restarts++ < 5) setTimeout(() => !this.destroyed && (this.viewer.useDefaultRenderLoop = true), 1000)
    })
    this.conditions = new ConditionsLayer(this.viewer)
    this.handler.setInputAction(this.handleDown, ScreenSpaceEventType.LEFT_DOWN)
    this.handler.setInputAction(this.handleUp, ScreenSpaceEventType.LEFT_UP)
    this.handler.setInputAction(this.handleRightClick, ScreenSpaceEventType.RIGHT_CLICK)

    this.labels = new LabelLayer(this.viewer)
    this.renderOnDemand()
    this.perf = new PerfMeter(this.viewer, () => [this.detailedBuildings, this.trees], () => this.benchmark())
    this.setQuality(this.quality)
    this.setSunTime(defaultSunTime())
    this.goHome(0)
    this.terrainReady = CesiumTerrainProvider.fromUrl(TERRAIN_URL, {
      requestVertexNormals: true,
      credit: SWISSTOPO_CREDIT,
    })
    void this.loadTerrain()
    void this.loadBuildings()
    void this.loadTrees()
  }

  /**
   * Download ahead: once the first view has loaded, the map-file cache (public/sw.js) quietly
   * fetches the relief map (zoom 8–15) and swisstopo's terrain (levels 8–14) for the whole region,
   * about 35 MB once, so later views anywhere in the region load from this device. Skipped when
   * the browser asks to save data, or without the cache.
   */
  private scheduleDownloadAhead(terrain: object) {
    const sw = navigator.serviceWorker
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    if (!sw || conn?.saveData) return
    let started = false
    const stop = this.viewer.scene.globe.tileLoadProgressEvent.addEventListener((pending: number) => {
      if (pending > 0 || started) return
      started = true
      stop()
      window.setTimeout(async () => {
        const reg = await sw.ready
        const target = sw.controller ?? reg.active
        if (!target || this.destroyed) return
        sw.addEventListener('message', (e) => {
          if (e.data?.type === 'prefetch-progress' && e.data.done === e.data.total) console.info(`Map saved for faster loading (${e.data.total} files)`)
        })
        target.postMessage({ type: 'prefetch', urls: this.downloadAheadUrls(terrain) })
      }, 4000)
    })
  }

  private downloadAheadUrls(terrain: object): string[] {
    const R = REGION
    const urls: string[] = []
    const base = new URL(import.meta.env.BASE_URL, location.href).href
    const lonX = (lon: number, z: number) => Math.floor(((lon + 180) / 360) * 2 ** z)
    const latY = (lat: number, z: number) => {
      const r = CesiumMath.toRadians(lat)
      return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z)
    }
    // Coarse levels first, so the overview is complete early.
    for (let z = 8; z <= 15; z++)
      for (let x = lonX(R.west, z); x <= lonX(R.east, z); x++)
        for (let y = latY(R.north, z); y <= latY(R.south, z); y++) urls.push(`${base}tiles/relief-${this.season}/${z}/${x}/${y}.webp`)
    // swisstopo terrain: geographic tiles, rows counted from the south (TMS).
    const layer = (terrain as unknown as { _layers?: { version?: string; tileUrlTemplates?: string[] }[] })._layers?.[0]
    const template = layer?.tileUrlTemplates?.[0]
    if (layer?.version && template) {
      for (let L = 8; L <= 14; L++) {
        const w = 180 / 2 ** L
        for (let x = Math.floor((R.west + 180) / w); x <= Math.floor((R.east + 180) / w); x++)
          for (let y = Math.floor((R.south + 90) / w); y <= Math.floor((R.north + 90) / w); y++)
            urls.push(TERRAIN_URL + template.replace('{z}', String(L)).replace('{x}', String(x)).replace('{y}', String(y)).replace('{version}', layer.version))
      }
    }
    return urls
  }

  private async loadTerrain() {
    const terrain = await this.terrainReady
    if (this.destroyed) return
    this.viewer.terrainProvider = terrain
    this.scheduleDownloadAhead(terrain)
    this.labels.load(terrain).catch((err) => console.warn('Map names unavailable', err))
    try {
      await this.lifts.load(terrain)
      if (!this.destroyed) this.onLiftsLoaded?.(this.lifts.count)
    } catch (err) {
      console.warn('Lifts unavailable', err)
    }
  }

  private async loadBuildings() {
    try {
      const detailed = await Cesium3DTileset.fromUrl(DETAILED_BUILDINGS_URL, {
        maximumScreenSpaceError: 8,
        shadows: ShadowMode.ENABLED,
        environmentMapOptions: NO_LIGHT_PROBE,
      })
      if (this.destroyed) return
      detailed.maximumScreenSpaceError = QUALITY[this.quality].buildings
      detailed.show = this.buildingsOn
      this.detailedBuildings = detailed
      // Buildings bring their own shaders: compile their picking versions once they show.
      detailed.initialTilesLoaded.addEventListener(this.warmUpPicking)
      this.viewer.scene.primitives.add(detailed)
      this.applyBuildingLook()
    } catch (err) {
      console.warn('3D buildings unavailable', err)
    }
    this.syncTerminal()
  }

  /** The Grindelwald Terminal and its parking garage, modelled from photos and swisstopo data. */
  private async loadTerminal(variant: TerminalVariant) {
    if (this.terminal[variant] || this.terminalLoading.has(variant)) return
    this.terminalLoading.add(variant)
    try {
      const base = import.meta.env.BASE_URL + 'models/terminal/'
      const place = (await (await fetch(base + 'terminal.json')).json()) as {
        lon: number; lat: number; height: number; clip?: [number, number][][]; holeRects?: [number, number][][]
        riverQuads?: [number, number][][]
      }
      // The live terrain shader cuts its own hole (Cesium's clipping does not combine with it).
      if (place.holeRects && !this.terrainShade.holes.length) {
        this.terrainShade.holes = place.holeRects
        this.terrainShade.riverHoles = place.riverQuads ?? []
        this.applyGlobeMaterial()
      }
      // The terrain is cut out under the Terminal so it cannot show through its floors.
      if (place.clip && !this.terminalClip) {
        this.terminalClip = new ClippingPolygonCollection({
          polygons: place.clip.map((r) => new ClippingPolygon({ positions: Cartesian3.fromDegreesArray(r.flat()) })),
        })
        this.viewer.scene.globe.clippingPolygons = this.terminalClip
      }
      const model = await Model.fromGltfAsync({
        url: base + TERMINAL_FILES[variant],
        modelMatrix: Transforms.eastNorthUpToFixedFrame(Cartesian3.fromDegrees(place.lon, place.lat, place.height)),
        // Positions are east, up, −north (Y-up): only the Y-up → Z-up turn, no forward-axis turn.
        forwardAxis: Axis.X,
        shadows: ShadowMode.ENABLED,
        environmentMapOptions: NO_LIGHT_PROBE,
        customShader: this.waterShader,
      })
      if (this.destroyed) return
      model.readyEvent.addEventListener(() => this.syncTerminal())
      this.terminal[variant] = model
      if (!this.terminalAt) {
        this.terminalAt = Cartesian3.fromDegrees(place.lon, place.lat, place.height)
        this.checkTerminalDistance()
      }
      this.viewer.scene.primitives.add(model)
      this.syncTerminal()
    } catch (err) {
      console.warn('Terminal model unavailable', err)
    } finally {
      this.terminalLoading.delete(variant)
    }
  }

  /**
   * Shows the Terminal version for the season and camera distance: the detailed model within about
   * 2 km, a light shell (no interior or small detail) further out. Each loads the first time it is
   * wanted; until then the other one, if loaded, stands in.
   */
  private syncTerminal() {
    const season = this.terminalSnowy ? 'winter' : 'summer'
    const want: TerminalVariant = this.terminalNear ? season : `far-${season}`
    const alt: TerminalVariant = this.terminalNear ? `far-${season}` : season
    const isReady = (k: TerminalVariant) => !!this.terminal[k]?.ready
    // A model that is ready to draw comes first, so switching near/far never leaves a gap.
    const shown = isReady(want) ? want : isReady(alt) ? alt : this.terminal[want] ? want : this.terminal[alt] ? alt : undefined
    for (const [k, m] of Object.entries(this.terminal)) if (m) m.show = this.buildingsOn && k === shown
    // Cesium's own clipping (other base maps) clashes with the live terrain material's textures.
    if (this.terminalClip) this.terminalClip.enabled = this.buildingsOn && !this.cliffUniforms
    // Cut the ground only once the model that fills the cut is drawn (it loads its textures first).
    const ready = shown !== undefined && this.terminal[shown]!.ready
    this.terrainShade.holeOn = this.buildingsOn && shown === season && ready
    this.terrainShade.riverOn = this.buildingsOn && ready
    this.syncCliffs()
    if (!this.terminal[want]) void this.loadTerminal(want)
    this.viewer.scene.requestRender()
  }

  /** The river by the Terminal is close enough to see it move (the detailed model is showing). */
  private get waterMoving() {
    return this.terminalNear && this.buildingsOn && !!this.terminal[this.terminalSnowy ? 'winter' : 'summer']?.show
  }

  /** Near/far switch for the Terminal, with a margin so it does not flip back and forth. */
  private checkTerminalDistance = () => {
    if (!this.terminalAt) return
    const d = Cartesian3.distance(this.viewer.camera.positionWC, this.terminalAt)
    const near = this.terminalNear ? d < 2300 : d < 1900
    if (near !== this.terminalNear) {
      this.terminalNear = near
      this.syncTerminal()
    }
  }


  // --- Public controls -----------------------------------------------------

  setBaseMap(base: BaseMap) {
    this.base = base
    for (const [key, layer] of Object.entries(this.baseLayers)) layer.show = key === base
    this.reliefSurround.show = base === 'relief'
    this.reliefVeil.show = base === 'relief'
    for (const [key, layer] of Object.entries(this.relief)) layer.show = base === 'relief' && key === this.season
    for (const [key, layer] of Object.entries(this.village)) layer.show = base === 'relief' && key === this.season
    this.topoOverlay.show = base === 'aerial' && this.topoOverlay.alpha > 0
    this.applyLighting()
  }

  /** Winter or summer colours for the relief map. */
  setSeason(season: Season) {
    this.season = season
    this.setBaseMap(this.base)
  }

  /**
   * The relief map has its light painted in (from the north-west, like a printed map), so the
   * globe's sun shading is off unless the real sun is switched on. The other base maps keep it.
   */
  private readonly sunLight = new SunLight({ intensity: 2.6 })
  /** Light from the north-west, 42° up, over the region (as painted into the relief). */
  private readonly mapLight = (() => {
    const centre = Cartesian3.fromDegrees(7.96, 46.61)
    const enu = Transforms.eastNorthUpToFixedFrame(centre)
    const toLight = new Cartesian3(-0.526, 0.526, 0.669)
    const dir = Matrix4.multiplyByPointAsVector(enu, Cartesian3.negate(toLight, new Cartesian3()), new Cartesian3())
    return new DirectionalLight({ direction: Cartesian3.normalize(dir, dir), intensity: 2.4 })
  })()

  private applyLighting() {
    const { scene } = this.viewer
    scene.globe.enableLighting = this.base !== 'relief' || this.sunOn
    // 3D models (lifts) follow the same light: the real sun, or the map's soft north-west light.
    scene.light = this.base === 'relief' && !this.sunOn ? this.mapLight : this.sunLight
    this.terrainShade.setFixedLight(this.base === 'relief' && !this.sunOn)
    // The live terrain shader is compiled per season, so rebuild the globe material.
    this.applyGlobeMaterial()
    this.applyBuildingLook()
    scene.requestRender()
  }

  /**
   * Clay-model buildings: lit like the relief in its fixed light, by the sun otherwise. Roofs
   * carry snow when the map shows winter (winter relief or the winter map).
   */
  private applyBuildingLook() {
    if (this.trees) this.trees.show = this.treesOn && this.base !== 'aerial'
    const fixedLight = this.base === 'relief' && !this.sunOn
    const snowy = this.base === 'winter' || (this.base === 'relief' && this.season === 'winter')
    this.terminalSnowy = snowy
    this.syncTerminal()
    const key = String(fixedLight)
    if (this.detailedBuildings) {
      let d = this.detailedShaders.get(key)
      if (!d) {
        d = createDetailedBuildingShader(fixedLight, 'winter')
        this.detailedShaders.set(key, d)
      }
      d.setUniform('u_snow', snowy ? 1 : 0)
      this.detailedBuildings.customShader = d
    }
    // Trees follow the season; on the aerial photos the photographed trees are enough.
    this.treeShader.setUniform('u_snow', snowy ? 1 : 0)
    if (this.trees) this.trees.show = this.treesOn && this.base !== 'aerial'
  }

  /** 3D trees from swisstopo's canopy model, streamed in only near the camera. */
  private async loadTrees() {
    try {
      const tileset = await Cesium3DTileset.fromUrl(import.meta.env.BASE_URL + 'tiles/trees/tileset.json', {
        maximumScreenSpaceError: 16,
        shadows: ShadowMode.ENABLED,
        environmentMapOptions: NO_LIGHT_PROBE,
        // Trees are many small instances: keep them out of picking (clicks go to the terrain).
        enablePick: false,
      })
      if (this.destroyed) return
      tileset.maximumScreenSpaceError = QUALITY[this.quality].trees
      tileset.customShader = this.treeShader
      this.trees = tileset
      this.applyBuildingLook()
      this.viewer.scene.primitives.add(tileset)
    } catch (err) {
      console.warn('3D trees unavailable', err)
    }
  }

  /**
   * Low: fewer pixels of anti-aliasing, coarser terrain and buildings, trees only close by,
   * lift cabins over half the distance and smaller, hard-edged shadows. High: everything sharp.
   */
  setQuality(q: Quality) {
    this.quality = q
    localStorage.setItem('firn.quality', q)
    const Q = QUALITY[q]
    const { scene } = this.viewer
    scene.msaaSamples = Q.msaa
    scene.globe.maximumScreenSpaceError = Q.terrain
    const sm = this.viewer.shadowMap
    sm.size = Q.shadowSize
    sm.softShadows = Q.softShadows
    if (this.detailedBuildings) this.detailedBuildings.maximumScreenSpaceError = Q.buildings
    if (this.trees) this.trees.maximumScreenSpaceError = Q.trees
    this.lifts.models.rangeScale = Q.liftRange
    this.terrainShade.liveFar = Q.liveTerrain
    scene.requestRender()
  }

  get qualitySetting() {
    return this.quality
  }

  setTreesVisible(v: boolean) {
    this.treesOn = v
    this.applyBuildingLook()
  }

  /** Blends the winter topo map over the aerial photos (0–1). */
  setTopoOverlay(alpha: number) {
    this.topoOverlay.alpha = alpha
    this.topoOverlay.show = this.baseLayers.aerial.show && alpha > 0
  }

  setLabelsVisible(v: boolean) {
    this.labels.show = v
  }

  setBuildingsVisible(v: boolean) {
    this.buildingsOn = v
    if (this.detailedBuildings) this.detailedBuildings.show = v
    this.syncTerminal()
  }

  /** Real sun: light and mountain shadows for the time set in the sun bar. */
  setShadows(v: boolean) {
    this.sunOn = v
    this.viewer.shadows = v
    this.viewer.terrainShadows = v ? ShadowMode.ENABLED : ShadowMode.DISABLED
    this.applyLighting()
  }

  setSunTime(date: Date) {
    this.viewer.clock.currentTime = JulianDate.fromDate(date)
    this.viewer.scene.requestRender()
  }

  async flyToPlace(place: Place) {
    const view = place.view ?? { heading: 0, pitch: -25, range: 4000 }
    const height = await this.groundHeight(place.lat, place.lon, place.elevation)
    this.flyTo(place.lat, place.lon, height, view.heading, view.pitch, view.range)
  }

  /** Flies to a point on the ground, looking north. */
  async flyToPoint(lat: number, lon: number, elevation: number, range = 3500) {
    const height = await this.groundHeight(lat, lon, elevation)
    this.flyTo(lat, lon, height, 0, -30, range)
  }

  goHome(duration = 2.2) {
    const h = 1400
    this.flyTo(HOME_VIEW.lat, HOME_VIEW.lon, h, HOME_VIEW.heading, HOME_VIEW.pitch, HOME_VIEW.range, duration)
  }

  /** Turns the view to face north, keeping the point in the centre of the screen fixed. */
  faceNorth() {
    this.rotateAroundCentre((cur) => -cur)
  }

  zoom(factor: number) {
    const cam = this.viewer.camera
    const centre = this.pickCentre()
    const dist = centre ? Cartesian3.distance(cam.positionWC, centre) : cam.positionCartographic.height
    if (factor > 1) cam.zoomIn(dist * (1 - 1 / factor))
    else cam.zoomOut(dist * (1 / factor - 1))
  }

  /**
   * Draws a new frame only when something changes, instead of 60+ times a second all the time.
   * Cesium itself redraws when the camera moves and while map tiles and models load. On top of
   * that: every engine call (all UI changes go through one) asks for a frame, as do changes to the
   * map's entities, and while moving cabins are in view the map keeps drawing every frame.
   */
  private renderOnDemand() {
    const scene = this.viewer.scene
    scene.requestRenderMode = true
    scene.maximumRenderTimeChange = Infinity
    const request = () => {
      if (!this.destroyed) scene.requestRender()
    }
    scene.preRender.addEventListener(() => {
      if (this.waterMoving) this.waterShader.setUniform('u_waterTime', (performance.now() / 1000) % 2000)
    })
    scene.postRender.addEventListener(() => {
      if (this.lifts.models.animating || this.waterMoving) request()
    })
    // Every method call on the engine and the layers the UI talks to (lifts, routes, conditions)
    // may change what is drawn.
    const redrawAfterCalls = (target: object) => {
      const proto = Object.getPrototypeOf(target) as Record<string, unknown>
      for (const name of Object.getOwnPropertyNames(proto)) {
        const d = Object.getOwnPropertyDescriptor(proto, name)
        if (name === 'constructor' || NO_REDRAW.has(name) || typeof d?.value !== 'function') continue
        const fn = d.value as (...args: unknown[]) => unknown
        Object.defineProperty(target, name, {
          configurable: true,
          writable: true,
          value: (...args: unknown[]) => {
            const result = fn.apply(target, args)
            request()
            if (result instanceof Promise) void result.finally(request)
            return result
          },
        })
      }
    }
    for (const target of [this, this.lifts, this.routes, this.conditions]) redrawAfterCalls(target)
    // Entities added, removed or changed later (stations, routes, lift lines).
    const watch = (ds: { entities: { collectionChanged: { addEventListener: (f: () => void) => void } } }) =>
      ds.entities.collectionChanged.addEventListener(request)
    for (let i = 0; i < this.viewer.dataSources.length; i++) watch(this.viewer.dataSources.get(i))
    this.viewer.dataSources.dataSourceAdded.addEventListener((_c, ds) => {
      watch(ds)
      request()
    })
    this.viewer.dataSources.dataSourceRemoved.addEventListener(request)
    window.addEventListener('resize', request)
    // While a route is being drawn, dragged points and lines follow the mouse through live
    // properties that Cesium does not watch, so every mouse move asks for a frame then.
    this.viewer.scene.canvas.addEventListener('pointermove', () => {
      if (this.routes.editing) request()
    })
  }

  /** Speed meter (also toggled with Shift+P). */
  readonly perf: PerfMeter

  /** Flies a fixed path with timed frames; see perf.ts. */
  benchmark(): Promise<BenchmarkResult> {
    return runBenchmark(this.viewer, (pos) => this.pointerWork(pos))
  }

  destroy() {
    this.destroyed = true
    clearTimeout(this.readoutTimer)
    clearTimeout(this.hoverTimer)
    window.removeEventListener('pointerup', this.onPointerUp)
    window.removeEventListener('pointercancel', this.onPointerUp)
    this.perf.destroy()
    this.labels.destroy()
    this.handler.destroy()
    this.viewer.destroy()
  }

  // --- Internals -----------------------------------------------------------

  private flyTo(lat: number, lon: number, height: number, heading: number, pitch: number, range: number, duration = 2.2) {
    const target = Cartesian3.fromDegrees(lon, lat, height)
    this.viewer.camera.flyToBoundingSphere(new BoundingSphere(target, 0), {
      offset: new HeadingPitchRange(CesiumMath.toRadians(heading), CesiumMath.toRadians(pitch), range),
      duration,
    })
  }

  /** Terrain height in metres above sea level (swisstopo's terrain is already referenced to sea level). */
  private async groundHeight(lat: number, lon: number, fallbackSeaLevel: number) {
    try {
      const [c] = await sampleTerrainMostDetailed(this.viewer.terrainProvider, [Cartographic.fromDegrees(lon, lat)])
      if (c.height !== undefined && Number.isFinite(c.height) && c.height !== 0) return c.height
    } catch {
      /* fall through */
    }
    return fallbackSeaLevel
  }

  private pickCentre(): Cartesian3 | undefined {
    const { scene, camera } = this.viewer
    const canvas = scene.canvas
    const ray = camera.getPickRay(new Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2))
    return ray ? scene.globe.pick(ray, scene) : undefined
  }

  private rotateAroundCentre(delta: (currentHeading: number) => number) {
    const cam = this.viewer.camera
    const centre = this.pickCentre()
    if (!centre) {
      cam.flyTo({ destination: cam.positionWC, orientation: { heading: 0, pitch: cam.pitch, roll: 0 }, duration: 0.8 })
      return
    }
    const range = Cartesian3.distance(cam.positionWC, centre)
    const heading = cam.heading + delta(normaliseHeading(cam.heading))
    cam.flyToBoundingSphere(new BoundingSphere(centre, 0), {
      offset: new HeadingPitchRange(heading, cam.pitch, range),
      duration: 0.8,
    })
  }

  private keepCameraInRegion = () => {
    const cam = this.viewer.camera
    const c = cam.positionCartographic
    // Never below the ground: under the terrain nothing can be picked, so the mouse controls
    // barely move the camera and the view looks frozen. Lift it back above the surface.
    const ground = this.viewer.scene.globe.getHeight(c)
    if (ground !== undefined && c.height < ground + MIN_CLEARANCE) {
      cam.setView({
        destination: Cartesian3.fromRadians(c.longitude, c.latitude, ground + SAFE_CLEARANCE),
        orientation: { heading: cam.heading, pitch: cam.pitch, roll: 0 },
      })
      return
    }
    const lon = CesiumMath.toDegrees(c.longitude)
    const lat = CesiumMath.toDegrees(c.latitude)
    const m = CAMERA_MARGIN
    const cl = CesiumMath.clamp(lon, REGION.west - m, REGION.east + m)
    const ct = CesiumMath.clamp(lat, REGION.south - m, REGION.north + m)
    const ch = Math.min(c.height, CAMERA_MAX_HEIGHT)
    if (cl !== lon || ct !== lat || ch !== c.height) {
      cam.setView({
        destination: Cartesian3.fromDegrees(cl, ct, ch, Ellipsoid.WGS84),
        orientation: { heading: cam.heading, pitch: cam.pitch, roll: 0 },
      })
    }
  }

  private emitCamera = () => {
    const cam = this.viewer.camera
    this.onCamera?.({
      headingDeg: CesiumMath.toDegrees(normaliseHeading(cam.heading)),
      pitchDeg: CesiumMath.toDegrees(cam.pitch),
      altitude: cam.positionCartographic.height,
    })
  }

  private pendingMove?: Cartesian2
  // Mouse handling costs a few ms per check (the hover check draws the scene once more), so it
  // is rate-limited, and the hover check is skipped while the camera moves or a button is held.
  private cameraMoving = false
  private pointerDown = false
  private lastReadoutAt = 0
  private lastHoverAt = 0
  private readoutTimer = 0
  private hoverTimer = 0
  private hoverShown = false
  private readonly scratchPick = new Cartesian3()

  private handleMouseMove = (movement: { endPosition: Cartesian2 }) => {
    if (this.routes.editing) this.routes.handleDrag(movement.endPosition)
    this.pendingMove = Cartesian2.clone(movement.endPosition, this.pendingMove)
    this.scheduleReadout()
    this.scheduleHover()
  }

  /**
   * Elevation readout: at most ~15 times a second, always ending at the latest position. Never
   * while the view moves or a button is held: reading the depth back makes the GPU stop and
   * hand over its picture, which breaks up the frames while pivoting or panning. It runs once
   * the view comes to rest instead.
   */
  private scheduleReadout() {
    if (this.cameraMoving || this.pointerDown) return
    if (this.readoutTimer) return
    const wait = Math.max(0, READOUT_INTERVAL - (performance.now() - this.lastReadoutAt))
    this.readoutTimer = window.setTimeout(() => {
      this.readoutTimer = 0
      if (this.destroyed || !this.pendingMove || this.cameraMoving || this.pointerDown) return
      this.lastReadoutAt = performance.now()
      this.timedInput(() => this.updateReadout(this.pendingMove!))
    }, wait)
  }

  /** Hover on lifts and routes: at most ~10 times a second, never while the view moves. */
  private scheduleHover() {
    if (this.cameraMoving || this.pointerDown) {
      this.clearHover()
      return
    }
    if (this.hoverTimer) return
    const wait = Math.max(0, HOVER_INTERVAL - (performance.now() - this.lastHoverAt))
    this.hoverTimer = window.setTimeout(() => {
      this.hoverTimer = 0
      if (this.destroyed || !this.pendingMove || this.cameraMoving || this.pointerDown) return
      this.lastHoverAt = performance.now()
      this.timedInput(() => this.updateHover(this.pendingMove!))
    }, wait)
  }

  private timedInput(fn: () => void) {
    const t0 = performance.now()
    fn()
    this.perf.addInputTime(performance.now() - t0)
  }

  /** What one mouse move costs when both checks run (used by the benchmark). */
  private pointerWork(pos: Cartesian2) {
    this.updateReadout(pos)
    this.updateHover(pos)
  }

  /**
   * Position and elevation under the mouse. The position comes from the depth the GPU already
   * drew (cheap), the height from the terrain at that spot (so roofs and trees don't count).
   */
  private updateReadout(pos: Cartesian2) {
    const { scene } = this.viewer
    const hit = scene.pickPositionSupported ? scene.pickPosition(pos, this.scratchPick) : undefined
    if (!hit) {
      this.onPointer?.(null)
      return
    }
    const c = Cartographic.fromCartesian(hit)
    if (!c) {
      this.onPointer?.(null)
      return
    }
    const ground = scene.globe.getHeight(c)
    const elevation = ground ?? c.height
    // Near the horizon the depth can land on a not-yet-loaded tile far below the surface.
    this.onPointer?.(elevation > -100 ? { lat: CesiumMath.toDegrees(c.latitude), lon: CesiumMath.toDegrees(c.longitude), elevation } : null)
  }

  private updateHover(pos: Cartesian2) {
    const { scene } = this.viewer
    const picked = scene.pick(pos, 6, 6)?.id
    if (this.routes.editing) {
      scene.canvas.style.cursor = typeof picked?.id === 'string' && picked.id.startsWith('edit:') ? 'grab' : 'crosshair'
      this.onLiftHover?.(null)
      this.onRouteHover?.(null)
      return
    }
    const route = this.routes.routeForEntity(picked)
    this.onRouteHover?.(route ? { route, x: pos.x, y: pos.y } : null)
    const lift = route ? null : this.lifts.infoForEntity(picked)
    const key = lift?.key ?? null
    if (key !== this.hoveredLift) {
      this.hoveredLift = key
      this.lifts.setHighlighted([this.hoveredLift, this.selectedLift])
    }
    scene.canvas.style.cursor = route || lift ? 'pointer' : ''
    this.onLiftHover?.(lift ? { lift, x: pos.x, y: pos.y } : null)
    this.hoverShown = !!(route || lift)
  }

  /** Drops any hover highlight (while the view moves). */
  private clearHover() {
    if (!this.hoverShown) return
    this.hoverShown = false
    if (this.hoveredLift) {
      this.hoveredLift = null
      this.lifts.setHighlighted([null, this.selectedLift])
    }
    this.onLiftHover?.(null)
    this.onRouteHover?.(null)
    if (!this.routes.editing) this.viewer.scene.canvas.style.cursor = ''
  }

  private onCameraMoveStart = () => {
    this.cameraMoving = true
    this.clearHover()
  }

  private onCameraMoveEnd = () => {
    this.cameraMoving = false
    this.scheduleReadout()
    this.scheduleHover()
  }

  private onPointerDown = () => {
    this.pointerDown = true
    this.clearHover()
  }

  private onPointerUp = () => {
    if (!this.pointerDown) return
    this.pointerDown = false
    this.scheduleReadout()
    this.scheduleHover()
  }

  /**
   * The first hover check compiles picking versions of every shader in view (~0.5 s). Do that
   * once the first view has loaded, while the user is still looking, not on their first hover.
   */
  private warmUpPicking = () => {
    const run = () => {
      if (this.destroyed) return
      const c = this.viewer.scene.canvas
      this.viewer.scene.pick(new Cartesian2(c.clientWidth / 2, c.clientHeight / 2))
    }
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }).requestIdleCallback
    if (idle) idle(run, { timeout: 2000 })
    else setTimeout(run, 200)
  }

  private handleClick = (click: { position: Cartesian2 }) => {
    const { scene, camera } = this.viewer
    const picked = scene.pick(click.position, 6, 6)?.id
    if (this.routes.editing) {
      this.routes.handleClick(click.position, picked)
      return
    }
    const route = this.routes.routeForEntity(picked)
    if (route) {
      this.onRouteClick?.(route)
      return
    }
    const lift = this.lifts.infoForEntity(picked)
    if (lift) {
      this.selectLift(lift)
      return
    }
    const ray = camera.getPickRay(click.position)
    const hit = ray ? scene.globe.pick(ray, scene) : undefined
    if (!hit) {
      this.clearPoint()
      return
    }
    const c = Cartographic.fromCartesian(hit)
    void this.measureAt(CesiumMath.toDegrees(c.latitude), CesiumMath.toDegrees(c.longitude), c.height)
  }

  /** Measures slope and aspect at a point and marks it on the map. */
  async measureAt(lat: number, lon: number, approxHeight = 0) {
    this.selectLift(null, false)
    const seq = ++this.measureSeq
    this.placePointMarker(lat, lon, null)
    this.onPointSelect?.({ lat, lon, elevation: approxHeight, slope: 0, bearing: 0, pending: true })
    try {
      const m = await measurePoint(this.viewer.terrainProvider, lat, lon)
      if (seq !== this.measureSeq || this.destroyed) return // a newer click won
      this.placePointMarker(lat, lon, slopeClass(m.slope)?.color ?? '#ffffff')
      this.onPointSelect?.(m)
    } catch (err) {
      console.warn('Slope measurement failed', err)
      if (seq === this.measureSeq) this.clearPoint()
    }
  }

  clearPoint() {
    this.measureSeq++
    if (this.pointMarker) this.pointMarker.show = false
    this.onPointSelect?.(null)
  }

  private placePointMarker(lat: number, lon: number, color: string | null) {
    const position = Cartesian3.fromDegrees(lon, lat)
    if (!this.pointMarker) {
      this.pointMarker = this.viewer.entities.add({
        position,
        point: {
          pixelSize: 12,
          color: Color.WHITE,
          outlineColor: Color.fromCssColorString('#0b0f14'),
          outlineWidth: 3,
          heightReference: HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      })
    }
    this.pointMarker.position = new ConstantPositionProperty(position)
    if (this.pointMarker.point) this.pointMarker.point.color = new ConstantProperty(Color.fromCssColorString(color ?? '#ffffff'))
    this.pointMarker.show = true
  }

  private slopeWanted = false
  setSlopeVisible(v: boolean) {
    this.slopeWanted = v
    // The critical-slopes view uses the official slope classes for steepness.
    this.slopeOverlay.show = v || !!this.critical
  }

  setSlopeOpacity(alpha: number) {
    this.slopeOverlay.alpha = alpha
  }

  /** Tints slopes steeper than `minSlopeDeg` by the direction they face; null turns it off. */
  setAspectView(minSlopeDeg: number | null) {
    this.aspectMin = minSlopeDeg
    this.applyGlobeMaterial()
  }

  /** Highlights slopes in the bulletin's critical aspects and elevations; null turns it off. */
  setCriticalTerrain(bulletins: RegionBulletin[] | null) {
    this.critical = bulletins
    this.slopeOverlay.show = this.slopeWanted || !!bulletins
    this.applyGlobeMaterial()
  }

  /**
   * The globe material: live cliff shading on the relief map, with the aspect or critical-slopes
   * overlay composited on top when one is on.
   */
  private applyGlobeMaterial() {
    const globe = this.viewer.scene.globe
    const over = this.critical
      ? criticalFabric(this.critical)
      : this.aspectMin !== null
        ? aspectFabric(this.aspectMin, 0.55)
        : null
    const cliff = this.cliffsOn && this.base === 'relief' ? this.terrainShade.fabric(this.season) : null
    this.cliffUniforms = undefined
    if (!over && !cliff) {
      globe.material = undefined
    } else if (!cliff) {
      globe.material = new Material({ fabric: over!, translucent: true })
    } else if (!over) {
      const material = new Material({ fabric: cliff, translucent: true })
      this.cliffUniforms = material.uniforms
      globe.material = material
    } else {
      // Overlay "over" the cliff colour (premultiplied alpha compositing).
      const a = '(over.alpha + cliff.alpha * (1.0 - over.alpha))'
      const material = new Material({
        fabric: {
          type: `FirnGlobe${++this.globeSerial}`,
          materials: { cliff, over: over! },
          components: {
            diffuse: `mix(cliff.diffuse, over.diffuse, over.alpha / max(${a}, 0.001))`,
            alpha: a,
          },
        },
        translucent: true,
      })
      this.cliffUniforms = (material as unknown as { materials: Record<string, Material> }).materials.cliff.uniforms
      globe.material = material
    }
    this.syncCliffs()
    if (this.terminalClip) this.terminalClip.enabled = this.buildingsOn && !this.cliffUniforms
  }

  private syncCliffs = () => {
    if (this.cliffUniforms) this.terrainShade.update(this.viewer.scene, this.cliffUniforms)
  }

  /** Live terrain on the relief map: drawn from the 3D shape near the camera and on cliffs. */
  setCliffs(v: boolean) {
    this.cliffsOn = v
    this.applyGlobeMaterial()
    this.viewer.scene.requestRender()
  }

  private handleDown = (e: { position: Cartesian2 }) => {
    if (!this.routes.editing) return
    if (this.routes.handleDown(this.viewer.scene.pick(e.position, 8, 8)?.id)) {
      this.viewer.scene.screenSpaceCameraController.enableInputs = false
      this.viewer.scene.canvas.style.cursor = 'grabbing'
    }
  }

  private handleUp = () => {
    if (this.routes.handleUp()) this.viewer.scene.screenSpaceCameraController.enableInputs = true
  }

  private handleRightClick = (e: { position: Cartesian2 }) => {
    if (this.routes.editing) this.routes.handleRightClick(this.viewer.scene.pick(e.position, 8, 8)?.id)
  }

  /** Frames a whole route. */
  flyToRoute(route: Route) {
    const sphere = this.routes.boundingSphere(route)
    if (!sphere) return
    const cam = this.viewer.camera
    cam.flyToBoundingSphere(sphere, {
      offset: new HeadingPitchRange(cam.heading, CesiumMath.toRadians(-40), Math.max(3000, sphere.radius * 3.4)),
      duration: 1.8,
    })
  }

  selectLift(lift: LiftInfo | null, clearPoint = true) {
    if (lift && clearPoint) this.clearPoint()
    this.selectedLift = lift?.key ?? null
    this.lifts.setHighlighted([this.hoveredLift, this.selectedLift])
    this.onLiftSelect?.(lift)
  }

  /** Frames a lift from the side, looking across it. */
  flyToLift(key: string) {
    const sphere = this.lifts.boundingSphere(key)
    if (!sphere) return
    this.viewer.camera.flyToBoundingSphere(sphere, {
      offset: new HeadingPitchRange(this.viewer.camera.heading, CesiumMath.toRadians(-28), Math.max(1200, sphere.radius * 3.2)),
      duration: 1.8,
    })
  }
}

function normaliseHeading(h: number) {
  // Returns heading in (-π, π] so "turn to north" takes the short way round.
  let v = h % CesiumMath.TWO_PI
  if (v > Math.PI) v -= CesiumMath.TWO_PI
  if (v <= -Math.PI) v += CesiumMath.TWO_PI
  return v
}

/** Today at 10:30 Swiss time — good raking light on the north and east faces. */
export function defaultSunTime(): Date {
  const now = new Date()
  return swissTime(now.getFullYear(), now.getMonth(), now.getDate(), 10.5)
}

/** Builds a Date for a wall-clock time in Zurich, accounting for summer time. */
export function swissTime(year: number, month: number, day: number, hours: number): Date {
  const h = Math.floor(hours)
  const min = Math.round((hours - h) * 60)
  const guess = new Date(Date.UTC(year, month, day, h, min))
  const offset = zurichOffsetMinutes(guess)
  return new Date(guess.getTime() - offset * 60_000)
}

function zurichOffsetMinutes(d: Date): number {
  const part = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Zurich', timeZoneName: 'shortOffset' })
    .formatToParts(d)
    .find((p) => p.type === 'timeZoneName')?.value // e.g. "GMT+1"
  const m = part?.match(/GMT([+-]\d+)(?::(\d+))?/)
  if (!m) return 60
  const sign = m[1].startsWith('-') ? -1 : 1
  return Number(m[1]) * 60 + sign * Number(m[2] ?? 0)
}
