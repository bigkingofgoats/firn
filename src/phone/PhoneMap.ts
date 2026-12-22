import type * as GeoJSON from 'geojson'
import * as maplibregl from 'maplibre-gl'
import { type ExpressionSpecification, type GeoJSONSource, type StyleSpecification } from 'maplibre-gl'
import workerCode from 'maplibre-gl/dist/maplibre-gl-worker.mjs?raw'
import { LIFT_KINDS } from '../map/lifts'
import { circle } from './geo'
import type { Pack, Point3, TileKind } from './pack'
import { pieces, type TrackPoint } from './recorder'

// Built in rather than loaded from its own address: browsers look for worker files with the service
// worker of that address, not the phone app's, so without a connection it would be missing.
maplibregl.setWorkerUrl(URL.createObjectURL(new Blob([workerCode], { type: 'text/javascript' })))

export interface Fix {
  lon: number
  lat: number
  accuracy: number
  /** When the position was measured, milliseconds. */
  time: number
}

const SANS = 'IBM Plex Sans Variable'
const SERIF = 'Firn Serif'
const DARK = '#0b0f14'
const ROUTE = '#2fe0ff'
const SELECTED = '#ffb347'
const TRACK = '#ff4fa3'
const PITCH_3D = 62

let active: Pack | null = null
maplibregl.addProtocol('firn', async ({ url }) => {
  const [kind, z, x, y] = url.slice('firn://'.length).split('/')
  const data = await active?.tile(kind as TileKind, +z, +x, +y)
  // Nothing there beyond the region: a clear tile lets the dark background show.
  return { data: data ?? (await createImageBitmap(new ImageData(256, 256))) }
})

const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features })
const feature = (geometry: GeoJSON.Geometry, properties: GeoJSON.GeoJsonProperties = {}): GeoJSON.Feature => ({ type: 'Feature', geometry, properties })
const byZoom = (...stops: number[]) => ['interpolate', ['linear'], ['zoom'], ...stops] as unknown as ExpressionSpecification

function styleFor(pack: Pack): StyleSpecification {
  const { data, maxZoom, minZoom } = pack.index
  const liftColour = ['match', ['get', 'kind'], ...LIFT_KINDS.flatMap((k) => [k.kind, k.color]), '#ffffff'] as unknown as ExpressionSpecification
  // The base map repeats long valley names; once is enough here.
  const names = data.names.filter((n, i, all) => all.findIndex((o) => o.kind === n.kind && o.name === n.name) === i)
  const halo = { 'text-halo-color': 'rgba(8,12,17,0.85)', 'text-halo-width': 1.6 }
  // Small names appear only when there is room for them.
  const tiers = (kinds: string[]): ExpressionSpecification => [
    'all',
    ['in', ['get', 'kind'], ['literal', kinds]],
    ['>=', ['zoom'], ['match', ['get', 'tier'], 1, 0, 2, 12, 13.2]],
  ]
  return {
    version: 8,
    sources: {
      relief: { type: 'raster', tiles: ['firn://r/{z}/{x}/{y}'], tileSize: 160, minzoom: minZoom, maxzoom: maxZoom.r, attribution: '© swisstopo · Routes © SAC' },
      heights: { type: 'raster-dem', tiles: ['firn://h/{z}/{x}/{y}'], tileSize: 256, minzoom: minZoom, maxzoom: maxZoom.h, encoding: 'terrarium' },
      lifts: {
        type: 'geojson',
        data: fc(data.lifts.filter((l) => !l.tunnel).map((l) => feature({ type: 'LineString', coordinates: l.coords }, { kind: l.kind, name: l.name }))),
      },
      routes: {
        type: 'geojson',
        data: fc(data.routes.map((r) => feature({ type: 'MultiLineString', coordinates: r.lines.map((l) => l.map(([lon, lat]) => [lon, lat])) }, { id: r.id }))),
      },
      names: {
        type: 'geojson',
        data: fc(names.map((n) => feature({ type: 'Point', coordinates: [n.lon, n.lat] }, { kind: n.kind, name: n.name.split(' / ')[0], ele: n.ele ?? '', tier: n.tier }))),
      },
      accuracy: { type: 'geojson', data: fc([]) },
      track: { type: 'geojson', data: fc([]) },
      guide: { type: 'geojson', data: fc([]) },
    },
    sky: { 'sky-color': '#16283a', 'horizon-color': '#2a4058', 'fog-color': '#16222f', 'sky-horizon-blend': 0.7, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.75 },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': DARK } },
      // Lifted a little, because phones are read in bright sun.
      { id: 'relief', type: 'raster', source: 'relief', paint: { 'raster-brightness-min': 0.07, 'raster-contrast': 0.08, 'raster-fade-duration': 120 } },
      { id: 'accuracy', type: 'fill', source: 'accuracy', paint: { 'fill-color': '#3d8bff', 'fill-opacity': 0.18 } },
      { id: 'lift-casing', type: 'line', source: 'lifts', paint: { 'line-color': DARK, 'line-opacity': 0.6, 'line-width': byZoom(11, 2.5, 15, 6) } },
      { id: 'lifts', type: 'line', source: 'lifts', paint: { 'line-color': liftColour, 'line-width': byZoom(11, 1.2, 15, 3) } },
      { id: 'route-casing', type: 'line', source: 'routes', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': DARK, 'line-opacity': 0.75, 'line-width': byZoom(11, 4, 15, 9) } },
      { id: 'routes', type: 'line', source: 'routes', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ROUTE, 'line-width': byZoom(11, 2, 15, 5) } },
      { id: 'selected-casing', type: 'line', source: 'routes', filter: ['==', ['get', 'id'], ''], layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': DARK, 'line-width': byZoom(11, 7, 15, 13) } },
      { id: 'selected', type: 'line', source: 'routes', filter: ['==', ['get', 'id'], ''], layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': SELECTED, 'line-width': byZoom(11, 4, 15, 8) } },
      { id: 'guide-casing', type: 'line', source: 'guide', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': DARK, 'line-width': byZoom(11, 7, 15, 13) } },
      { id: 'guide', type: 'line', source: 'guide', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': SELECTED, 'line-width': byZoom(11, 4, 15, 8) } },
      { id: 'track-casing', type: 'line', source: 'track', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': byZoom(11, 4, 15, 6.5) } },
      { id: 'track', type: 'line', source: 'track', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': TRACK, 'line-width': byZoom(11, 2.4, 15, 4) } },
      {
        id: 'lift-names', type: 'symbol', source: 'lifts', minzoom: 13,
        layout: { 'symbol-placement': 'line-center', 'text-field': ['get', 'name'], 'text-font': [SANS], 'text-size': 12, 'text-offset': [0, -0.9] },
        paint: { 'text-color': liftColour, ...halo },
      },
      {
        id: 'water-names', type: 'symbol', source: 'names', filter: tiers(['lake', 'glacier', 'valley']),
        layout: { 'text-field': ['get', 'name'], 'text-font': [SERIF], 'text-size': 13, 'text-letter-spacing': 0.04, 'text-max-width': 7 },
        paint: { 'text-color': '#a9d8f5', ...halo },
      },
      {
        id: 'peak-names', type: 'symbol', source: 'names', filter: tiers(['peak', 'pass']),
        layout: {
          'text-field': ['format', ['match', ['get', 'kind'], 'peak', '▲\n', '•\n'], { 'font-scale': 0.7 }, ['get', 'name'], {}, '\n', {}, ['to-string', ['get', 'ele']], { 'font-scale': 0.85 }],
          'text-font': [SANS], 'text-size': ['match', ['get', 'tier'], 1, 14, 12.5], 'text-anchor': 'top', 'text-max-width': 9, 'symbol-sort-key': ['get', 'tier'],
        },
        paint: { 'text-color': '#ffffff', ...halo },
      },
      {
        id: 'village-names', type: 'symbol', source: 'names', filter: ['in', ['get', 'kind'], ['literal', ['village', 'town']]],
        layout: { 'text-field': ['get', 'name'], 'text-font': [SANS], 'text-size': 16, 'text-letter-spacing': 0.02 },
        paint: { 'text-color': '#ffe3b8', ...halo },
      },
    ],
  }
}

export class PhoneMap {
  readonly map: maplibregl.Map
  private pack: Pack
  private marker: maplibregl.Marker
  private is3d = false

  onRoute?: (id: string | null) => void
  onMovedByHand?: () => void
  onBearing?: (deg: number) => void

  constructor(container: HTMLElement, pack: Pack) {
    active = pack
    this.pack = pack
    const a = pack.index.area
    this.map = new maplibregl.Map({
      container,
      style: styleFor(pack),
      bounds: [[a.west + 0.025, a.south + 0.012], [a.east - 0.02, a.north - 0.015]],
      maxBounds: [[a.west - 0.06, a.south - 0.05], [a.east + 0.04, a.north + 0.03]],
      minZoom: 10,
      maxZoom: 18,
      maxPitch: 0,
      pixelRatio: Math.min(devicePixelRatio, 2.5), // above this the picture costs battery and looks the same
      attributionControl: false,
    })
    this.flat()
    this.map.addControl(new maplibregl.ScaleControl({ maxWidth: 110 }), 'top-left')
    this.map.addControl(new maplibregl.AttributionControl({ compact: true }), 'top-left')
    // Sources fold away behind the i after the start.
    this.map.once('load', () => container.querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show'))

    const el = document.createElement('div')
    el.className = 'me'
    el.innerHTML = '<i class="me-cone"></i><i class="me-dot"></i>'
    this.marker = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'viewport', opacityWhenCovered: '0.7' })

    this.map.on('click', (e) => {
      const r = 18 // fingers are imprecise, gloves more so
      const box: [maplibregl.PointLike, maplibregl.PointLike] = [[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]]
      this.onRoute?.((this.map.queryRenderedFeatures(box, { layers: ['selected', 'routes'] })[0]?.properties.id as string) ?? null)
    })
    this.map.on('dragstart', () => this.onMovedByHand?.())
    this.map.on('rotate', () => this.onBearing?.(this.map.getBearing()))
  }

  /** Flat map: north stays up, and no 3D ground is calculated. */
  private flat() {
    this.map.touchZoomRotate.disableRotation()
    this.map.touchPitch.disable()
    this.map.dragRotate.disable()
  }

  set3d(on: boolean) {
    if (on === this.is3d) return
    this.is3d = on
    const m = this.map
    if (on) {
      m.setMaxPitch(75)
      m.setTerrain({ source: 'heights', exaggeration: 1 })
      m.touchZoomRotate.enableRotation()
      m.touchPitch.enable()
      m.dragRotate.enable()
      m.easeTo({ pitch: PITCH_3D, zoom: Math.max(m.getZoom(), 12.4), duration: 900 })
    } else {
      this.flat()
      m.easeTo({ pitch: 0, bearing: 0, duration: 600 })
      m.once('moveend', () => {
        if (this.is3d) return
        m.setTerrain(null)
        m.setMaxPitch(0)
      })
    }
  }

  north() {
    this.map.easeTo({ bearing: 0, duration: 400 })
  }

  select(id: string | null, bottomSpace: number) {
    for (const layer of ['selected', 'selected-casing']) this.map.setFilter(layer, ['==', ['get', 'id'], id ?? ''])
    this.map.setPaintProperty('routes', 'line-opacity', id ? 0.45 : 1)
    const route = this.pack.index.data.routes.find((r) => r.id === id)
    if (!route) return
    this.fit(route.lines.flat(), bottomSpace)
  }

  private fit(points: (readonly number[])[], bottomSpace: number) {
    const box = new maplibregl.LngLatBounds()
    for (const [lon, lat] of points) box.extend([lon, lat])
    this.map.fitBounds(box, { padding: { top: 90, left: 40, right: 84, bottom: bottomSpace + 40 }, maxZoom: 15, pitch: this.map.getPitch(), bearing: this.map.getBearing(), duration: 700 })
  }

  /** The route line being followed; the other routes step back. */
  guide(line: Point3[] | null) {
    this.map.getSource<GeoJSONSource>('guide')?.setData(fc(line ? [feature({ type: 'LineString', coordinates: line.map(([lon, lat]) => [lon, lat]) })] : []))
    if (line) this.map.setPaintProperty('routes', 'line-opacity', 0.45)
    // The other parts of the selected route.
    this.map.setPaintProperty('selected', 'line-opacity', line ? 0.4 : 1)
  }

  track(points: TrackPoint[], show = false, bottomSpace = 0) {
    const lines = pieces(points).filter((p) => p.length > 1).map((p) => p.map(({ lon, lat }): [number, number] => [lon, lat]))
    this.map.getSource<GeoJSONSource>('track')?.setData(fc(lines.map((coordinates) => feature({ type: 'LineString', coordinates }))))
    if (show && lines.length) this.fit(lines.flat(), bottomSpace)
  }

  setPosition(fix: Fix | null, follow: boolean, bottomSpace: number) {
    const source = this.map.getSource<GeoJSONSource>('accuracy')
    if (!fix) {
      this.marker.remove()
      source?.setData(fc([]))
      return
    }
    const at: [number, number] = [fix.lon, fix.lat]
    this.marker.setLngLat(at).addTo(this.map)
    source?.setData(fc([feature({ type: 'Polygon', coordinates: [circle(at, fix.accuracy)] })]))
    // In the middle of the part of the map that the panel leaves free.
    if (follow) this.map.easeTo({ center: at, offset: [0, -bottomSpace / 2], zoom: Math.max(this.map.getZoom(), 14.5), duration: 600 })
  }

  setHeading(deg: number | null) {
    this.marker.getElement().classList.toggle('has-heading', deg !== null)
    if (deg !== null) this.marker.setRotation(deg)
  }

  destroy() {
    this.map.remove()
  }
}
