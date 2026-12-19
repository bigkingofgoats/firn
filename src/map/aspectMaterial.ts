import { Color, Material } from 'cesium'
import { ASPECTS } from './slope'

/**
 * Globe material that tints slopes by the direction they face (8 sectors), blended over
 * the imagery. Flat ground stays untinted, fading in between `minSlope - 4°` and `minSlope`.
 * Uses Cesium's per-vertex terrain normals, so detail depends on the terrain tiles loaded.
 */
export function createAspectMaterial(minSlopeDeg: number, opacity: number) {
  return new Material({ fabric: aspectFabric(minSlopeDeg, opacity), translucent: true })
}

export function aspectFabric(minSlopeDeg: number, opacity: number) {
  const rgb = ASPECTS.map((a) => {
    const c = Color.fromCssColorString(a.color)
    return `vec3(${c.red.toFixed(3)}, ${c.green.toFixed(3)}, ${c.blue.toFixed(3)})`
  })
  // GLSL ES has no constant array initialisers in all drivers, so pick the colour by index.
  const pick = rgb.map((c, i) => `if (sector == ${i}) return ${c};`).join('\n  ')

  const source = `
uniform float minSlope;
uniform float opacity;

vec3 aspectColor(int sector) {
  ${pick}
  return vec3(1.0);
}

czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material m = czm_getDefaultMaterial(materialInput);
  // Cesium: aspect 0 = east, counter-clockwise. Convert to a compass bearing (0 = north, clockwise).
  float bearing = mod(czm_piOverTwo - materialInput.aspect + czm_twoPi, czm_twoPi);
  int sector = int(mod(floor(bearing / (czm_pi / 4.0) + 0.5), 8.0));
  float fade = smoothstep(minSlope - 0.07, minSlope, materialInput.slope);
  m.diffuse = aspectColor(sector);
  m.alpha = opacity * fade;
  return m;
}`

  return { type: 'AspectSectors', uniforms: { minSlope: (minSlopeDeg * Math.PI) / 180, opacity }, source }
}
