import { Material } from 'cesium'
import { CAMERA_MARGIN, REGION } from '../config/region'
import { DANGER, type RegionBulletin } from '../conditions/bulletin'
import { ASPECTS } from './slope'

// Lookup texture: rows 1..SIZE-1 of the image hold the warning-region index of each ~50 m cell
// (north at the top), row 0 holds each region's avalanche-problem rules. A texture keeps the
// shader small: compiling the polygons into the shader broke on some GPUs.
const SIZE = 1024
const MASK_H = SIZE - 1
const MAX_PROBLEMS = 4
const W0 = REGION.west - CAMERA_MARGIN
const S0 = REGION.south - CAMERA_MARGIN
const DLON = REGION.east - REGION.west + 2 * CAMERA_MARGIN
const DLAT = REGION.north - REGION.south + 2 * CAMERA_MARGIN

// Cesium caches materials by type name, so each compiled bulletin gets its own name.
let serial = 0

/** Region index (1-based) per cell, filled scanline by scanline (no anti-aliasing, unlike canvas paths). */
function rasterise(bulletins: RegionBulletin[], data: Uint8ClampedArray) {
  bulletins.forEach((b, i) => {
    const id = i + 1
    for (let row = 0; row < MASK_H; row++) {
      const lat = S0 + ((MASK_H - row - 0.5) / MASK_H) * DLAT
      const xs: number[] = []
      for (const ring of b.polygons)
        for (let k = 0, j = ring.length - 1; k < ring.length; j = k++) {
          const [x1, y1] = ring[k]
          const [x2, y2] = ring[j]
          if (y1 > lat !== y2 > lat) xs.push(x1 + ((lat - y1) * (x2 - x1)) / (y2 - y1))
        }
      xs.sort((a, b) => a - b)
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const from = Math.max(0, Math.ceil(((xs[k] - W0) / DLON) * SIZE - 0.5))
        const to = Math.min(SIZE - 1, Math.floor(((xs[k + 1] - W0) / DLON) * SIZE - 0.5))
        for (let col = from; col <= to; col++) data[((row + 1) * SIZE + col) * 4] = id
      }
    }
  })
}

function lookupTexture(bulletins: RegionBulletin[]) {
  const canvas = document.createElement('canvas')
  canvas.width = SIZE
  canvas.height = SIZE
  const ctx = canvas.getContext('2d')!
  const img = ctx.createImageData(SIZE, SIZE)
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255
  rasterise(bulletins, img.data)
  // Rules row: per region, up to four problems as (aspect bits, lower/100 m, upper/100 m or 255).
  bulletins.forEach((b, i) => {
    b.problems
      .filter((p) => (DANGER[p.rating]?.level ?? 0) > 0 && p.aspects.length)
      .slice(0, MAX_PROBLEMS)
      .forEach((p, k) => {
        const o = ((i + 1) * MAX_PROBLEMS + k) * 4
        img.data[o] = p.aspects.reduce((bits, a) => bits | (1 << ASPECTS.findIndex((s) => s.id === a)), 0)
        img.data[o + 1] = p.lower == null ? 0 : Math.round(p.lower / 100)
        img.data[o + 2] = p.upper == null ? 255 : Math.round(p.upper / 100)
      })
  })
  ctx.putImageData(img, 0, 0)
  return canvas.toDataURL('image/png')
}

/**
 * Globe material for "critical" terrain from today's avalanche bulletin. Steepness comes from
 * swisstopo's slope classes (shown as imagery underneath, 10 m terrain like SLF uses); this
 * material dims everything outside the aspects and elevations of today's avalanche problems,
 * so the slope colours stay vivid only where a problem applies. (Cesium's own per-vertex slope
 * follows 1–3 m micro-relief and reads far too steep for avalanche terrain, so it isn't used.)
 */
export function createCriticalMaterial(bulletins: RegionBulletin[], dim = 0.62) {
  return new Material({ fabric: criticalFabric(bulletins, dim), translucent: true })
}

export function criticalFabric(bulletins: RegionBulletin[], dim = 0.62) {
  const usable = bulletins.slice(0, SIZE / MAX_PROBLEMS - 2)
  const source = `
uniform sampler2D lookup;
uniform float dim;

czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material m = czm_getDefaultMaterial(materialInput);
  m.diffuse = vec3(0.039, 0.063, 0.106); // the navy of the map frame
  m.alpha = dim;
  // Flat ground has no meaningful aspect: it gets an even, lighter dim, blended in softly so
  // there are no hard-edged patches where the terrain flattens out.
  float flatness = 1.0 - smoothstep(0.10, 0.30, materialInput.slope);
  float flatDim = dim * 0.5;
  if (flatness > 0.999) { m.alpha = flatDim; return m; }

  vec3 world = (czm_inverseView * vec4(-materialInput.positionToEyeEC, 1.0)).xyz;
  float p = length(world.xy);
  float phi = atan(world.z, p * (1.0 - 0.00669438));
  float lon = degrees(atan(world.y, world.x));
  float lat = degrees(phi);
  // Height above the ellipsoid (= sea level for swisstopo terrain). materialInput.height is not
  // reliable across terrain tiles, so it is computed from the position.
  float sinPhi = sin(phi);
  float h = p / cos(phi) - 6378137.0 / sqrt(1.0 - 0.00669438 * sinPhi * sinPhi);
  vec2 uv = vec2((lon - ${W0.toFixed(6)}) / ${DLON.toFixed(6)}, (lat - ${S0.toFixed(6)}) / ${DLAT.toFixed(6)});
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x >= 1.0 || uv.y >= 1.0) { m.alpha = mix(dim, flatDim, flatness); return m; }

  // Cesium uploads the image flipped, so texel row 0 is the image's bottom (south) row.
  ivec2 cell = ivec2(int(uv.x * ${SIZE}.0), int(uv.y * ${MASK_H}.0));
  int region = int(texelFetch(lookup, cell, 0).r * 255.0 + 0.5);
  if (region == 0) { m.alpha = mix(dim, flatDim, flatness); return m; }

  float bearing = mod(czm_piOverTwo - materialInput.aspect + czm_twoPi, czm_twoPi);
  int sector = int(mod(floor(bearing / (czm_pi / 4.0) + 0.5), 8.0));
  for (int k = 0; k < ${MAX_PROBLEMS}; k++) {
    vec4 rule = texelFetch(lookup, ivec2(region * ${MAX_PROBLEMS} + k, ${MASK_H}), 0);
    int bits = int(rule.r * 255.0 + 0.5);
    if (bits == 0) continue;
    float lower = floor(rule.g * 255.0 + 0.5) * 100.0;
    float upperCode = floor(rule.b * 255.0 + 0.5);
    float upper = upperCode >= 255.0 ? 1.0e6 : upperCode * 100.0;
    if (((bits >> sector) & 1) == 1 && h >= lower && h < upper) {
      m.alpha = 0.0;
      break;
    }
  }
  m.alpha = mix(m.alpha, flatDim, flatness);
  return m;
}`

  return { type: `CriticalTerrain${++serial}`, uniforms: { lookup: lookupTexture(usable), dim }, source }
}
