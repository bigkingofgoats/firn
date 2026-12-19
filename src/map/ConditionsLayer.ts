import {
  Cartesian2,
  Cartesian3,
  Color,
  ColorMaterialProperty,
  CustomDataSource,
  DistanceDisplayCondition,
  HeightReference,
  LabelStyle,
  PolygonHierarchy,
  VerticalOrigin,
  type Viewer,
} from 'cesium'
import { DANGER, mainRating, type RegionBulletin } from '../conditions/bulletin'
import type { StationReading } from '../conditions/stations'

/** Danger-level regions from the bulletin and SLF station markers. */
export class ConditionsLayer {
  private viewer: Viewer
  private regions = new CustomDataSource('danger-regions')
  private stations = new CustomDataSource('stations')

  constructor(viewer: Viewer) {
    this.viewer = viewer
    this.regions.show = false
    void viewer.dataSources.add(this.regions)
    void viewer.dataSources.add(this.stations)
  }

  setBulletin(bulletins: RegionBulletin[]) {
    this.regions.entities.removeAll()
    for (const b of bulletins) {
      const r = mainRating(b)
      const color = Color.fromCssColorString(r ? DANGER[r.value].color : '#9aa4ae')
      b.polygons.forEach((ring, i) => {
        const positions = Cartesian3.fromDegreesArray(ring.flat())
        this.regions.entities.add({
          id: `danger:${b.regionId}:${i}`,
          polygon: {
            hierarchy: new PolygonHierarchy(positions),
            material: new ColorMaterialProperty(color.withAlpha(0.07)),
          },
          polyline: {
            positions,
            width: 2.5,
            clampToGround: true,
            material: color.withAlpha(0.9),
          },
        })
      })
    }
  }

  setRegionsVisible(v: boolean) {
    this.regions.show = v
  }

  regionForEntity(picked: unknown): string | null {
    const id = (picked as { id?: unknown })?.id
    return typeof id === 'string' && id.startsWith('danger:') ? id.split(':')[1] : null
  }

  setStations(readings: StationReading[]) {
    this.stations.entities.removeAll()
    for (const r of readings) {
      const s = r.station
      const snow = s.type === 'SNOW_FLAT'
      const value = snow
        ? r.snow != null
          ? `${Math.round(r.snow)} cm`
          : '–'
        : r.wind != null
          ? `${Math.round(r.wind)} km/h`
          : '–'
      this.stations.entities.add({
        id: `station:${s.code}`,
        position: Cartesian3.fromDegrees(s.lon, s.lat),
        point: {
          pixelSize: 9,
          color: Color.fromCssColorString(snow ? '#e9f6ff' : '#9fb4ff'),
          outlineColor: Color.fromCssColorString('#0b1320'),
          outlineWidth: 2,
          heightReference: HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: value,
          font: '600 13px "IBM Plex Sans Variable", sans-serif',
          fillColor: Color.WHITE,
          outlineColor: Color.fromCssColorString('#0b1320'),
          outlineWidth: 3,
          style: LabelStyle.FILL_AND_OUTLINE,
          verticalOrigin: VerticalOrigin.BOTTOM,
          pixelOffset: new Cartesian2(0, -9),
          heightReference: HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          distanceDisplayCondition: new DistanceDisplayCondition(0, 30000),
        },
      })
    }
  }

  setStationsVisible(v: boolean) {
    this.stations.show = v
  }

  stationForEntity(picked: unknown): string | null {
    const id = (picked as { id?: unknown })?.id
    return typeof id === 'string' && id.startsWith('station:') ? id.slice(8) : null
  }

  destroy() {
    if (this.viewer.isDestroyed()) return
    this.viewer.dataSources.remove(this.regions, true)
    this.viewer.dataSources.remove(this.stations, true)
  }
}
