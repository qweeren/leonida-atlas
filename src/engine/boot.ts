import * as THREE from 'three';

// Hand-off from the inline boot script in index.html (see the comment there).
interface AtlasBoot {
  gl: WebGL2RenderingContext | null;
  canvas: HTMLCanvasElement | null;
  fetchBuffer: ((url: string) => Promise<ArrayBuffer>) | null;
  early?: Record<string, Promise<Response>>;
  version?: string;
  scissor?: Int32Array;
  viewport?: Int32Array;
}

const boot = (window as unknown as { __atlasBoot?: AtlasBoot }).__atlasBoot;

/** The early-created WebGL2 context, once; later callers create their own. */
export function takeBootContext(): { canvas: HTMLCanvasElement; context: WebGL2RenderingContext } | null {
  if (!boot?.gl || !boot.canvas || boot.gl.isContextLost()) return null;
  const out = { canvas: boot.canvas, context: boot.gl };
  // Each getParameter read is a synchronous GPU round trip. three.js reads VERSION (constant for a
  // context) and the initial SCISSOR_BOX and VIEWPORT (unchanged since the boot script read them)
  // once at setup; answer those from the boot script's reads, everything else from the context.
  const gl = boot.gl;
  const get = gl.getParameter.bind(gl);
  const once = new Map<number, unknown>();
  if (boot.scissor) once.set(gl.SCISSOR_BOX, boot.scissor);
  if (boot.viewport) once.set(gl.VIEWPORT, boot.viewport);
  const version = boot.version;
  gl.getParameter = (p: number) => {
    if (p === gl.VERSION && version) return version;
    if (once.has(p)) {
      const v = once.get(p);
      once.delete(p);
      return v;
    }
    return get(p);
  };
  boot.gl = null;
  boot.canvas = null;
  return out;
}

export const bootFetchBuffer = boot?.fetchBuffer ?? null;

/** A response the boot script already requested, once. */
export function takeBootResponse(url: string): Promise<Response> | null {
  const p = boot?.early?.[url];
  if (!p) return null;
  delete boot!.early![url];
  return p;
}


export const RENDERER_PARAMS = {
  antialias: true,
  powerPreference: 'high-performance',
  logarithmicDepthBuffer: true,
} as const;

let early: THREE.WebGLRenderer | null = null;

function makeRenderer(): THREE.WebGLRenderer {
  const r = new THREE.WebGLRenderer({ ...takeBootContext(), ...RENDERER_PARAMS });
  // Shader error checks read each program's info logs on first use: synchronous GPU round trips
  // (~25 ms each while geometry uploads). Kept for development, off in production builds.
  r.debug.checkShaderErrors = import.meta.env.DEV;
  return r;
}

/**
 * Builds the three.js renderer (on the boot context when there is one) before React renders.
 * Its constructor makes dozens of synchronous GL queries; once the UI has painted, each one waits
 * behind the GPU process rasterizing that UI (~0.5 s on a cold profile), so they go first.
 */
export function createEarlyRenderer(): void {
  if (early) return;
  early = makeRenderer();
  // Sized now for the same reason: resizing the drawing buffer also waits on the GPU process.
  const dpr = Math.min(window.devicePixelRatio, 2);
  early.setPixelRatio(dpr);
  early.setSize(window.innerWidth, window.innerHeight);
  // And the G-buffer: its first bind allocates the attachments and checks the framebuffer, which
  // waits on the GPU process the same way.
  earlyTarget = new GBuffer(Math.max(1, Math.floor(window.innerWidth * dpr)), Math.max(1, Math.floor(window.innerHeight * dpr)));
  early.setRenderTarget(earlyTarget.color);
  early.setRenderTarget(earlyTarget.meta);
  early.setRenderTarget(null);
}

let earlyTarget: GBuffer | null = null;

/**
 * The map's G-buffer: colour (with the sampled depth) and meta, as two single-output targets drawn
 * in two passes. Not one two-output target: ANGLE's D3D11 backend links each program for a single
 * output and compiles a second pixel shader at the first draw into two, synchronously on the GPU
 * process's main thread (~20 ms a program), which put ~90 ms on every cold load.
 */
export class GBuffer {
  color: THREE.WebGLRenderTarget;
  meta: THREE.WebGLRenderTarget;
  constructor(rw: number, rh: number) {
    const depthTex = new THREE.DepthTexture(rw, rh);
    depthTex.format = THREE.DepthFormat;
    depthTex.type = THREE.UnsignedIntType;
    depthTex.minFilter = THREE.NearestFilter;
    depthTex.magFilter = THREE.NearestFilter;
    const opts = {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
    } as const;
    this.color = new THREE.WebGLRenderTarget(rw, rh, { ...opts, depthTexture: depthTex });
    this.meta = new THREE.WebGLRenderTarget(rw, rh, opts);
  }
  get width(): number { return this.color.width; }
  get height(): number { return this.color.height; }
  setSize(rw: number, rh: number): void {
    this.color.setSize(rw, rh);
    this.meta.setSize(rw, rh);
  }
  dispose(): void {
    this.color.dispose();
    this.meta.dispose();
  }
}

/** The early renderer and G-buffer, if built, for work that should start before React. */
export function peekEarly(): { renderer: THREE.WebGLRenderer; target: GBuffer } | null {
  return early && earlyTarget ? { renderer: early, target: earlyTarget } : null;
}

/** The early G-buffer when its size matches, once; otherwise a new one. */
export function takeMrtTarget(rw: number, rh: number): GBuffer {
  const t = earlyTarget;
  earlyTarget = null;
  if (t && t.width === rw && t.height === rh) return t;
  t?.dispose();
  return new GBuffer(rw, rh);
}

/** The early renderer, once; otherwise a new one. */
export function takeRenderer(): THREE.WebGLRenderer {
  const r = early ?? makeRenderer();
  early = null;
  return r;
}
