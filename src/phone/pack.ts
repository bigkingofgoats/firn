// An offline area: one file holding map tiles, heights, routes, lifts and names
// (written by scripts/phone/build-pack.mjs). It is kept in the browser's cache storage.

export interface AreaInfo {
  id: string
  name: string
  bytes: number
  hash: string
}

export type Point3 = [lon: number, lat: number, height: number]

export interface PackRoute {
  id: string
  summit: string | null
  summitAltitude: number | null
  name: string | null
  difficulty: string | null
  ascentTime: string | null
  ascent: number | null
  descent: number | null
  url: string | null
  lines: Point3[][]
}

export interface PackIndex {
  area: { id: string; name: string; west: number; south: number; east: number; north: number }
  minZoom: number
  maxZoom: { r: number; h: number }
  data: {
    routes: PackRoute[]
    lifts: { id: string; kind: string; name: string | null; tunnel: boolean; coords: [number, number][] }[]
    names: { kind: string; name: string; lat: number; lon: number; ele: number | null; tier: number }[]
  }
  tiles: Record<string, [offset: number, length: number]>
}

export type TileKind = 'r' | 'h'

const CACHE = 'firn-phone-areas'
const STORED = 'firn-phone-area'
const AREAS = import.meta.env.BASE_URL + 'phone/areas/'
const urlOf = (a: AreaInfo) => `${AREAS}${a.id}.firn?v=${a.hash}`

export async function listAreas(): Promise<AreaInfo[]> {
  const res = await fetch(AREAS + 'index.json', { cache: 'no-cache' })
  if (!res.ok) throw new Error(`Area list ${res.status}`)
  return res.json()
}

export function storedArea(): AreaInfo | null {
  try {
    return JSON.parse(localStorage.getItem(STORED) ?? 'null')
  } catch {
    return null
  }
}

/** Downloads an area. The previous version stays usable until the new one is complete. */
export async function downloadArea(area: AreaInfo, onProgress: (share: number) => void) {
  void navigator.storage?.persist?.() // ask Android not to clear the map when space runs low
  const res = await fetch(urlOf(area), { cache: 'no-store' })
  if (!res.ok || !res.body) throw new Error(`Map download ${res.status}`)
  const parts: BlobPart[] = []
  let got = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    got += value.length
    onProgress(Math.min(1, got / area.bytes))
  }
  if (got !== area.bytes) throw new Error(`Map file incomplete: ${got} of ${area.bytes} bytes`)
  const cache = await caches.open(CACHE)
  await cache.put(urlOf(area), new Response(new Blob(parts)))
  localStorage.setItem(STORED, JSON.stringify(area))
  const keep = new URL(urlOf(area), location.href).href
  for (const old of await cache.keys()) if (old.url !== keep) await cache.delete(old)
}

export async function openStored(area: AreaInfo): Promise<Pack | null> {
  const hit = await (await caches.open(CACHE)).match(urlOf(area))
  if (!hit) return null
  const blob = await hit.blob()
  const head = new DataView(await blob.slice(0, 8).arrayBuffer())
  if (blob.size !== area.bytes || head.getUint32(0) !== 0x4649524e) return null // 'FIRN'
  const length = head.getUint32(4, true)
  return new Pack(blob, JSON.parse(await blob.slice(8, 8 + length).text()), 8 + length)
}

const HEIGHT_TILES_KEPT = 16

export class Pack {
  private heights = new Map<string, Promise<ImageData>>()
  readonly index: PackIndex
  private blob: Blob
  private start: number

  constructor(blob: Blob, index: PackIndex, start: number) {
    this.blob = blob
    this.index = index
    this.start = start
  }

  private part(key: string) {
    const at = this.index.tiles[key]
    return at ? this.blob.slice(this.start + at[0], this.start + at[0] + at[1], 'image/webp') : null
  }

  /** Tile picture. Where the area has no such detail, the matching piece of a coarser tile. */
  async tile(kind: TileKind, z: number, x: number, y: number): Promise<ImageBitmap | ArrayBuffer | null> {
    for (let up = 0; z - up >= this.index.minZoom; up++) {
      const part = this.part(`${kind}/${z - up}/${x >> up}/${y >> up}`)
      if (!part) continue
      if (!up) return part.arrayBuffer()
      const size = 256 / 2 ** up
      if (size < 1) return null
      const left = (x % 2 ** up) * size
      const top = (y % 2 ** up) * size
      return createImageBitmap(part, left, top, size, size, {
        resizeWidth: 256,
        resizeHeight: 256,
        // Heights are coded in the colours, so they must not be blended.
        resizeQuality: kind === 'h' ? 'pixelated' : 'medium',
        colorSpaceConversion: 'none',
        premultiplyAlpha: kind === 'h' ? 'none' : 'default',
      })
    }
    return null
  }

  /** Ground height in metres from the map (GPS heights are off by tens of metres). */
  async heightAt(lon: number, lat: number): Promise<number | null> {
    const z = this.index.maxZoom.h
    const n = 2 ** z
    const fx = ((lon + 180) / 360) * n
    const fy = ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n
    const key = `h/${z}/${Math.floor(fx)}/${Math.floor(fy)}`
    const part = this.part(key)
    if (!part) return null
    let image = this.heights.get(key)
    if (!image) {
      image = createImageBitmap(part, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }).then((bmp) => {
        const ctx = new OffscreenCanvas(256, 256).getContext('2d', { willReadFrequently: true })!
        ctx.drawImage(bmp, 0, 0)
        return ctx.getImageData(0, 0, 256, 256)
      })
      if (this.heights.size >= HEIGHT_TILES_KEPT) this.heights.delete(this.heights.keys().next().value!)
      this.heights.set(key, image)
    }
    const { data } = await image
    const i = (Math.floor((fy % 1) * 256) * 256 + Math.floor((fx % 1) * 256)) * 4
    return data[i] * 256 + data[i + 1] + data[i + 2] / 256 - 32768
  }

  contains(lon: number, lat: number) {
    const a = this.index.area
    return lon > a.west && lon < a.east && lat > a.south && lat < a.north
  }
}
