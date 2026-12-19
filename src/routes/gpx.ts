import { newId, type LonLat, type ProfilePoint, type Route, type Track, type TrackKind } from './model'

/** Reads tracks and routes from a GPX file. Each <trkseg> or <rte> becomes one track. */
export function parseGpx(text: string, fileName: string): Route {
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.querySelector('parsererror')) throw new Error('This file is not valid GPX.')

  const tracks: Track[] = []
  const read = (nodes: Iterable<Element>): LonLat[] =>
    [...nodes]
      .map((n) => [Number(n.getAttribute('lon')), Number(n.getAttribute('lat'))] as LonLat)
      .filter(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat))

  const kindFromName = (name: string | null | undefined): TrackKind =>
    /abfahrt|descent|down/i.test(name ?? '') ? 'descent' : /aufstieg|ascent|up\b/i.test(name ?? '') ? 'ascent' : 'route'

  for (const trk of doc.getElementsByTagName('trk')) {
    const name = trk.getElementsByTagName('name')[0]?.textContent
    for (const seg of trk.getElementsByTagName('trkseg')) {
      const pts = read(seg.getElementsByTagName('trkpt'))
      if (pts.length >= 2) tracks.push({ id: newId('trk'), kind: kindFromName(name), points: simplify(pts, 3) })
    }
  }
  for (const rte of doc.getElementsByTagName('rte')) {
    const pts = read(rte.getElementsByTagName('rtept'))
    const name = rte.getElementsByTagName('name')[0]?.textContent
    if (pts.length >= 2) tracks.push({ id: newId('trk'), kind: kindFromName(name), points: simplify(pts, 3) })
  }
  if (!tracks.length) throw new Error('No tracks or routes found in this file.')

  const name =
    doc.querySelector('metadata > name')?.textContent?.trim() ||
    doc.getElementsByTagName('name')[0]?.textContent?.trim() ||
    fileName.replace(/\.gpx$/i, '')
  return { id: newId('route'), source: 'user', name, tracks }
}

/** Writes a route as GPX 1.1, one <trk> per track, with terrain heights. */
export function toGpx(route: Route, profiles: Map<string, ProfilePoint[]>): string {
  const esc = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`)
  const trks = route.tracks
    .map((t) => {
      const prof = profiles.get(t.id)
      const heightAt = (i: number) => {
        if (!prof?.length) return null
        // Nearest profile point to this vertex.
        const [lon, lat] = t.points[i]
        let best = prof[0]
        let bd = Infinity
        for (const p of prof) {
          const d = (p.lon - lon) ** 2 + (p.lat - lat) ** 2
          if (d < bd) {
            bd = d
            best = p
          }
        }
        return best.h
      }
      const pts = t.points
        .map(([lon, lat], i) => {
          const h = heightAt(i)
          return `      <trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}">${h === null ? '' : `<ele>${h.toFixed(1)}</ele>`}</trkpt>`
        })
        .join('\n')
      const label = t.kind === 'route' ? route.name : `${route.name} – ${t.kind === 'ascent' ? 'Ascent' : 'Descent'}`
      return `  <trk>\n    <name>${esc(label)}</name>\n    <trkseg>\n${pts}\n    </trkseg>\n  </trk>`
    })
    .join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Firn" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${esc(route.name)}</name></metadata>
${trks}
</gpx>
`
}

export function downloadText(fileName: string, text: string, type = 'application/gpx+xml') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Douglas–Peucker simplification (tolerance in metres) so recorded GPS tracks stay editable. */
function simplify(points: LonLat[], tolerance: number): LonLat[] {
  if (points.length < 3) return points
  const k = 111_320
  const cos = Math.cos((points[0][1] * Math.PI) / 180)
  const xy = points.map(([lon, lat]) => [lon * k * cos, lat * k])
  const keep = new Uint8Array(points.length)
  keep[0] = keep[points.length - 1] = 1
  const stack: [number, number][] = [[0, points.length - 1]]
  while (stack.length) {
    const [s, e] = stack.pop()!
    let maxD = 0
    let idx = -1
    const [x1, y1] = xy[s]
    const [x2, y2] = xy[e]
    const len = Math.hypot(x2 - x1, y2 - y1) || 1
    for (let i = s + 1; i < e; i++) {
      const [x, y] = xy[i]
      const d = Math.abs((y2 - y1) * x - (x2 - x1) * y + x2 * y1 - y2 * x1) / len
      if (d > maxD) {
        maxD = d
        idx = i
      }
    }
    if (maxD > tolerance && idx > 0) {
      keep[idx] = 1
      stack.push([s, idx], [idx, e])
    }
  }
  return points.filter((_, i) => keep[i])
}
