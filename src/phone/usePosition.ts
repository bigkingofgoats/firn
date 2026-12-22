import { useEffect, useState } from 'react'
import type { Fix } from './PhoneMap'

export type GpsState = { status: 'off' | 'searching' | 'on' | 'denied' | 'unavailable'; fix: Fix | null }

/** GPS position while `active`. Works without a network; the first fix can take a minute then. */
export function usePosition(active: boolean): GpsState {
  const [state, setState] = useState<GpsState>({ status: 'off', fix: null })
  useEffect(() => {
    if (!active) return setState({ status: 'off', fix: null })
    if (!navigator.geolocation) return setState({ status: 'unavailable', fix: null })
    setState({ status: 'searching', fix: null })
    const id = navigator.geolocation.watchPosition(
      ({ coords, timestamp }) => setState({ status: 'on', fix: { lon: coords.longitude, lat: coords.latitude, accuracy: coords.accuracy, time: timestamp } }),
      // Without a signal the last position would look current, so it is taken away.
      (err) => setState({ status: err.code === err.PERMISSION_DENIED ? 'denied' : 'searching', fix: null }),
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 30_000 },
    )
    return () => navigator.geolocation.clearWatch(id)
  }, [active])
  return state
}

/** Direction the top of the phone points to, clockwise from north. */
export function watchCompass(onHeading: (deg: number) => void) {
  let last = -999
  const listen = (e: DeviceOrientationEvent) => {
    if (e.alpha === null || !e.absolute) return
    const deg = (360 - e.alpha + (screen.orientation?.angle ?? 0)) % 360
    if (Math.abs(((deg - last + 540) % 360) - 180) < 2) return
    last = deg
    onHeading(deg)
  }
  window.addEventListener('deviceorientationabsolute', listen as EventListener)
  return () => window.removeEventListener('deviceorientationabsolute', listen as EventListener)
}
