// swisstopo's approximate formulas (accurate to about 1 m) for converting
// WGS84 to the Swiss LV95 grid.
// Source: swisstopo, "Approximate formulas for the transformation between Swiss
// projection coordinates and WGS84".

function aux(lat: number, lon: number) {
  const phi = (lat * 3600 - 169028.66) / 10000
  const lambda = (lon * 3600 - 26782.5) / 10000
  return { phi, lambda }
}

export function toLV95(lat: number, lon: number): { e: number; n: number } {
  const { phi, lambda } = aux(lat, lon)
  const e =
    2600072.37 +
    211455.93 * lambda -
    10938.51 * lambda * phi -
    0.36 * lambda * phi ** 2 -
    44.54 * lambda ** 3
  const n =
    1200147.07 +
    308807.95 * phi +
    3745.25 * lambda ** 2 +
    76.63 * phi ** 2 -
    194.56 * lambda ** 2 * phi +
    119.79 * phi ** 3
  return { e, n }
}


export function formatLV95(lat: number, lon: number): string {
  const { e, n } = toLV95(lat, lon)
  const fmt = (v: number) => Math.round(v).toLocaleString('de-CH')
  return `${fmt(e)} / ${fmt(n)}`
}
