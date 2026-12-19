// MeteoSwiss-based forecast via Open-Meteo, downscaled to a given elevation.
export interface ForecastDay {
  date: string
  code: number
  tMax: number
  tMin: number
  /** cm */
  snowfall: number
  /** mm */
  precipitation: number
  wind: number
  gust: number
  windDir: number
  sunHours: number
  /** Highest and lowest freezing level of the day, m. */
  freezingMax: number
  freezingMin: number
}

export interface Forecast {
  lat: number
  lon: number
  elevation: number
  days: ForecastDay[]
}

const DAILY = 'weather_code,temperature_2m_max,temperature_2m_min,snowfall_sum,precipitation_sum,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant,sunshine_duration'

export async function loadForecast(lat: number, lon: number, elevation: number): Promise<Forecast> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
    `&elevation=${Math.round(elevation)}&daily=${DAILY}&hourly=freezing_level_height&timezone=Europe%2FZurich&forecast_days=4`
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Forecast: HTTP ${res.status}`)
  const j = await res.json()
  const d = j.daily
  const fl: number[] = j.hourly.freezing_level_height
  return {
    lat,
    lon,
    elevation,
    days: d.time.map((date: string, i: number) => {
      const hours = fl.slice(i * 24, i * 24 + 24).filter((v) => v != null)
      return {
        date,
        code: d.weather_code[i],
        tMax: d.temperature_2m_max[i],
        tMin: d.temperature_2m_min[i],
        snowfall: d.snowfall_sum[i],
        precipitation: d.precipitation_sum[i],
        wind: d.wind_speed_10m_max[i],
        gust: d.wind_gusts_10m_max[i],
        windDir: d.wind_direction_10m_dominant[i],
        sunHours: (d.sunshine_duration[i] ?? 0) / 3600,
        freezingMax: hours.length ? Math.max(...hours) : NaN,
        freezingMin: hours.length ? Math.min(...hours) : NaN,
      }
    }),
  }
}

/** WMO weather codes, short labels. */
export function weatherLabel(code: number) {
  if (code === 0) return 'Clear'
  if (code <= 2) return 'Partly cloudy'
  if (code === 3) return 'Overcast'
  if (code <= 48) return 'Fog'
  if (code <= 57) return 'Drizzle'
  if (code <= 67) return 'Rain'
  if (code <= 77) return 'Snow'
  if (code <= 82) return 'Showers'
  if (code <= 86) return 'Snow showers'
  return 'Thunderstorm'
}

export function weatherIcon(code: number) {
  if (code === 0) return '☀'
  if (code <= 2) return '⛅'
  if (code === 3) return '☁'
  if (code <= 48) return '🌫'
  if (code <= 67 || (code >= 80 && code <= 82)) return '🌧'
  if (code <= 77 || code === 85 || code === 86) return '❄'
  return '⛈'
}
