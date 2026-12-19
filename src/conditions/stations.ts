// SLF IMIS stations in and near the map area (codes from measurement-api.slf.ch/public/api/imis/stations).
export interface Station {
  code: string
  name: string
  lon: number
  lat: number
  elevation: number
  /** SNOW_FLAT stations measure snow depth; WIND stations sit on ridges and measure wind. */
  type: 'SNOW_FLAT' | 'WIND'
  area: string
}

export const STATIONS: Station[] = [
  { code: 'FIR2', name: 'Schmidigen-Bidmeren (First)', lon: 8.0644, lat: 46.66878, elevation: 2111, type: 'SNOW_FLAT', area: 'First' },
  { code: 'SCH2', name: 'Türliboden (Schilthorn)', lon: 7.83473, lat: 46.57692, elevation: 2332, type: 'SNOW_FLAT', area: 'Schilthorn' },
  { code: 'MAE2', name: 'Itramen (Männlichen)', lon: 7.94354, lat: 46.61865, elevation: 2162, type: 'SNOW_FLAT', area: 'Männlichen' },
  { code: 'LHO2', name: 'Russisprung (Lauberhorn)', lon: 7.94374, lat: 46.58279, elevation: 2150, type: 'SNOW_FLAT', area: 'Kleine Scheidegg' },
  { code: 'SCH1', name: 'Schilthorn summit', lon: 7.8352, lat: 46.55731, elevation: 2996, type: 'WIND', area: 'Schilthorn' },
  { code: 'MAN1', name: 'Männlichen', lon: 7.93807, lat: 46.61812, elevation: 2341, type: 'WIND', area: 'Männlichen' },
  { code: 'SWM1', name: 'Schwarzmönch', lon: 7.92754, lat: 46.55137, elevation: 2673, type: 'WIND', area: 'Jungfrau' },
]

export interface StationReading {
  station: Station
  time: Date
  /** Snow depth, cm. */
  snow?: number
  /** Change in snow depth over the last ~24 h, cm (new snow minus settling). */
  snowChange24h?: number
  airTemp?: number
  /** km/h */
  wind?: number
  gust?: number
  /** Degrees, where the wind comes from. */
  windDir?: number
  /** Snow surface temperature, °C. */
  surfaceTemp?: number
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

/** Latest reading from one station (the last ~24 h of half-hourly values come back). */
export async function loadStation(station: Station): Promise<StationReading> {
  const res = await fetch(`/api/slf-measure/imis/station/${station.code}/measurements`)
  if (!res.ok) throw new Error(`SLF station ${station.code}: HTTP ${res.status}`)
  const rows: Record<string, unknown>[] = await res.json()
  rows.sort((a, b) => String(a.measure_date).localeCompare(String(b.measure_date)))
  // Latest row that has data; some fields arrive late.
  const last = [...rows].reverse().find((r) => num(r.TA_30MIN_MEAN) != null || num(r.HS) != null) ?? rows[rows.length - 1]
  if (!last) throw new Error(`SLF station ${station.code}: no data`)
  const time = new Date(String(last.measure_date))
  const dayAgo = rows.find((r) => num(r.HS) != null && time.getTime() - new Date(String(r.measure_date)).getTime() <= 24.5 * 3600e3)
  const snow = num(last.HS)
  const ms = (v: unknown) => (num(v) == null ? undefined : (num(v) as number) * 3.6)
  return {
    station,
    time,
    snow,
    snowChange24h: snow != null && dayAgo && num(dayAgo.HS) != null ? snow - (dayAgo.HS as number) : undefined,
    airTemp: num(last.TA_30MIN_MEAN),
    wind: ms(last.VW_30MIN_MEAN),
    gust: ms(last.VW_30MIN_MAX),
    windDir: num(last.DW_30MIN_MEAN),
    surfaceTemp: num(last.TSS_30MIN_MEAN),
  }
}

export const compass = (deg: number) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round((((deg % 360) + 360) % 360) / 45) % 8]
