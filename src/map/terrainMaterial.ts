import {
  Cartesian4,
  Cartesian3, Color, Matrix3, Matrix4, Transforms, type Scene } from 'cesium'
import { REGION } from '../config/region'

/** Terrain holes the shader can cut: the Terminal's halls (4) and the river channel (64). */
const HOLE_MAX = 72

/**
 * Live terrain: the relief map drawn by the GPU from the 3D shape, at screen sharpness.
 *
 * The relief map is a picture made in advance (1.6 m per pixel at best) and, like any map image,
 * taken from straight above, so it blurs up close and streaks down cliffs. This material paints
 * the same style live:
 *  - near the camera (~2 km on High, where the mesh is finer than the picture) on all ground: the relief's colours and snow
 *    rules from land cover, but lit per pixel from the terrain mesh, so slopes stay sharp;
 *  - out to ~20 km on steep bare ground: rock with a procedural 3D surface that never stretches,
 *    and in winter snow on ledges.
 * Beyond that the relief picture shows. Maps from scripts/relief/live-maps.mjs.
 */

type Season = 'winter' | 'summer'
const hex = (h: string) => {
  const c = Color.fromCssColorString(h)
  return `vec3(${c.red.toFixed(4)}, ${c.green.toFixed(4)}, ${c.blue.toFixed(4)})`
}
const pair = (lit: string, shade: string) => [hex(lit), hex(shade)] as const

// The relief styles (scripts/relief/styles.mjs): night for winter, summer relief for summer.
const STYLE = {
  winter: {
    contrast: 1.45, gamma: 1.55,
    snow: pair('#dfe6ee', '#1c283d'), glacier: pair('#dbe8f4', '#1d3150'), rock: pair('#57514b', '#0f1420'),
    forest: pair('#2a3a33', '#0b1216'), scrub: pair('#3f4b40', '#121a22'), water: pair('#1d2d42', '#111a27'),
    frozenLake: pair('#b9c6d4', '#27354a'),
  },
  summer: {
    contrast: 1.4, gamma: 1.35,
    meadowLow: pair('#66704a', '#141b19'), meadowHigh: pair('#857f61', '#1b1f24'), tundra: pair('#807a6e', '#1d2029'),
    rock: pair('#776d63', '#141822'), scree: pair('#938c81', '#20242e'), glacier: pair('#e1e9f0', '#2c4263'),
    forest: pair('#2f3d2c', '#0c1314'), scrub: pair('#4e5739', '#141a18'), water: pair('#2b445c', '#121c28'),
    snow: pair('#e1e9f0', '#2c4263'),
  },
}

// The relief map's lights: [azimuth°, altitude°, weight] (scripts/relief/compose.mjs).
const LIGHTS: [number, number, number][] = [
  [315, 42, 0.62],
  [270, 55, 0.16],
  [350, 55, 0.14],
  [225, 70, 0.08],
]
const FLAT = LIGHTS.reduce((s, [, alt, w]) => s + w * Math.sin((alt * Math.PI) / 180), 0)
const f = (v: number) => v.toFixed(5)
const lambertTerms = LIGHTS.map(([az, alt, w]) => {
  const a = (az * Math.PI) / 180
  const h = (alt * Math.PI) / 180
  const d = `vec3(${f(Math.sin(a) * Math.cos(h))}, ${f(Math.cos(a) * Math.cos(h))}, ${f(Math.sin(h))})`
  return `${f(w)} * max(dot(n, ${d}), 0.0)`
}).join(' + ')

// Map grids (must match scripts/relief/live-maps.mjs).
const LAT0 = (REGION.south + REGION.north) / 2
const M_LON = 111320 * Math.cos((LAT0 * Math.PI) / 180)
const M_LAT = 110574
const COVER_W = Math.round(((REGION.east - REGION.west) * M_LON) / 5)
const COVER_H = Math.round(((REGION.north - REGION.south) * M_LAT) / 5)
// The relief map's soft rounded edge (scripts/relief/common.mjs edgeAlpha).
const HALF_W = ((REGION.east - REGION.west) / 2) * M_LON
const HALF_H = ((REGION.north - REGION.south) / 2) * M_LAT
const C_LON = (REGION.west + REGION.east) / 2
// Metres per degree of latitude, and the prime-vertical radius per degree (× cos lat = metres per
// degree of longitude), on the WGS84 ellipsoid at the region centre.
const E2 = 0.00669438
const SIN0 = Math.sin((LAT0 * Math.PI) / 180)
const M_LAT_TRUE = ((6378137 * (1 - E2)) / Math.pow(1 - E2 * SIN0 * SIN0, 1.5)) * (Math.PI / 180)
const N_DEG = (6378137 / Math.sqrt(1 - E2 * SIN0 * SIN0)) * (Math.PI / 180)

function source(season: Season) {
  const S = STYLE[season]
  const winter = season === 'winter'
  const s = S as typeof STYLE.summer & typeof STYLE.winter
  const lit = (name: keyof typeof s) => {
    const [l, d] = s[name] as readonly [string, string]
    return `mix(${d}, ${l}, clamp(t, 0.0, 1.0))`
  }
  const litFn = (name: string) => `vec3 lit_${name}(float t) { return ${lit(name as keyof typeof s)}; }`
  const names = winter
    ? ['snow', 'glacier', 'rock', 'forest', 'scrub', 'water', 'frozenLake']
    : ['meadowLow', 'meadowHigh', 'tundra', 'rock', 'scree', 'glacier', 'forest', 'scrub', 'water', 'snow']

  return `
uniform sampler2D u_terrCover;
uniform sampler2D u_terrShape;
// 1 over the villages, where the sharp village map level exists (scripts/relief/village.mjs).
uniform sampler2D u_terrVillage;
// East, north and up unit vectors of the local frame (Earth-fixed). Three vec3s rather than a
// mat3: Cesium's material cache turns array uniforms into plain objects.
uniform vec3 u_terrEast;
uniform vec3 u_terrNorth;
uniform vec3 u_terrUp;
uniform vec3 u_terrCam;
uniform float u_terrFixedLight;
uniform float u_terrLiveFar;
// Holes in the terrain inside a hand-built building (the Grindelwald Terminal): up to 4 rectangles
// in local metres, each as (centre, half-side a) and (half-side b, on, -).
${Array.from({ length: HOLE_MAX }, (_, i) => `uniform vec4 u_terrHoleA${i};\nuniform vec4 u_terrHoleB${i};`).join('\n')}
uniform vec4 u_terrHoleBox;

// A convex quad (corners a.xy, a.zw, b.xy, b.zw in order, either winding); all-zero = unused.
float ft_cross(vec2 u, vec2 v) { return u.x * v.y - u.y * v.x; }
bool ft_inQuad(vec2 p, vec4 a, vec4 b) {
  float s0 = ft_cross(a.zw - a.xy, p - a.xy), s1 = ft_cross(b.xy - a.zw, p - a.zw);
  float s2 = ft_cross(b.zw - b.xy, p - b.xy), s3 = ft_cross(a.xy - b.zw, p - b.zw);
  return (s0 > 0.0 && s1 > 0.0 && s2 > 0.0 && s3 > 0.0) || (s0 < 0.0 && s1 < 0.0 && s2 < 0.0 && s3 < 0.0);
}

${names.map(litFn).join('\n')}

float ft_hash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}

// Value noise in 3D, -1..1. 3D, so it never stretches whichever way a face points.
float ft_noise(vec3 x) {
  vec3 i = floor(x);
  vec3 u = fract(x);
  u = u * u * (3.0 - 2.0 * u);
  float a = mix(ft_hash(i), ft_hash(i + vec3(1.0, 0.0, 0.0)), u.x);
  float b = mix(ft_hash(i + vec3(0.0, 1.0, 0.0)), ft_hash(i + vec3(1.0, 1.0, 0.0)), u.x);
  float c = mix(ft_hash(i + vec3(0.0, 0.0, 1.0)), ft_hash(i + vec3(1.0, 0.0, 1.0)), u.x);
  float d = mix(ft_hash(i + vec3(0.0, 1.0, 1.0)), ft_hash(i + vec3(1.0, 1.0, 1.0)), u.x);
  return mix(mix(a, b, u.y), mix(c, d, u.y), u.z) * 2.0 - 1.0;
}

// Fades a pattern out before one period gets smaller than a few pixels, so it never shimmers.
float ft_aa(float period, float metresPerPixel) {
  return smoothstep(3.0, 8.0, period / metresPerPixel);
}

// Rock surface height (metres): rock layers that step out every ~9 m in some parts of a face and
// fade out in others, warped so they wander, plus blocks at 12, 3 and 1 m.
float ft_rock(vec3 p, float mpp) {
  float warp = ft_noise(p * 0.012) * 16.0 + ft_noise(p * 0.05) * 3.0;
  float band = fract((p.z + warp) / 9.0);
  float layered = smoothstep(-0.1, 0.5, ft_noise(p * 0.007 + 3.7));
  // Each layer rises over three quarters of the period and drops back over the last quarter.
  // Layering only right up close (a layer > ~25 px): further out the bands read as hatching.
  float h = 0.8 * layered * smoothstep(0.0, 0.75, band) * (1.0 - smoothstep(0.75, 1.0, band)) * smoothstep(25.0, 60.0, 9.0 / mpp);
  h += 2.2 * ft_noise(p * 0.08) * ft_aa(12.0, mpp);
  h += 0.9 * ft_noise(p * 0.31) * ft_aa(3.2, mpp);
  h += 0.35 * ft_noise(p * 1.1) * ft_aa(0.9, mpp);
  return h;
}

float ft_lambert(vec3 n) {
  return (${lambertTerms}) / ${f(FLAT)};
}

// The relief map's tone curve: contrast around mid-grey, then gamma.
float ft_tone(float raw) {
  float t = 0.5 + (raw * 0.72 - 0.5) * ${f(S.contrast)};
  return pow(clamp(t, 0.0, 1.0), ${f(S.gamma)});
}

// Land cover weights at a map position, bilinear from the 5 m class grid:
// x forest, y scrub, z glacier, w water; scree separately.
void ft_cover(vec2 uv, out vec4 w, out float scree) {
  vec2 g = uv * vec2(${COVER_W}.0, ${COVER_H}.0) - 0.5;
  ivec2 i0 = ivec2(floor(g));
  vec2 fr = fract(g);
  w = vec4(0.0);
  scree = 0.0;
  for (int k = 0; k < 4; k++) {
    ivec2 o = ivec2(k & 1, k >> 1);
    ivec2 c = clamp(i0 + o, ivec2(0), ivec2(${COVER_W - 1}, ${COVER_H - 1}));
    int code = int(texelFetch(u_terrCover, c, 0).r * 255.0 + 0.5);
    float wt = (o.x == 1 ? fr.x : 1.0 - fr.x) * (o.y == 1 ? fr.y : 1.0 - fr.y);
    if (code == 1) w.x += wt;
    else if (code == 2) w.y += wt;
    else if (code == 3) w.z += wt;
    else if (code == 4) w.w += wt;
    else if (code == 5) scree += wt;
  }
}

czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material m = czm_getDefaultMaterial(materialInput);
  m.alpha = 0.0;

  // Local east-north-up position in metres (precise: built from the eye-relative position).
  vec3 posEC = -materialInput.positionToEyeEC;
  mat3 ecToEnu = transpose(mat3(u_terrEast, u_terrNorth, u_terrUp)) * czm_inverseViewRotation;
  vec3 p = ecToEnu * posEC + u_terrCam;
  // Derivatives before any branch: they are only defined in uniform control flow.
  vec3 dpx = dFdx(p);
  vec3 dpy = dFdy(p);

  float dist = length(posEC);
  float live = 1.0 - smoothstep(u_terrLiveFar * 0.5, u_terrLiveFar, dist);
  float far = 1.0 - smoothstep(14000.0, 26000.0, dist);
  if (far <= 0.0) return m;

  // Longitude and latitude from the local position (metres from the region centre). Going via
  // Earth-fixed coordinates (czm_inverseView) is ~100 m off on the GPU: 32-bit floats at 6400 km.
  // Height scaling and meridian convergence are below a metre or two over the region.
  float dLat = p.y / ${f(M_LAT_TRUE)};
  float lat = ${f(LAT0)} + dLat;
  float dLon = p.x / (${f(N_DEG)} * cos(radians(lat)));
  float lon = ${f(C_LON)} + dLon;
  // Terrain holes (the Terminal's halls, the river channel): only tested inside their bounding box.
  if (all(greaterThan(p.xy, u_terrHoleBox.xy)) && all(lessThan(p.xy, u_terrHoleBox.zw))) {
    if (${Array.from({ length: HOLE_MAX }, (_, i) => `ft_inQuad(p.xy, u_terrHoleA${i}, u_terrHoleB${i})`).join(' ||\n        ')}) discard;
  }
  vec2 uv = vec2((${f(C_LON - REGION.west)} + dLon) / ${f(REGION.east - REGION.west)}, (${f(LAT0 - REGION.south)} + dLat) / ${f(REGION.north - REGION.south)});
  if (uv.x <= 0.0 || uv.y <= 0.0 || uv.x >= 1.0 || uv.y >= 1.0) return m;

  // Fade out with the relief map's rounded edge.
  vec2 q = abs(vec2(dLon * ${f(M_LON)}, dLat * ${f(M_LAT)})) - vec2(${f(HALF_W - 3000)}, ${f(HALF_H - 3000)});
  float outside = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 3000.0;
  float edge = clamp((250.0 - outside) / 2050.0, 0.0, 1.0);
  edge = edge * edge * (3.0 - 2.0 * edge);

  // Normals. nT: the elevation model smoothed over ~10 m (steady, also on walls). nV/nF: the
  // 3D mesh's vertex normal and the triangle's own facet (sharp up close, but on walls the mesh
  // is long thin slivers whose normals swing from one to the next).
  vec4 shape = textureLod(u_terrShape, uv, 0.0);
  vec2 nxy = shape.rg * 2.0 - 1.0;
  vec3 nT = vec3(nxy, sqrt(max(0.0, 1.0 - dot(nxy, nxy))));
  float ao = 0.5 + shape.b * 0.62;
  vec3 nV = normalize(ecToEnu * materialInput.normalEC);
  vec3 nF = normalize(cross(dpx, dpy));
  if (nF.z < 0.0) nF = -nF;
  // Steepness mostly from the smoothed model: the mesh's rows of triangles otherwise flip snow
  // and rock in stripes along the contours.
  float mpp = max(max(length(dpx), length(dpy)), 0.05);
  // Far away, walls seen from the side stretch one map cell over many pixels of height, so the
  // 10 m normals show as vertical stripes (and the mesh is no help: on walls it is long slivers
  // whose light flickers in columns). There the facing direction is averaged over a ring ~45 m
  // out: broad, calm light. (Steepness keeps the sharp model: the average is less steep, and
  // where the live layer thins the stretched map shows through.)
  float farF = smoothstep(0.7, 2.2, mpp);
  vec3 nS = nT;
  if (farF > 0.01 && nT.z < 0.9) {
    vec2 du = vec2(${f(45 / (2 * HALF_W))}, ${f(45 / (2 * HALF_H))});
    vec2 acc = nxy;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.7853982;
      acc += textureLod(u_terrShape, uv + du * vec2(cos(a), sin(a)), 0.0).rg * 2.0 - 1.0;
    }
    acc /= 9.0;
    nS = vec3(acc, sqrt(max(0.0, 1.0 - dot(acc, acc))));
  }
  vec3 nTs = normalize(mix(nT, nS, farF));
  float nz = clamp(min(mix(nT.z, nV.z, 0.15), nTs.z), 0.0, 0.999);

  vec4 cover;
  float scree;
  ft_cover(uv, cover, scree);
  float bare = clamp(1.0 - cover.x - cover.y - cover.w, 0.0, 1.0);

  // Steep: from ~46° (cos 0.70) to fully on at ~58° (cos 0.53), edge broken up by noise.
  float steep = 1.0 - smoothstep(0.53, 0.70, nz + 0.05 * ft_noise(p * 0.04));
  // In the villages the sharp map level (photo detail, roads) shows through the live terrain.
  float village = textureLod(u_terrVillage, uv, 0.0).r;
  live *= 1.0 - village;
  float alpha = max(live, steep * bare * far) * edge;
  if (alpha <= 0.002) return m;

  // Light normal: on gentle ground the mesh (sharpened with its facet up close); on walls the
  // facing direction of the smoothed model with the mesh's steepness (keeps real ledges).
  // (The facet only right up close: further out, while tiles load, it shows big flat triangles.)
  // The mesh's vertex normals show its triangles as faint diagonal lines: blend them with the
  // smoothed 10 m normal, so the mesh adds detail without the hatching.
  vec3 nFine = normalize(mix(nT, nV, 0.35));
  vec2 dir = length(nT.xy) > 0.02 ? normalize(nT.xy) : nV.xy / max(length(nV.xy), 1e-4);
  vec3 nWall = vec3(dir * sqrt(1.0 - nz * nz), nz);
  vec3 n = normalize(mix(nFine, nWall, steep));

  // Far walls: light and steepness from the ring-averaged direction (see above), no map shading.
  float farWall = steep * farF;
  n = normalize(mix(n, nTs, farWall));
  vec3 nTl = nTs;
  ao = mix(ao, 1.0, farWall * 0.8);

  // Rock surface bump (only where there is steep bare rock: it is the costly part).
  vec3 nB = n;
  float h0 = 0.0;
  if (steep * bare > 0.01) {
    vec3 t1 = normalize(cross(vec3(0.0, 0.0, 1.0), n) + vec3(1e-4, 0.0, 0.0));
    vec3 t2 = cross(n, t1);
    float e = max(mpp * 1.5, 0.25);
    h0 = ft_rock(p, mpp);
    vec3 grad = ((ft_rock(p + e * t1, mpp) - h0) / e) * t1 + ((ft_rock(p + e * t2, mpp) - h0) / e) * t2;
    grad *= min(1.0, 1.2 / max(length(grad), 1e-4)) * steep;
    nB = normalize(n - 0.9 * grad);
  }

  float t = ft_tone(0.55 * ft_lambert(nB) + 0.45 * ft_lambert(nTl));
  if (u_terrFixedLight < 0.5) t = 0.78; // real sun: Cesium lights the result afterwards

  // Relief noise: n1 ~30 m, n2 ~4 m (scripts/relief/compose.mjs).
  float n1 = ft_noise(p / 30.0);
  float n2 = ft_noise(p / 4.0) * ft_aa(4.0, mpp);
  float slopeDeg = degrees(acos(nz)) + n1 * 4.0 + n2 * 2.0;
  float crown = 0.5 + 0.5 * n2;
  float rockAlb = (1.0 + 0.16 * ft_noise(p * 0.025) + 0.1 * ft_noise(p * 0.2) * ft_aa(5.0, mpp)) * (1.0 + 0.07 * clamp(h0, -2.0, 2.0));
  // Rock bands across far walls: horizontal strata, broken up along the face.
  float strata = ft_noise(vec3(p.x * 0.004, p.y * 0.004, p.z * 0.045)) * 0.7 + ft_noise(vec3(p.x * 0.012, p.y * 0.012, p.z * 0.16)) * 0.3;
  rockAlb *= 1.0 + 0.3 * farWall * strata;
  vec3 rock = lit_rock(t) * mix(1.0, rockAlb, steep);
  // Height above sea level: above the tangent plane at the centre, plus the Earth's curvature.
  float height = p.z + dot(p.xy, p.xy) / 12742000.0;

  vec3 c;
${
  winter
    ? `  // Snow lies below ~45°, steep faces stay bare; the edge is broken up by noise.
  float snow = 1.0 - smoothstep(42.0, 55.0, slopeDeg);
  // On walls, snow also on ledges and steps flatter than ~40°, in patches.
  float ledge = smoothstep(0.58, 0.80, normalize(n + 0.6 * (nB - n)).z + 0.1 * ft_noise(p * 0.12));
  // Far walls: snow on long ledges along the rock bands, in a few broad patches.
  float bands = smoothstep(0.3, 0.6, strata + 0.25 * ft_noise(p * 0.03 + 4.2));
  ledge = mix(ledge, bands, farWall);
  float patches = mix(smoothstep(0.0, 0.6, ft_noise(p * 0.045 + 9.1)), smoothstep(0.05, 0.5, ft_noise(p * 0.01 + 9.1)), farWall);
  snow = max(snow, steep * ledge * patches * mix(1.0, 0.8, farWall));
  c = mix(rock, lit_snow(t), snow);
  c = mix(c, mix(lit_glacier(t), c, 1.0 - snow), cover.z);
  vec3 scrubC = mix(lit_scrub(t * (0.55 + 0.6 * crown)), lit_snow(t), min(0.7, 0.4 * max(0.0, crown - 0.35) * 1.6 * min(1.0, t * 1.5)));
  vec3 forestC = mix(lit_forest(t * (0.55 + 0.6 * crown)), lit_snow(t), min(0.7, 0.2 * max(0.0, crown - 0.35) * 1.6 * min(1.0, t * 1.5)));
  c = mix(c, scrubC, cover.y * 0.9);
  c = mix(c, forestC, cover.x);
  c *= ao;
  vec3 lake = height > 1500.0 ? lit_frozenLake(0.55 + 0.45 * t) : lit_water(0.5 + 0.2 * t);
  c = mix(c, lake, cover.w);`
    : `  float zN = height + n1 * 80.0;
  vec3 meadow = mix(lit_meadowLow(t), lit_meadowHigh(t), smoothstep(1300.0, 2000.0, zN));
  vec3 alpine = mix(meadow, lit_tundra(t), smoothstep(2200.0, 2650.0, zN));
  c = mix(alpine, rock, smoothstep(36.0, 48.0, slopeDeg));
  c = mix(c, lit_scree(t), scree * 0.75 * (1.0 - smoothstep(45.0, 55.0, slopeDeg)));
  c = mix(c, lit_glacier(t), cover.z);
  c = mix(c, lit_scrub(t * (0.55 + 0.6 * crown)), cover.y * 0.9);
  c = mix(c, lit_forest(t * (0.55 + 0.6 * crown)), cover.x);
  c *= ao;
  c = mix(c, lit_water(0.5 + 0.2 * t), cover.w);`
}

  if (u_terrFixedLight < 0.5) {
    // Real sun: carry the fine detail as a ratio of detailed to smooth sunlight.
    vec3 sun = normalize(ecToEnu * czm_lightDirectionEC);
    c *= clamp((0.25 + max(dot(nB, sun), 0.0)) / (0.25 + max(dot(nV, sun), 0.0)), 0.55, 1.6);
  }

  m.diffuse = c;
  m.alpha = alpha;
  return m;
}
`
}

/** The live terrain material's fabric and its per-frame uniforms. */
export class TerrainShading {
  /** Distance (m) to which all ground is drawn live (fading from half of it); 0 = cliffs only. */
  liveFar = 2000
  private fixedLight = true
  private readonly toEnu: Matrix3
  private readonly origin: Cartesian3
  private readonly east: Cartesian3
  private readonly north: Cartesian3
  private readonly up: Cartesian3
  private readonly scratch = new Cartesian3()

  constructor() {
    this.origin = Cartesian3.fromDegrees((REGION.west + REGION.east) / 2, LAT0, 0)
    const enuToFixed = Matrix4.getMatrix3(Transforms.eastNorthUpToFixedFrame(this.origin), new Matrix3())
    this.toEnu = Matrix3.transpose(enuToFixed, new Matrix3())
    this.east = Matrix3.getColumn(enuToFixed, 0, new Cartesian3())
    this.north = Matrix3.getColumn(enuToFixed, 1, new Cartesian3())
    this.up = Matrix3.getColumn(enuToFixed, 2, new Cartesian3())
  }

  /** Fabric for a Material (alone, or as a sub-material under an overlay). */
  fabric(season: Season) {
    return {
      type: `FirnTerrain_${season}`,
      uniforms: {
        u_terrCover: import.meta.env.BASE_URL + 'data/terrain-cover.png',
        u_terrShape: import.meta.env.BASE_URL + 'data/terrain-shape.png',
        u_terrVillage: import.meta.env.BASE_URL + 'data/village-mask.png',
        u_terrEast: this.east,
        u_terrNorth: this.north,
        u_terrUp: this.up,
        u_terrCam: new Cartesian3(),
        u_terrFixedLight: this.fixedLight ? 1 : 0,
        u_terrLiveFar: this.liveFar,
        ...this.holeUniforms(),
      },
      source: source(season),
    }
  }

  setFixedLight(v: boolean) {
    this.fixedLight = v
  }

  /**
   * Terrain holes, as convex quads of 4 corners [lon, lat] each: the Terminal's halls (cut only
   * while its detailed model shows) and the river channel (cut while any Terminal model shows).
   */
  holes: [number, number][][] = []
  holeOn = true
  riverHoles: [number, number][][] = []
  riverOn = true
  private holeUniforms() {
    const out: Record<string, Cartesian4> = {}
    const quads = [...(this.holeOn ? this.holes : []), ...(this.riverOn ? this.riverHoles : [])].slice(0, HOLE_MAX)
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (let i = 0; i < HOLE_MAX; i++) {
      const r = quads[i]
      if (!r) {
        out['u_terrHoleA' + i] = new Cartesian4(0, 0, 0, 0)
        out['u_terrHoleB' + i] = new Cartesian4(0, 0, 0, 0)
        continue
      }
      const c = r.map(([lon, lat]) => {
        const d = Cartesian3.subtract(Cartesian3.fromDegrees(lon, lat, 0), this.origin, new Cartesian3())
        return Matrix3.multiplyByVector(this.toEnu, d, d)
      })
      for (const q of c) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y) }
      out['u_terrHoleA' + i] = new Cartesian4(c[0].x, c[0].y, c[1].x, c[1].y)
      out['u_terrHoleB' + i] = new Cartesian4(c[2].x, c[2].y, c[3].x, c[3].y)
    }
    out.u_terrHoleBox = x0 < x1 ? new Cartesian4(x0, y0, x1, y1) : new Cartesian4(1, 1, -1, -1)
    return out
  }

  /** Copies the camera position (local east-north-up) and settings into the live uniforms. */
  update(scene: Scene, target: Record<string, unknown>) {
    const d = Cartesian3.subtract(scene.camera.positionWC, this.origin, this.scratch)
    target.u_terrCam = Matrix3.multiplyByVector(this.toEnu, d, new Cartesian3())
    target.u_terrFixedLight = this.fixedLight ? 1 : 0
    target.u_terrLiveFar = this.liveFar
    Object.assign(target, this.holeUniforms())
  }
}
