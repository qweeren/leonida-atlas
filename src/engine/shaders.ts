import * as THREE from 'three';
import type { PaletteTheme } from '../types/map';

/**
 * Custom GLSL3 MRT shaders ported from GTA VI's:
 * - PS_MinimapDraw_65e26d92_Wrapped
 * - PS_MinimapWaterDraw_1c76317a_Wrapped
 * - PS_OutlinesRender_a271fabf_Wrapped
 * - PS_InteriorDraw_3e9c96e1_Wrapped
 */

const OCT_ENCODE_GLSL = /* glsl */ `
  vec2 octEncode(vec3 n) {
    n /= (abs(n.x) + abs(n.y) + abs(n.z) + 1e-6);
    if (n.z < 0.0) {
      vec2 signNotZero = vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
      n.xy = (1.0 - abs(n.yx)) * signNotZero;
    }
    return n.xy;
  }
`;

// Logarithmic depth (renderer logarithmicDepthBuffer). The game resolves its coplanar
// building detail with reversed-Z float depth; a plain 24-bit buffer at our near/far
// z-fights on those faces, log depth gives sub-millimetre resolution at map distances.
const LOGDEPTH_VS_PARS = /* glsl */ `
  #ifdef USE_LOGDEPTHBUF
  out float vFragDepth;
  #endif
`;
const LOGDEPTH_VS = /* glsl */ `
  #ifdef USE_LOGDEPTHBUF
    vFragDepth = 1.0 + gl_Position.w;
  #endif
`;
export const LOGDEPTH_FS_PARS = /* glsl */ `
  #ifdef USE_LOGDEPTHBUF
  uniform float logDepthBufFC;
  in float vFragDepth;
  #endif
`;
export const LOGDEPTH_FS = /* glsl */ `
  #ifdef USE_LOGDEPTHBUF
    gl_FragDepth = log2(vFragDepth) * logDepthBufFC * 0.5;
  #endif
`;

export const MINIMAP_VERTEX_SHADER = /* glsl */ `
  in vec4 aColor0;
  in vec4 aColor1;

  uniform float uHeightScale;
  uniform float uYOffset;
  uniform float uIsBuilding;

  out vec3 vNormal;
  out vec3 vWorldPos;
  out vec4 vColor0;
  out vec4 vColor1;
  out float vOrigHeight;
  ${LOGDEPTH_VS_PARS}

  void main() {
    vColor0 = aColor0;
    vColor1 = aColor1;
    vOrigHeight = position.y;

    vec3 pos = position;
    // Scale 3D elevation smoothly when transitioning between 2D top-down & 3D perspective
    if (uIsBuilding > 0.5) {
      float baseH = min(pos.y, 1.5);
      pos.y = baseH + (pos.y - baseH) * uHeightScale + uYOffset;
    } else {
      // Layer lift is applied before the 2D squash so layers keep their 3D order (water under land).
      pos.y = (pos.y + uYOffset) * mix(0.12, 1.0, uHeightScale);
    }

    vec4 worldPos = modelMatrix * vec4(pos, 1.0);
    vWorldPos = worldPos.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);

    gl_Position = projectionMatrix * viewMatrix * worldPos;
    ${LOGDEPTH_VS}
  }
`;

export const MINIMAP_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform vec3 uPalette[80];
  uniform int uPaletteRow;
  uniform vec3 uFogColor;
  uniform vec3 uFogTint;
  uniform vec3 uSunDir;
  uniform float uOpacity;
  uniform float uIsDay;
  uniform float uIsBuilding;
  uniform float uIsRoad;
  uniform float uIsReflection;
  uniform float uFogStart;
  uniform float uFogEnd;
  uniform vec4 uColorTint;
  uniform float uShEnable;
  uniform float uLayerOutlineId;
  uniform vec3 uSh0;   // per-channel L0 coefficient (r,g,b)
  uniform vec3 uSh1x;  // per-channel L1 coefficients along world x / up / z
  uniform vec3 uSh1y;
  uniform vec3 uSh1z;
  uniform float uShMin;
  uniform float uShAdd;
  uniform float uShCurve;

  in vec3 vNormal;
  in vec3 vWorldPos;
  in vec4 vColor0;
  in vec4 vColor1;
  in float vOrigHeight;

  ${LOGDEPTH_FS_PARS}
  // One output per pass: the colour pass and the META_PASS twin each write a single target (see
  // GBuffer in boot.ts); the unwritten one is a plain variable the compiler drops.
  #ifdef META_PASS
  layout(location = 0) out vec4 gMeta;
  vec4 gColor;
  #else
  layout(location = 0) out vec4 gColor;
  vec4 gMeta;
  #endif

  ${OCT_ENCODE_GLSL}

  vec3 lookupPalette(int row, int col) {
    int idx = clamp(row, 0, 7) * 10 + clamp(col, 0, 9);
    vec3 c = uPalette[idx];
    if (c.r > 0.95 && c.g < 0.05 && c.b > 0.95) {
      c = uPalette[clamp(row, 0, 7) * 10];
    }
    return c;
  }

  void main() {
    ${LOGDEPTH_FS}
    if (uOpacity <= 0.005) discard;

    int colIdx = int(floor(vColor1.r * 255.0 / 10.0 + 0.5));
    vec3 palColor = lookupPalette(uPaletteRow, colIdx);
    vec3 baseColor = palColor * vColor0.rgb;

    vec3 N = normalize(vNormal);

    // --- Decoded from PS_MinimapDraw_65e26d92 (shaders.rpf pipeline cache, RDNA2 ISA) ---
    // 1) colour = palette[COLOR1.r] * COLOR0.rgb
    // 2) colour = mix(colour, ColorTint.rgb, ColorTint.a)          (cbuffer +0xE0)
    // 3) optional L0/L1 SH lighting (enabled by cbuffer +0x13C > 0):
    //      irr = max(SH0*0.2820948 + SH1.N*0.4886025, min) + add; x = colour*irr
    //      colour = x * saturate(pow(x, 1/k))
    // 4) alpha = COLOR0.a (or a height smoothstep fade, unused here)
    vec3 c = mix(baseColor, uColorTint.rgb, uColorTint.a);

    if (uShEnable > 0.0) {
      vec3 irr = uSh0 * 0.2820948 + (uSh1x * N.x + uSh1y * N.y + uSh1z * N.z) * 0.4886025;
      irr = max(irr, vec3(uShMin)) + vec3(uShAdd);
      vec3 x = max(c * irr, vec3(1e-5));
      c = x * clamp(pow(x, vec3(1.0 / uShCurve)), 0.0, 1.0);
    }

    if (uIsReflection > 0.5) {
      gColor = vec4(c, uOpacity * vColor0.a);
      gMeta = vec4(octEncode(N) * 0.5 + 0.5, 0.0, 0.0);
      return;
    }

    gColor = vec4(c, uOpacity * vColor0.a);
    gMeta = vec4(octEncode(N) * 0.5 + 0.5, vColor1.g, uLayerOutlineId);
  }
`;

export const WATER_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform vec3 uPalette[80];
  uniform int uPaletteRow;
  uniform vec3 uFogColor;
  uniform vec3 uFogTint;
  uniform vec3 uSunDir;
  uniform float uOpacity;
  uniform float uIsDay;
  uniform float uTime;
  uniform float uFogStart;
  uniform float uFogEnd;
  uniform float uIsShallows;
  uniform float uLayerOutlineId;

  in vec3 vNormal;
  in vec3 vWorldPos;
  in vec4 vColor0;
  in vec4 vColor1;
  in float vOrigHeight;

  ${LOGDEPTH_FS_PARS}
  // One output per pass: the colour pass and the META_PASS twin each write a single target (see
  // GBuffer in boot.ts); the unwritten one is a plain variable the compiler drops.
  #ifdef META_PASS
  layout(location = 0) out vec4 gMeta;
  vec4 gColor;
  #else
  layout(location = 0) out vec4 gColor;
  vec4 gMeta;
  #endif

  ${OCT_ENCODE_GLSL}

  float hash21(vec2 p) {
    vec2 f = fract(p * 0.3183099);
    return fract(125000.0 * f.x * f.y * (f.x + f.y));
  }

  float quinticNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  vec3 lookupPalette(int row, int col) {
    int idx = clamp(row, 0, 7) * 10 + clamp(col, 0, 9);
    vec3 c = uPalette[idx];
    if (c.r > 0.95 && c.g < 0.05 && c.b > 0.95) {
      c = uPalette[clamp(row, 0, 7) * 10];
    }
    return c;
  }

  void main() {
    ${LOGDEPTH_FS}
    if (uOpacity <= 0.005) discard;

    int colIdx = int(floor(vColor1.r * 255.0 / 10.0 + 0.5));
    vec3 baseColor = lookupPalette(uPaletteRow, colIdx) * vColor0.rgb;

    // --- Decoded from PS_MinimapWaterDraw_1c76317a ---
    // colour = palette * COLOR0.rgb (no lighting); then a screen-space water texture
    // (slot t75, UVs wobbled by animated value noise) is blended in at 0.175 * tex.a,
    // a 0.15 shoreline term is added, and +-1/255 dither is applied.
    // The water texture itself is not extracted yet: its blend is approximated with
    // the palette's own light-water variant, animated with the same noise.
    // The game wobbles a screen-sized texture it renders from the map (slot t75), so the
    // pattern you see is anchored to the world, not the screen. Without that texture, put
    // the noise in world space (one cell ~ 35 game pixels at mid zoom ~ 60 m).
    vec2 uv1 = vWorldPos.xz * (1.0 / 60.0) + vec2(uTime * 0.6, -uTime * 0.35);
    float n = quinticNoise(uv1) * 0.6 + quinticNoise(uv1 * 2.3 + 7.0) * 0.4;
    vec3 texCol = vec3(0.510, 0.761, 0.851); // #82c2d9, palette water col1 variant 1
    vec3 color = baseColor + (texCol - baseColor) * (0.175 * n);
    float dither = (hash21(gl_FragCoord.xy) - 0.5) * (2.0 / 255.0);
    color = clamp(color + dither, 0.0, 1.0);
    vec3 perturbedN = vec3(0.0, 1.0, 0.0);

    gColor = vec4(color, uOpacity);
    gMeta = vec4(octEncode(perturbedN) * 0.5 + 0.5, vColor1.g, uLayerOutlineId);
  }
`;

export interface LayerShaderUniforms {
  [uniform: string]: THREE.IUniform;
  uPalette: THREE.IUniform<THREE.Vector3[]>;
  uPaletteRow: THREE.IUniform<number>;
  uFogColor: THREE.IUniform<THREE.Color>;
  uFogTint: THREE.IUniform<THREE.Color>;
  uSunDir: THREE.IUniform<THREE.Vector3>;
  uOpacity: THREE.IUniform<number>;
  uHeightScale: THREE.IUniform<number>;
  uYOffset: THREE.IUniform<number>;
  uIsDay: THREE.IUniform<number>;
  uIsBuilding: THREE.IUniform<number>;
  uIsRoad: THREE.IUniform<number>;
  uIsReflection: THREE.IUniform<number>;
  uIsShallows: THREE.IUniform<number>;
  uTime: THREE.IUniform<number>;
  uFogStart: THREE.IUniform<number>;
  uFogEnd: THREE.IUniform<number>;
}

export function buildPaletteArray(theme: PaletteTheme): THREE.Vector3[] {
  const arr: THREE.Vector3[] = [];
  for (let r = 0; r < 8; r++) {
    const row = theme.rowsRgba[r] || [];
    for (let c = 0; c < 10; c++) {
      const rgba = row[c] || [1, 0, 1, 1];
      arr.push(new THREE.Vector3(rgba[0], rgba[1], rgba[2]));
    }
  }
  return arr;
}

// Per-layer outline id (field 944e83a1 of each layer in data.rpf@1c2fb000). The
// game writes it to the meta target's .w; edges appear where it changes.
function outlineIdForLayer(layerId: number): number {
  if (layerId <= 2) return 1;                 // water / shallows / water routes
  if (layerId === 3 || layerId === 4) return 64; // terrain / terrain detail
  if (layerId === 9) return 208;              // rail
  if (layerId === 8 || layerId === 12) return 1; // lanes, tunnels
  if (layerId >= 5 && layerId <= 11) return 160; // roads, runway, racetrack
  return 112;                                 // buildings, helipads, reflections
}

export function createLayerMaterial(
  layerId: number,
  paletteRow: number,
  sharedPalette: THREE.Vector3[],
  theme: PaletteTheme,
  isDay: boolean
): THREE.ShaderMaterial {
  const isWater = layerId === 0 || layerId === 1 || layerId === 2;
  const isShallows = layerId === 1 || layerId === 2;
  const isBuilding = layerId === 13 || layerId === 14 || layerId === 15;
  const isRoad = layerId >= 5 && layerId <= 12;
  const isReflection = layerId === 16;

  // Fine vertical layering prevents Z-fighting across overlapping map strata
  let yOffset = 0.0;
  // Water sits a little above sea-level terrain (shore verts are at 0.25) so ponds
  // and lagoons cut into the land show as water instead of under it.
  if (layerId === 0) yOffset = 0.3;
  else if (layerId === 1) yOffset = 0.4;
  else if (layerId === 2) yOffset = 0.5;
  else if (layerId === 3) yOffset = 0.0;
  else if (layerId === 4) yOffset = 0.12;
  else if (layerId === 7) yOffset = 0.35;  // local C/D streets
  else if (layerId === 6) yOffset = 0.55;  // A/B highways
  else if (layerId === 5) yOffset = 0.78;  // A+ interstates
  else if (layerId === 8) yOffset = 0.95;  // lane markings
  else if (layerId === 9) yOffset = 0.45;  // rail
  else if (layerId === 10) yOffset = 0.48; // runways
  else if (layerId === 11) yOffset = 0.50; // racetracks
  else if (layerId === 12) yOffset = 0.25; // tunnels
  else if (layerId === 15) yOffset = 0.90; // helipads
  else if (layerId === 16) yOffset = 0.45; // reflections, on the water

  const uniforms: LayerShaderUniforms = {
    uPalette: { value: sharedPalette },
    uPaletteRow: { value: paletteRow },
    uFogColor: { value: new THREE.Color().setRGB(theme.fogColorRgba[0], theme.fogColorRgba[1], theme.fogColorRgba[2], THREE.LinearSRGBColorSpace) },
    uFogTint: { value: new THREE.Color().setRGB(theme.fogTintRgba[0], theme.fogTintRgba[1], theme.fogTintRgba[2], THREE.LinearSRGBColorSpace) },
    uSunDir: { value: new THREE.Vector3(0.45, 0.78, 0.42).normalize() },
    uOpacity: { value: 1.0 },
    uHeightScale: { value: 1.0 },
    uYOffset: { value: yOffset },
    uIsDay: { value: isDay ? 1.0 : 0.0 },
    uIsBuilding: { value: isBuilding ? 1.0 : 0.0 },
    uIsRoad: { value: isRoad ? 1.0 : 0.0 },
    uIsReflection: { value: isReflection ? 1.0 : 0.0 },
    uIsShallows: { value: isShallows ? 1.0 : 0.0 },
    uTime: { value: 0.0 },
    uFogStart: { value: 11000.0 },
    uFogEnd: { value: 30000.0 },
    // Recorded from PS_MinimapDraw's constant buffer in game (VODKA pass recorder):
    // ColorTint (+0xE0) weight is 0 for every map draw.
    uColorTint: { value: new THREE.Vector4(1, 1, 1, 0) },
    // SH lighting (+0x100..+0x13C): on for terrain and buildings, off for roads/water/rail.
    // Same coefficients in all three channels; min 0.95, add 0.1, curve 2.0. Game normals
    // are z-up: game (x, y, z) = app (x, -z, y).
    uShEnable: { value: isBuilding || layerId === 3 || layerId === 4 ? 1.0 : 0.0 },
    uLayerOutlineId: { value: outlineIdForLayer(layerId) / 255.0 },
    uSh0: { value: new THREE.Vector3(1.47164, 1.47164, 1.47164) },
    uSh1x: { value: new THREE.Vector3(0.06825, 0.06825, 0.06825) },
    uSh1y: { value: new THREE.Vector3(1.15814, 1.15814, 1.15814) },
    uSh1z: { value: new THREE.Vector3(-0.76905, -0.76905, -0.76905) },
    uShMin: { value: 0.95 },
    uShAdd: { value: 0.1 },
    uShCurve: { value: 2.0 },
  };

  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: MINIMAP_VERTEX_SHADER,
    fragmentShader: isWater ? WATER_FRAGMENT_SHADER : MINIMAP_FRAGMENT_SHADER,
    uniforms,
    side: THREE.DoubleSide,
    transparent: isReflection || layerId === 8 || layerId === 12 || layerId === 2,
    depthWrite: !isReflection,
    polygonOffset: isRoad || layerId === 4 || layerId === 15,
    polygonOffsetFactor: isRoad ? -2 : -1,
    polygonOffsetUnits: isRoad ? -2 : -1,
    userData: { gbuffer: true },
  });
}

// ---------------------------------------------------------------------------
// PS_OutlinesRender_a271fabf_Wrapped: Full-Screen Screen-Space Contour Pass
// ---------------------------------------------------------------------------

export interface OutlinePostUniforms {
  [uniform: string]: THREE.IUniform;
  tColor: THREE.IUniform<THREE.Texture | null>;
  tMeta: THREE.IUniform<THREE.Texture | null>;
  tDepth: THREE.IUniform<THREE.Texture | null>;
  uTexelSize: THREE.IUniform<THREE.Vector2>;
  uCameraNear: THREE.IUniform<number>;
  uCameraFar: THREE.IUniform<number>;
  uIsDay: THREE.IUniform<number>;
  uOutlineStrength: THREE.IUniform<number>;
  uEdgeWidth: THREE.IUniform<number>;
  uEdgeBlend: THREE.IUniform<number>;
}

const OUTLINE_POST_VERTEX_SHADER = /* glsl */ `
  out vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const OUTLINE_POST_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform sampler2D tColor;
  uniform sampler2D tMeta;
  uniform sampler2D tDepth;
  uniform vec2 uTexelSize;
  uniform float uCameraNear;
  uniform float uCameraFar;
  uniform float uIsDay;
  uniform float uOutlineStrength;
  uniform float uEdgeWidth;
  uniform float uEdgeBlend;

  // Edge colours for groups 2..11, minimap PSO table b200de620ab80bea (first entry):
  // field 2c56582a (day) and c206ef0f (night, matches the recorded constant buffer).
  const vec3 EDGE_DAY[10] = vec3[10](vec3(1.0000, 1.0000, 1.0000), vec3(0.5529, 0.6000, 0.6784), vec3(0.3451, 0.4275, 0.5490), vec3(0.7020, 0.7333, 0.8000), vec3(0.7137, 0.7255, 0.7529), vec3(0.6471, 0.7059, 0.8275), vec3(0.6078, 0.6431, 0.7098), vec3(0.5137, 0.6078, 0.7333), vec3(0.6902, 0.6353, 0.4118), vec3(0.3961, 0.3608, 0.3098));
  const vec3 EDGE_NIGHT[10] = vec3[10](vec3(1.0000, 1.0000, 1.0000), vec3(0.0667, 0.1176, 0.1961), vec3(0.0980, 0.1569, 0.2353), vec3(0.1216, 0.1765, 0.2588), vec3(0.2353, 0.2431, 0.3176), vec3(0.2353, 0.2431, 0.3176), vec3(0.1725, 0.2118, 0.3176), vec3(0.1686, 0.1882, 0.3333), vec3(0.6902, 0.6353, 0.4118), vec3(0.3961, 0.3608, 0.3098));

  in vec2 vUv;
  out vec4 fragColor;

  vec3 octDecode(vec2 f) {
    f = f * 2.0 - 1.0;
    vec3 n = vec3(f.x, f.y, 1.0 - abs(f.x) - abs(f.y));
    float t = clamp(-n.z, 0.0, 1.0);
    n.x += n.x >= 0.0 ? -t : t;
    n.y += n.y >= 0.0 ? -t : t;
    return normalize(n);
  }

  float linearizeDepth(float d) {
    // Log depth: d = log2(1 + w) / log2(far + 1), w = view depth.
    return exp2(d * log2(uCameraFar + 1.0)) - 1.0;
  }

  // Decoded from PS_OutlinesRender_a271fabf (map_FogWithOutlines).
  // Edge vector from two diagonal sample pairs: 3 x normal delta + 204 x layer-id
  // delta (meta.w, 51*4) + a depth term; its length is antialiased with the quad
  // derivative, smoothstepped and scaled. The centre pixel's edge group (meta.z*51)
  // picks the colour: 0 = none, 1 = 0.6 x colour, >1 = EDGE table[group - 2].
  vec4 tap(vec2 o, out float d) {
    vec2 uv = clamp(vUv + o * uEdgeWidth * uTexelSize, vec2(0.0), vec2(1.0));
    d = linearizeDepth(texture(tDepth, uv).r);
    return texture(tMeta, uv);
  }

  void main() {
    vec4 cColor = texture(tColor, vUv);
    vec4 cMeta  = texture(tMeta, vUv);
    int edgeGroupID = int(floor(cMeta.z * 51.0 + 0.5));

    float d0, d1, d2, d3;
    vec4 mA = tap(vec2(-1.0, -1.0), d0);
    vec4 mB = tap(vec2( 1.0,  1.0), d1);
    vec4 mC = tap(vec2( 1.0, -1.0), d2);
    vec4 mD = tap(vec2(-1.0,  1.0), d3);
    float cDepth = max(linearizeDepth(texture(tDepth, vUv).r), 1.0);

    float idAB = 204.0 * (mB.w - mA.w);
    float idCD = 204.0 * (mD.w - mC.w);
    float dAB = (d1 - d0) / cDepth * 66.0;
    float dCD = (d3 - d2) / cDepth * 66.0;
    vec2 eAB = 3.0 * (mB.xy - mA.xy) + vec2(idAB + dAB);
    vec2 eCD = 3.0 * (mD.xy - mC.xy) + vec2(idCD + dCD);
    float e = sqrt(dot(eAB, eAB) + dot(eCD, eCD));

    float fw = max(fwidth(e), 1e-4);
    float t = clamp((e - (0.5 - fw)) / (2.0 * fw), 0.0, 1.0);
    float edgeFactor = t * t * (3.0 - 2.0 * t) * uOutlineStrength;

    vec3 finalRgb = cColor.rgb;
    if (edgeGroupID > 0 && edgeFactor > 0.1) {
      vec3 target = 0.6 * cColor.rgb;
      if (edgeGroupID > 1) {
        int i = clamp(edgeGroupID - 2, 0, 9);
        target = uIsDay > 0.5 ? EDGE_DAY[i] : EDGE_NIGHT[i];
      }
      finalRgb = cColor.rgb + (target - cColor.rgb) * edgeFactor * uEdgeBlend;
    }
    fragColor = vec4(finalRgb, 1.0);
  }
`;

export function setOutlineTargetSize(mat: THREE.ShaderMaterial, w: number, h: number): void {
  const u = mat.uniforms as OutlinePostUniforms;
  u.uTexelSize.value.set(1 / w, 1 / h);
  u.uEdgeWidth.value = 1.2 * h / 2160;
}

export function createOutlinePostMaterial(
  near: number,
  far: number,
  isDay: boolean
): THREE.ShaderMaterial {
  const uniforms: OutlinePostUniforms = {
    tColor: { value: null },
    tMeta: { value: null },
    tDepth: { value: null },
    uTexelSize: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
    uCameraNear: { value: near },
    uCameraFar: { value: far },
    uIsDay: { value: isDay ? 1.0 : 0.0 },
    // Recorded from PS_OutlinesRender's constant buffer in game: strength +0x2C = 0.3
    // (PSO field f33f3919), blend +0x04 = 0.8, width +0x00 = 1.2 px at 2160 lines
    // (scaled to this target's height by setOutlineTargetSize).
    uOutlineStrength: { value: 0.3 },
    uEdgeWidth: { value: 1.2 * 720 / 2160 },
    uEdgeBlend: { value: 0.8 },
  };

  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: OUTLINE_POST_VERTEX_SHADER,
    fragmentShader: OUTLINE_POST_FRAGMENT_SHADER,
    uniforms,
    depthTest: false,
    depthWrite: false,
  });
}

// ---------------------------------------------------------------------------
// PS_InteriorDraw_3e9c96e1_Wrapped: Multi-Floor Interior Floorplan Shader
// ---------------------------------------------------------------------------

export interface InteriorShaderUniforms {
  [uniform: string]: THREE.IUniform;
  uInteriorPalette: THREE.IUniform<THREE.Vector3[]>;
  uOpacity: THREE.IUniform<number>;
  uHeightScale: THREE.IUniform<number>;
  uYOffset: THREE.IUniform<number>;
}

const INTERIOR_VERTEX_SHADER = /* glsl */ `
  in vec4 aColor0;
  in vec4 aColor1;

  uniform float uHeightScale;
  uniform float uYOffset;

  out vec3 vNormal;
  out vec4 vColor0;
  out vec4 vColor1;

  void main() {
    vColor0 = aColor0;
    vColor1 = aColor1;

    vec3 pos = position;
    pos.y = pos.y * mix(0.05, 1.0, uHeightScale) + uYOffset;

    vec4 worldPos = modelMatrix * vec4(pos, 1.0);
    vNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
    ${LOGDEPTH_VS}
  }
`;

const INTERIOR_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform vec3 uInteriorPalette[10];
  uniform float uOpacity;

  in vec3 vNormal;
  in vec4 vColor0;
  in vec4 vColor1;

  ${LOGDEPTH_FS_PARS}
  // One output per pass: the colour pass and the META_PASS twin each write a single target (see
  // GBuffer in boot.ts); the unwritten one is a plain variable the compiler drops.
  #ifdef META_PASS
  layout(location = 0) out vec4 gMeta;
  vec4 gColor;
  #else
  layout(location = 0) out vec4 gColor;
  vec4 gMeta;
  #endif

  ${OCT_ENCODE_GLSL}

  void main() {
    ${LOGDEPTH_FS}
    if (uOpacity <= 0.005) discard;

    int palIdx = clamp(int(floor(vColor1.r * 26.0 + 0.001)), 0, 9);
    vec3 rgb = uInteriorPalette[palIdx] * vColor0.rgb;
    float alpha = vColor0.a * uOpacity;
    if (alpha <= 0.01) discard;

    gColor = vec4(rgb, alpha);
    gMeta = vec4(octEncode(normalize(vNormal)) * 0.5 + 0.5, vColor1.g, 112.0 / 255.0);
  }
`;

export function parseHexPalette(hexList: string[]): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < 10; i++) {
    const c = new THREE.Color(hexList[i] || '#ffffff');
    out.push(new THREE.Vector3(c.r, c.g, c.b));
  }
  return out;
}

export function createInteriorMaterial(
  paletteHex: string[] = [
    '#ffffff', '#111e32', '#19283c', '#1f2d42', '#3c3e51',
    '#3c3e51', '#2c3651', '#2b3055', '#b0a269', '#655c4f',
  ]
): THREE.ShaderMaterial {
  const uniforms: InteriorShaderUniforms = {
    uInteriorPalette: { value: parseHexPalette(paletteHex) },
    uOpacity: { value: 1.0 },
    uHeightScale: { value: 1.0 },
    uYOffset: { value: 1.2 },
  };

  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: INTERIOR_VERTEX_SHADER,
    fragmentShader: INTERIOR_FRAGMENT_SHADER,
    uniforms,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: true,
    userData: { gbuffer: true },
  });
}

const metaTwins = new WeakMap<THREE.Material, THREE.Material>();
const metaSynced = new WeakMap<THREE.Material, number>();
let metaFrame = 0;

/** Starts a meta pass: each twin's render state is then copied once, not once per mesh. */
export function beginMetaPass(): void {
  metaFrame++;
}

/**
 * The material a mesh draws with in the meta pass. G-buffer materials get a META_PASS twin sharing
 * their uniforms; anything else writes depth only, as it left the meta target untouched when both
 * were one two-output target. The twin's render state is copied from the original on every call.
 */
export function metaTwinOf(mat: THREE.Material): THREE.Material {
  let t = metaTwins.get(mat);
  if (!t) {
    if (mat.userData.gbuffer) {
      const sm = (mat as THREE.ShaderMaterial).clone();
      sm.uniforms = (mat as THREE.ShaderMaterial).uniforms;
      sm.defines = { ...(mat as THREE.ShaderMaterial).defines, META_PASS: '' };
      t = sm;
    } else {
      t = new THREE.MeshBasicMaterial({ colorWrite: false });
    }
    metaTwins.set(mat, t);
  }
  if (metaSynced.get(t) === metaFrame) return t;
  metaSynced.set(t, metaFrame);
  t.visible = mat.visible;
  t.transparent = mat.transparent;
  t.depthTest = mat.depthTest;
  t.depthWrite = mat.depthWrite;
  t.depthFunc = mat.depthFunc;
  t.side = mat.side;
  t.polygonOffset = mat.polygonOffset;
  t.polygonOffsetFactor = mat.polygonOffsetFactor;
  t.polygonOffsetUnits = mat.polygonOffsetUnits;
  (t as THREE.MeshBasicMaterial).wireframe = (mat as THREE.MeshBasicMaterial).wireframe ?? false;
  if (mat.userData.gbuffer) {
    t.blending = mat.blending;
    t.blendSrc = mat.blendSrc;
    t.blendDst = mat.blendDst;
    t.blendEquation = mat.blendEquation;
    t.blendSrcAlpha = mat.blendSrcAlpha;
    t.blendDstAlpha = mat.blendDstAlpha;
    t.blendEquationAlpha = mat.blendEquationAlpha;
    t.premultipliedAlpha = mat.premultipliedAlpha;
    t.opacity = mat.opacity;
    t.alphaTest = mat.alphaTest;
  }
  return t;
}
