// Recorded tours, kept on the phone in IndexedDB. Every point is written as it arrives, so an
// empty battery or a closed app loses a few metres at most.
import type { TourInfo, TrackPoint } from './recorder.ts'

const done = <T>(req: IDBRequest<T>) => new Promise<T>((ok, fail) => {
  req.onsuccess = () => ok(req.result)
  req.onerror = () => fail(req.error)
})

let opened: Promise<IDBDatabase> | null = null
function db() {
  opened ??= (() => {
    const req = indexedDB.open('firn-tours', 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore('tours', { keyPath: 'id' })
      req.result.createObjectStore('points', { autoIncrement: true }).createIndex('tour', 'tour')
    }
    return done(req)
  })()
  opened.catch(() => (opened = null))
  return opened
}

async function write(change: (tours: IDBObjectStore, points: IDBObjectStore) => void) {
  const tx = (await db()).transaction(['tours', 'points'], 'readwrite')
  const finished = new Promise<void>((ok, fail) => {
    tx.oncomplete = () => ok()
    tx.onabort = tx.onerror = () => fail(tx.error)
  })
  change(tx.objectStore('tours'), tx.objectStore('points'))
  return finished
}

export const saveTour = (info: TourInfo, point?: TrackPoint | null) => write((tours, points) => {
  tours.put(info)
  if (point) points.add({ ...point, tour: info.id })
})

export async function listTours(): Promise<TourInfo[]> {
  const all: TourInfo[] = await done((await db()).transaction('tours').objectStore('tours').getAll())
  return all.sort((a, b) => b.started - a.started)
}

export async function loadPoints(id: string): Promise<TrackPoint[]> {
  return done((await db()).transaction('points').objectStore('points').index('tour').getAll(id))
}

export const deleteTour = (id: string) => write((tours, points) => {
  tours.delete(id)
  const req = points.index('tour').openKeyCursor(id)
  req.onsuccess = () => {
    if (!req.result) return
    points.delete(req.result.primaryKey)
    req.result.continue()
  }
})
