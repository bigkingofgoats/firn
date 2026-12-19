import { Rectangle, type Cesium3DTileset } from 'cesium'

/** Cesium's "outside the view" plane mask (CullingVolume.MASK_OUTSIDE, missing from its type definitions). */
const MASK_OUTSIDE = 0xffffffff

/**
 * Skips the tiles of a tileset that lie entirely inside a rectangle.
 *
 * Cesium's clipping polygons never cull whole tiles: tiles fully inside the clipped area are still
 * loaded, prepared and drawn every frame, and only discarded pixel by pixel. For swisstopo's
 * buildings, hidden inside the region where our own buildings are, that cost ~12 ms of processor
 * time per frame. Tiles crossing the rectangle's edge are kept, and the clipping still trims them,
 * so what is on screen does not change.
 */
export function skipTilesInside(tileset: Cesium3DTileset, inside: Rectangle) {
  ;(tileset as unknown as { _firnSkip?: Rectangle })._firnSkip = inside
  const root = (tileset as unknown as { root?: object }).root
  if (root) patchTileClass(Object.getPrototypeOf(root))
}

interface TileLike {
  _tileset: { _firnSkip?: Rectangle }
  boundingVolume: {
    rectangle?: Rectangle
    boundingVolume?: { computeCorners?: () => unknown[] }
    boundingSphere?: unknown
  }
  _firnInside?: boolean
}

const patched = new WeakSet<object>()
const scratch = new Rectangle()

function patchTileClass(proto: { visibility: (...args: unknown[]) => number }) {
  if (patched.has(proto)) return
  patched.add(proto)
  const original = proto.visibility
  proto.visibility = function (this: TileLike, ...args: unknown[]) {
    const skip = this._tileset._firnSkip
    if (skip) {
      // A tile's bounding volume never changes, so the answer is worked out once per tile.
      if (this._firnInside === undefined) this._firnInside = tileInside(this, skip)
      if (this._firnInside) return MASK_OUTSIDE
    }
    return original.apply(this, args)
  }
}

function tileInside(tile: TileLike, skip: Rectangle): boolean {
  const bv = tile.boundingVolume
  let rect = bv.rectangle
  if (!rect) {
    const corners = bv.boundingVolume?.computeCorners?.()
    if (!corners) return false
    rect = Rectangle.fromCartesianArray(corners as never, undefined, scratch)
  }
  return rect.west >= skip.west && rect.east <= skip.east && rect.south >= skip.south && rect.north <= skip.north
}
