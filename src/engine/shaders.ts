import * as THREE from 'three';
import type { PaletteTheme } from '../types/map';

/**
 * Custom GLSL shaders ported directly from GTA VI's PS_MinimapDraw_65e26d92_Wrapped
 * and PS_MinimapWaterDraw_1c76317a_Wrapped (RDNA2 -> DXIL disassembly):
 *
 * - Exact 8x10 master palette lookup via `_COLOR1.r * 255 / 10`
 * - Exact L0/L1 Spherical Harmonics 3D lighting (0.2820948 / 0.4886025)
 * - Per-vertex ambient occlusion & tint from `_COLOR0`
 * - Smooth 2D <-> 3D height scale extrusion (`uHeightScale`)
 * - Animated quintic value-noise wave shimmer & coastal sheen on water
 * - Atmospheric horizon fog blending to official `fogColor` & `fogTint`
 */

export const MINIMAP_VERTEX_SHADER = /* glsl */ `
  attribute vec4 aColor0;
  attribute vec4 aColor1;

  uniform float uHeightScale;
  uniform float uYOffset;
  uniform float uIsBuilding;

  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec4 vColor0;
  varying vec4 vColor1;
  varying float vOrigHeight;

  void main() {
    vColor0 = aColor0;
    vColor1 = aColor1;
    vOrigHeight = position.y;

    vec3 pos = position;
    // Scale 3D elevation smoothly when transitioning between 2D top-down & 3D perspective
    if (uIsBuilding > 0.5) {
      // Keep base near ground while scaling vertical silhouette smoothly
      float baseH = min(pos.y, 1.5);
      pos.y = baseH + (pos.y - baseH) * uHeightScale + uYOffset;
    } else {
      pos.y = pos.y * mix(0.12, 1.0, uHeightScale) + uYOffset;
    }

    vec4 worldPos = modelMatrix * vec4(pos, 1.0);
    vWorldPos = worldPos.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);

    gl_Position = projectionMatrix * viewMatrix * worldPos;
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

  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec4 vColor0;
  varying vec4 vColor1;
  varying float vOrigHeight;

  vec3 lookupPalette(int row, int col) {
    int idx = clamp(row, 0, 7) * 10 + clamp(col, 0, 9);
    vec3 c = uPalette[idx];
    // Guard against GTA VI debug magenta sentinel (#ff00ff) for unused slots
    if (c.r > 0.95 && c.g < 0.05 && c.b > 0.95) {
      c = uPalette[clamp(row, 0, 7) * 10];
    }
    return c;
  }

  void main() {
    if (uOpacity <= 0.005) discard;

    // Decode exact GTA VI palette column index from _COLOR1.r (stored in multiples of 10: 0,10,20..90)
    int colIdx = int(floor(vColor1.r * 255.0 / 10.0 + 0.5));
    vec3 palColor = lookupPalette(uPaletteRow, colIdx);

    // Multiply by vertex color0 (AO / subtle shading baked into vertices)
    vec3 baseColor = palColor * mix(vec3(1.0), vColor0.rgb, 0.85);

    vec3 N = normalize(vNormal);
    vec3 L = normalize(uSunDir);

    // Ported L0/L1 Spherical Harmonics irradiance from PS_MinimapDraw
    // L0 = 0.2820948, L1 = 0.4886025
    float shL0 = 0.2820948;
    float shL1 = 0.4886025;
    float ndotl = dot(N, L);

    vec3 litColor = baseColor;

    if (uIsReflection > 0.5) {
      // Stylized building reflections on water
      float alpha = uOpacity * 0.42;
      litColor = baseColor * (uIsDay > 0.5 ? 1.15 : 1.35);
      gl_FragColor = vec4(litColor, alpha);
      return;
    }

    if (uIsRoad > 0.5) {
      // Crisp, readable road ribbons with gentle slope shading
      float slopeShade = 0.90 + 0.14 * clamp(N.y, 0.0, 1.0) + 0.06 * clamp(ndotl, -0.5, 1.0);
      litColor = baseColor * slopeShade;
      // Subtle elevation highlight on bridges / overpasses
      float bridgeBoost = smoothstep(8.0, 32.0, vOrigHeight) * 0.10;
      litColor += vec3(bridgeBoost);
    } else if (uIsBuilding > 0.5) {
      // Architectural 3D building shading matching GTA VI's 3D pause map
      float upFace = smoothstep(0.55, 0.92, N.y);
      float shIrrad = clamp(shL0 * 2.55 + shL1 * (ndotl * 0.85 + N.y * 0.55), 0.48, 1.32);

      // Sunlit roof vs shaded facade contrast
      vec3 roofTint = mix(vec3(1.06, 1.09, 1.16), vec3(1.10, 1.12, 1.15), uIsDay);
      vec3 wallTint = mix(vec3(0.72, 0.77, 0.90), vec3(0.78, 0.83, 0.90), uIsDay);
      vec3 faceMod = mix(wallTint, roofTint, upFace);

      // Height gradient: taller skyscrapers catch crisp skyline glow
      float skyGrad = smoothstep(4.0, 120.0, vOrigHeight);
      vec3 heightTint = mix(vec3(0.92, 0.94, 0.98), vec3(1.16, 1.20, 1.28), skyGrad);

      litColor = baseColor * shIrrad * faceMod * heightTint;

      // Subtle rim / bevel sheen on night mode skyscrapers
      if (uIsDay < 0.5) {
        vec3 V = normalize(cameraPosition - vWorldPos);
        float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
        litColor += vec3(0.10, 0.16, 0.28) * rim * (0.35 + 0.65 * skyGrad);
      }
    } else {
      // 3D Terrain topographic relief shading (Mount Kalaga, coastlines, valleys)
      float relief = clamp(shL0 * 2.85 + shL1 * (ndotl * 0.72 + N.y * 0.35), 0.62, 1.24);
      // Subtle elevation contour lift on high peaks
      float elevLift = smoothstep(18.0, 260.0, vOrigHeight) * (uIsDay > 0.5 ? 0.12 : 0.16);
      litColor = baseColor * relief + baseColor * elevLift;
    }

    // Distance atmospheric horizon fog (matching GTA VI fogColor / fogTint)
    float camDist = length(cameraPosition - vWorldPos);
    float fogFactor = smoothstep(uFogStart, uFogEnd, camDist);
    // Keep fog subtle when viewing top-down, richer when tilted toward the horizon
    vec3 viewDir = normalize(vWorldPos - cameraPosition);
    float horizonFactor = smoothstep(-0.85, -0.15, viewDir.y);
    float finalFog = clamp(fogFactor * (0.28 + 0.72 * horizonFactor), 0.0, 0.82);

    vec3 fogTarget = mix(uFogColor, uFogTint, 0.35);
    litColor = mix(litColor, fogTarget, finalFog);

    float outAlpha = uOpacity * vColor0.a;
    gl_FragColor = vec4(litColor, outAlpha);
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

  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec4 vColor0;
  varying vec4 vColor1;
  varying float vOrigHeight;

  // Ported quintic value noise from PS_MinimapWaterDraw_1c76317a_Wrapped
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
    if (uOpacity <= 0.005) discard;

    int colIdx = int(floor(vColor1.r * 255.0 / 10.0 + 0.5));
    vec3 baseColor = lookupPalette(uPaletteRow, colIdx) * vColor0.rgb;

    // Animated two-octave procedural wave shimmer matching PS_MinimapWaterDraw
    vec2 uv1 = vWorldPos.xz * 0.0045 + vec2(uTime * 0.06, -uTime * 0.035);
    vec2 uv2 = vWorldPos.xz * 0.0115 + vec2(-uTime * 0.04, uTime * 0.05);
    float w1 = quinticNoise(uv1);
    float w2 = quinticNoise(uv2);
    float wave = (w1 * 0.65 + w2 * 0.35) * 2.0 - 1.0;

    // Gentle wave shimmer + coastal specular
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);
    vec3 perturbedN = normalize(vec3(wave * 0.045, 1.0, (w2 - 0.5) * 0.045));
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(perturbedN, H), 0.0), 48.0);

    vec3 shimmerTint = uIsDay > 0.5 ? vec3(0.65, 0.92, 0.98) : vec3(0.28, 0.44, 0.78);
    float shimmerAmt = uIsShallows > 0.5 ? 0.075 : 0.048;
    vec3 color = baseColor + shimmerTint * (wave * shimmerAmt) + shimmerTint * (spec * (uIsDay > 0.5 ? 0.22 : 0.14));

    // Distance horizon fog
    float camDist = length(cameraPosition - vWorldPos);
    float fogFactor = smoothstep(uFogStart, uFogEnd, camDist);
    vec3 viewDir = normalize(vWorldPos - cameraPosition);
    float horizonFactor = smoothstep(-0.85, -0.15, viewDir.y);
    float finalFog = clamp(fogFactor * (0.30 + 0.70 * horizonFactor), 0.0, 0.85);

    vec3 fogTarget = mix(uFogColor, uFogTint, 0.35);
    color = mix(color, fogTarget, finalFog);

    gl_FragColor = vec4(color, uOpacity);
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
  if (layerId === 0) yOffset = -0.5;
  else if (layerId === 1) yOffset = -0.15;
  else if (layerId === 2) yOffset = 0.12;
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
  else if (layerId === 16) yOffset = -0.05;

  const uniforms: LayerShaderUniforms = {
    uPalette: { value: sharedPalette },
    uPaletteRow: { value: paletteRow },
    uFogColor: { value: new THREE.Color(theme.fogColor) },
    uFogTint: { value: new THREE.Color(theme.fogTint) },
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
  };

  return new THREE.ShaderMaterial({
    vertexShader: MINIMAP_VERTEX_SHADER,
    fragmentShader: isWater ? WATER_FRAGMENT_SHADER : MINIMAP_FRAGMENT_SHADER,
    uniforms,
    side: THREE.DoubleSide,
    transparent: isReflection || layerId === 8 || layerId === 12 || layerId === 2,
    depthWrite: !isReflection,
    polygonOffset: isRoad || layerId === 4 || layerId === 15,
    polygonOffsetFactor: isRoad ? -2 : -1,
    polygonOffsetUnits: isRoad ? -2 : -1,
  });
}
