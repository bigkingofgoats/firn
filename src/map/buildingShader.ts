// Buildings as a clay model: one warm tone for walls, snow (winter) or darker clay (summer) on
// the roofs. With the map's fixed light, they are shaded by the same soft north-west light that
// is painted into the relief, so they sit in the map instead of on top of it. With the real sun
// on, Cesium lights them from the sun instead.
import { CustomShader, LightingModel, UniformType } from 'cesium'
import type { Season } from './MapEngine'

const WALL = [0.74, 0.64, 0.53] // warm clay, clearly darker than snow
const WALL_SHADE = [0.2, 0.2, 0.25] // cool shadow like the relief's
const SNOW = [0.95, 0.97, 0.99]
const SNOW_SHADE = [0.42, 0.49, 0.6]
const ROOF_SUMMER = [0.68, 0.62, 0.56]
const ROOF_SUMMER_SHADE = [0.24, 0.24, 0.29]

const vec3 = (c: number[]) => `vec3(${c.map((v) => v.toFixed(3)).join(', ')})`

function source(fixedLight: boolean) {
  return /* glsl */ `
void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
  vec3 posEC = fsInput.attributes.positionEC;
  // Flat face normal from screen derivatives (the facets of a building are flat anyway).
  vec3 nEC = normalize(cross(dFdx(posEC), dFdy(posEC)));
  // Local up, east and north at this point, in eye space.
  vec3 posWC = (czm_inverseView * vec4(posEC, 1.0)).xyz;
  vec3 upWC = normalize(posWC);
  vec3 eastWC = normalize(cross(vec3(0.0, 0.0, 1.0), upWC));
  vec3 northWC = cross(upWC, eastWC);
  vec3 upEC = normalize((czm_view * vec4(upWC, 0.0)).xyz);
  if (dot(nEC, normalize(-posEC)) < 0.0) nEC = -nEC; // face the viewer
  float upness = dot(nEC, upEC);

  // Roofs: faces tilted less than ~65° from horizontal.
  float roof = smoothstep(0.35, 0.5, upness);
  vec3 wallLit = ${vec3(WALL)};
  vec3 wallShade = ${vec3(WALL_SHADE)};
  vec3 roofLit = mix(${vec3(ROOF_SUMMER)}, ${vec3(SNOW)}, u_snow);
  vec3 roofShade = mix(${vec3(ROOF_SUMMER_SHADE)}, ${vec3(SNOW_SHADE)}, u_snow);

  ${
    fixedLight
      ? `
  // The map's light: mainly from the north-west, 42° up, plus soft fill lights (as in the relief).
  vec3 l1 = normalize(-0.7071 * eastWC + 0.7071 * northWC) * 0.743 + upWC * 0.669;
  vec3 l2 = normalize(-eastWC) * 0.574 + upWC * 0.819;
  vec3 l3 = normalize(-0.1736 * eastWC + 0.9848 * northWC) * 0.574 + upWC * 0.819;
  vec3 nWC = normalize((czm_inverseView * vec4(nEC, 0.0)).xyz);
  float light = 0.62 * max(0.0, dot(nWC, l1)) + 0.16 * max(0.0, dot(nWC, l2)) + 0.14 * max(0.0, dot(nWC, l3)) + 0.08;
  light = clamp(light / 0.72, 0.0, 1.0);
  light = light * light * (3.0 - 2.0 * light); // a little more contrast between faces
  vec3 wall = mix(wallShade, wallLit, light);
  vec3 top = mix(roofShade, roofLit, light);
  material.diffuse = mix(wall, top, roof);`
      : `
  material.diffuse = mix(wallLit, roofLit, roof);`
  }
  // Colours above are display (sRGB) values; Cesium expects linear light and converts back.
  material.diffuse = czm_srgbToLinear(material.diffuse);
  material.alpha = 1.0;
}`
}

/** One shader per lighting mode; the season is a uniform, so switching it is instant. */
export function createBuildingShader(fixedLight: boolean, season: Season) {
  return new CustomShader({
    lightingModel: fixedLight ? LightingModel.UNLIT : LightingModel.PBR,
    uniforms: { u_snow: { type: UniformType.FLOAT, value: season === 'winter' ? 1 : 0 } },
    fragmentShaderText: source(fixedLight),
  })
}

// ── Detailed clay buildings (our own tiles from swissBUILDINGS3D 3.0) ─────────────────────
// Each vertex carries _HAG (height above the building's ground, m) and _INFO (x: roof 1 / wall 0,
// y: a random number per building, z: 1 when the building gets windows). From those the shader
// draws storeys of windows, a darker timber upper part on chalets, plank lines up close, roof
// seams in summer, snow on roofs in winter, dark roof undersides and a soft shadow at the base.

const STUCCO = [0.78, 0.69, 0.58]
const TIMBER = [0.6, 0.47, 0.36]
const GLASS = [0.22, 0.24, 0.29]
const SOFFIT = [0.3, 0.24, 0.2]
const ROOF_A = [0.6, 0.5, 0.44] // clay tile
const ROOF_B = [0.46, 0.46, 0.48] // slate / metal

function detailedSource(fixedLight: boolean) {
  return /* glsl */ `
void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
  vec3 posEC = fsInput.attributes.positionEC;
  vec3 posMC = fsInput.attributes.positionMC;
  float hag = fsInput.attributes.hag;
  vec3 info = fsInput.attributes.info;
  float isRoof = step(0.5, info.x);
  float rnd = info.y;
  float hasWin = info.z;

  // Flat face normals from screen derivatives, turned towards the viewer.
  vec3 nEC = normalize(cross(dFdx(posEC), dFdy(posEC)));
  vec3 nMC = normalize(cross(dFdx(posMC), dFdy(posMC)));
  vec3 posWC = (czm_inverseView * vec4(posEC, 1.0)).xyz;
  vec3 upWC = normalize(posWC);
  vec3 eastWC = normalize(cross(vec3(0.0, 0.0, 1.0), upWC));
  vec3 northWC = cross(upWC, eastWC);
  vec3 upEC = normalize((czm_view * vec4(upWC, 0.0)).xyz);
  bool flip = dot(nEC, normalize(-posEC)) < 0.0;
  if (flip) nEC = -nEC;
  float upness = dot(nEC, upEC);
  float dist = length(posEC);
  // Fine detail fades out with distance, before it could shimmer.
  float near = 1.0 - smoothstep(250.0, 600.0, dist);

  vec3 col;
  if (isRoof > 0.5) {
    if (upness < -0.15) {
      col = ${vec3(SOFFIT)}; // underside of the overhang
    } else {
      // Seams running down the slope: across the roof's horizontal direction.
      vec2 t = normalize(vec2(-nMC.z, nMC.x) + 1e-5);
      float u = dot(posMC.xz, t);
      // Fade the seams out once they get finer than a few pixels, so they never flicker.
      float seamAA = 1.0 - smoothstep(0.08, 0.2, fwidth(u) / 0.55);
      float seam = smoothstep(0.42, 0.5, abs(fract(u / 0.55) - 0.5)) * near * seamAA;
      vec3 roofSummer = mix(${vec3(ROOF_A)}, ${vec3(ROOF_B)}, step(0.55, rnd)) * mix(0.9, 1.08, fract(rnd * 7.0));
      roofSummer *= 1.0 - 0.18 * seam;
      vec3 snow = ${vec3(SNOW)} * (1.0 - 0.04 * seam);
      col = mix(roofSummer, snow, u_snow);
    }
  } else {
    // Walls: chalets (about two in three buildings) get a timber upper part above a light base.
    float chalet = step(0.35, fract(rnd * 3.7));
    float baseTop = 2.6 + floor(fract(rnd * 11.0) * 2.0) * 0.4;
    float timber = chalet * smoothstep(baseTop - 0.05, baseTop + 0.05, hag);
    col = mix(${vec3(STUCCO)}, ${vec3(TIMBER)}, timber) * mix(0.94, 1.05, fract(rnd * 5.3));
    // Horizontal planks on the timber part, only up close.
    float plankAA = 1.0 - smoothstep(0.08, 0.2, fwidth(hag) / 0.22);
    col *= 1.0 - 0.07 * timber * near * plankAA * smoothstep(0.35, 0.5, abs(fract(hag / 0.22) - 0.5));

    // Windows: rows per storey, columns along the wall.
    vec2 t = normalize(vec2(-nMC.z, nMC.x) + 1e-5);
    float u = dot(posMC.xz, t);
    float cell = 3.2 + fract(rnd * 13.0) * 1.2;
    float storey = 2.75;
    float row = (hag - 0.85) / storey;
    float ah = fwidth(hag) + 0.01;
    float inRow = step(0.0, row) * (1.0 - smoothstep(1.3 - ah, 1.3 + ah, fract(row) * storey));
    float aw = fwidth(u) + 0.01;
    float halfW = 0.45 + fract(rnd * 17.0) * 0.15;
    float inCol = 1.0 - smoothstep(halfW - aw, halfW + aw, abs(fract(u / cell) - 0.5) * cell);
    // Leave out about a third of the windows, so walls are not a regular grid.
    float keep = step(0.33, fract(sin(dot(vec3(floor(u / cell), floor(row), rnd * 91.0), vec3(12.99, 78.23, 37.72))) * 43758.55));
    float win = hasWin * keep * inRow * inCol * (1.0 - smoothstep(450.0, 900.0, dist));
    col = mix(col, ${vec3(GLASS)}, win * 0.7);

    // A soft shadow where the wall meets the ground.
    col *= mix(0.62, 1.0, smoothstep(0.0, 1.1, hag));
  }

  ${
    fixedLight
      ? `
  vec3 l1 = normalize(-0.7071 * eastWC + 0.7071 * northWC) * 0.743 + upWC * 0.669;
  vec3 l2 = normalize(-eastWC) * 0.574 + upWC * 0.819;
  vec3 l3 = normalize(-0.1736 * eastWC + 0.9848 * northWC) * 0.574 + upWC * 0.819;
  vec3 nWC = normalize((czm_inverseView * vec4(nEC, 0.0)).xyz);
  float light = 0.62 * max(0.0, dot(nWC, l1)) + 0.16 * max(0.0, dot(nWC, l2)) + 0.14 * max(0.0, dot(nWC, l3)) + 0.08;
  light = clamp(light / 0.72, 0.0, 1.0);
  light = light * light * (3.0 - 2.0 * light);
  // Faces turned from the light keep their own colour, darker and cooler (as in the relief).
  material.diffuse = mix(col * vec3(0.5, 0.54, 0.66), col, light);`
      : `
  material.diffuse = col;`
  }
  material.diffuse = czm_srgbToLinear(clamp(material.diffuse, 0.0, 1.0));
  material.alpha = 1.0;
}`
}

/** The look of our own detailed buildings; the season is a uniform. */
export function createDetailedBuildingShader(fixedLight: boolean, season: Season) {
  return new CustomShader({
    lightingModel: fixedLight ? LightingModel.UNLIT : LightingModel.PBR,
    uniforms: { u_snow: { type: UniformType.FLOAT, value: season === 'winter' ? 1 : 0 } },
    fragmentShaderText: detailedSource(fixedLight),
  })
}
