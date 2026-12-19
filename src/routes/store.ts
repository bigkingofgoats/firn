import { useSyncExternalStore } from 'react'
import type { Route } from './model'

// The user's own routes live in this browser's localStorage until accounts arrive (Phase 7).
const KEY = 'firn.routes.v1'

let routes: Route[] = load()
const listeners = new Set<() => void>()

function load(): Route[] {
  try {
    const raw = localStorage.getItem(KEY)
    const parsed = raw ? (JSON.parse(raw) as Route[]) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function commit(next: Route[]) {
  routes = next
  try {
    localStorage.setItem(KEY, JSON.stringify(routes))
  } catch (err) {
    console.warn('Could not save routes', err)
  }
  listeners.forEach((l) => l())
}

export const routeStore = {
  all: () => routes,
  get: (id: string) => routes.find((r) => r.id === id),
  save(route: Route) {
    const stamped = { ...route, updatedAt: Date.now(), createdAt: route.createdAt ?? Date.now() }
    const i = routes.findIndex((r) => r.id === route.id)
    commit(i >= 0 ? routes.map((r) => (r.id === route.id ? stamped : r)) : [stamped, ...routes])
    return stamped
  },
  remove(id: string) {
    commit(routes.filter((r) => r.id !== id))
  },
  subscribe(l: () => void) {
    listeners.add(l)
    return () => listeners.delete(l)
  },
}

export function useMyRoutes() {
  return useSyncExternalStore(routeStore.subscribe, routeStore.all)
}
