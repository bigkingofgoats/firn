// The dark surroundings of the relief map: a navy veil over the terrain outside the app region,
// getting deeper with distance, like the dark frame around a printed relief map.
import { Rectangle, SingleTileImageryProvider } from 'cesium'
import { REGION } from '../config/region'

/** The navy of the frame (also the globe colour beyond it). */
export const SURROUND_NAVY = '#0a101b'

/** How far the surroundings reach around the region, in degrees. */
const REACH = 0.45

export const SURROUND_RECT = Rectangle.fromDegrees(
  REGION.west - REACH,
  REGION.south - REACH,
  REGION.east + REACH,
  REGION.north + REACH,
)

// Same rounded rectangle as the tile renderer's edge fade (scripts/relief/common.mjs).
const LAT0 = (REGION.south + REGION.north) / 2
const M_LON = 111320 * Math.cos((LAT0 * Math.PI) / 180)
const M_LAT = 110574
const HALF_W = ((REGION.east - REGION.west) / 2) * M_LON
const HALF_H = ((REGION.north - REGION.south) / 2) * M_LAT
const C_LON = (REGION.west + REGION.east) / 2
const CORNER = 3000

/** Metres outside the region's rounded border (negative inside). */
function outside(lat: number, lon: number) {
  const qx = Math.abs((lon - C_LON) * M_LON) - (HALF_W - CORNER)
  const qy = Math.abs((lat - LAT0) * M_LAT) - (HALF_H - CORNER)
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - CORNER
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Navy veil as one image over SURROUND_RECT: light next to the map, opaque at the far edge. */
export function surroundVeil(): SingleTileImageryProvider {
  const W = 512
  const H = 512
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  const img = ctx.createImageData(W, H)
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(SURROUND_NAVY.slice(i, i + 2), 16))
  const west = REGION.west - REACH
  const east = REGION.east + REACH
  const south = REGION.south - REACH
  const north = REGION.north + REACH
  // Distance (m) from the region border to the edge of the veil, along the shorter axis.
  const far = REACH * M_LAT
  for (let y = 0; y < H; y++) {
    const lat = north - ((y + 0.5) / H) * (north - south)
    for (let x = 0; x < W; x++) {
      const lon = west + ((x + 0.5) / W) * (east - west)
      const d = outside(lat, lon)
      // Inside the region the relief map covers the veil anyway; keep it at the near value.
      const a = 0.52 + 0.46 * smooth(0, far * 0.9, d)
      const o = (y * W + x) * 4
      img.data[o] = r
      img.data[o + 1] = g
      img.data[o + 2] = b
      img.data[o + 3] = Math.round(a * 255)
    }
  }
  ctx.putImageData(img, 0, 0)
  return new SingleTileImageryProvider({
    url: canvas.toDataURL('image/png'),
    rectangle: SURROUND_RECT,
    tileWidth: W,
    tileHeight: H,
  })
}
