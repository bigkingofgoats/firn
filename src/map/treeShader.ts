// Colours the 3D trees. Vertex colours carry the summer colour and, in their alpha, the part of
// the tree (0.1 trunk, 0.4 spruce, 0.7 larch, 1.0 broadleaf). In winter, larches and broadleaf
// trees lose their green and every crown carries snow on its upward faces (on the detailed trees:
// the top of each branch tier). Each tree's instance feature ID is a random number, which shifts
// its colour a little, so no two neighbours look alike.
import { CustomShader, LightingModel, UniformType } from 'cesium'

const SOURCE = /* glsl */ `
float tr_hash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
float tr_noise(vec3 x) {
  vec3 i = floor(x);
  vec3 u = fract(x);
  u = u * u * (3.0 - 2.0 * u);
  return mix(mix(mix(tr_hash(i), tr_hash(i + vec3(1, 0, 0)), u.x), mix(tr_hash(i + vec3(0, 1, 0)), tr_hash(i + vec3(1, 1, 0)), u.x), u.y),
             mix(mix(tr_hash(i + vec3(0, 0, 1)), tr_hash(i + vec3(1, 0, 1)), u.x), mix(tr_hash(i + vec3(0, 1, 1)), tr_hash(i + vec3(1, 1, 1)), u.x), u.y), u.z);
}

void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
  vec4 c = fsInput.attributes.color_0;
  float part = c.a;
  float id = float(fsInput.featureIds.instanceFeatureId_0);
  float r1 = fract(sin(id * 12.9898) * 43758.5453);
  float r2 = fract(sin(id * 78.233) * 24634.6345);
  // Per tree: brightness 0.8–1.15, and a shift between blue-green and yellow-green.
  vec3 summer = c.rgb * mix(0.8, 1.15, r1);
  summer *= mix(vec3(0.92, 1.0, 1.08), vec3(1.1, 1.04, 0.86), r2);
  float spruce = step(0.25, part) * step(part, 0.55);
  float larch = step(0.55, part) * step(part, 0.85);
  float broad = step(0.85, part);

  // Bare winter broadleaf crowns: punched full of holes, so they read as a cloud of twigs with
  // the trunk showing through, not as a solid lump.
  if (broad > 0.5 && u_snow > 0.5) {
    float twigs = tr_noise(fsInput.attributes.positionMC * 16.0 + r2 * 51.0) * 0.65
      + tr_noise(fsInput.attributes.positionMC * 41.0) * 0.35;
    if (twigs < 0.47) discard;
  }

  vec3 posEC = fsInput.attributes.positionEC;
  vec3 nEC = normalize(fsInput.attributes.normalEC);
  vec3 upWC = normalize((czm_inverseView * vec4(posEC, 1.0)).xyz);
  vec3 upEC = normalize((czm_view * vec4(upWC, 0.0)).xyz);
  float upness = dot(nEC, upEC);

  // Bare winter crowns: larch needles turn rust-grey and fall, broadleaf trees are grey twigs.
  vec3 winter = summer;
  winter = mix(winter, czm_srgbToLinear(vec3(0.47, 0.40, 0.33)), larch);
  winter = mix(winter, czm_srgbToLinear(vec3(0.44, 0.39, 0.34)) * mix(0.85, 1.1, r1), broad);
  winter = mix(winter, summer * 0.85, spruce);
  // Snow on upward faces; how much a tree holds varies from tree to tree.
  // Only the flatter tops of the branches hold snow, in patches (noise in the tree's own
  // coordinates, offset per tree), so a snowy spruce stays dark green underneath.
  float patches = smoothstep(0.32, 0.68, tr_noise(fsInput.attributes.positionMC * 9.0 + r1 * 37.0));
  float snow = smoothstep(0.62, 0.88, upness) * mix(0.35, 1.0, patches)
    * (spruce * 0.9 + larch * 0.45 + broad * 0.35) * mix(0.75, 1.0, r2);
  winter = mix(winter, czm_srgbToLinear(vec3(0.93, 0.95, 0.98)), snow);

  material.diffuse = mix(summer, winter, u_snow);
  material.alpha = 1.0;
}`

export function createTreeShader(snowy: boolean) {
  return new CustomShader({
    lightingModel: LightingModel.PBR,
    uniforms: { u_snow: { type: UniformType.FLOAT, value: snowy ? 1 : 0 } },
    fragmentShaderText: SOURCE,
  })
}
