// Hand-off from the inline boot script in index.html (see the comment there).
interface AtlasBoot {
  gl: WebGL2RenderingContext | null;
  canvas: HTMLCanvasElement | null;
  fetchBuffer: ((url: string) => Promise<ArrayBuffer>) | null;
}

const boot = (window as unknown as { __atlasBoot?: AtlasBoot }).__atlasBoot;

/** The early-created WebGL2 context, once; later callers create their own. */
export function takeBootContext(): { canvas: HTMLCanvasElement; context: WebGL2RenderingContext } | null {
  if (!boot?.gl || !boot.canvas || boot.gl.isContextLost()) return null;
  const out = { canvas: boot.canvas, context: boot.gl };
  boot.gl = null;
  boot.canvas = null;
  return out;
}

export const bootFetchBuffer = boot?.fetchBuffer ?? null;
