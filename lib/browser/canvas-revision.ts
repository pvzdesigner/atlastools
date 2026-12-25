// Tracks 2D canvas writes so WebGL previews can skip redraws while idle.
// Live skin canvases are painted by editors without a React state change, so the
// preview compares this revision instead of re-uploading the texture every frame.

type RevisionCanvas = HTMLCanvasElement & { __rcRevision?: number };

let patched = false;

const WRITE_METHODS = [
  "drawImage",
  "clearRect",
  "fillRect",
  "strokeRect",
  "putImageData",
  "fill",
  "stroke",
  "fillText",
  "strokeText",
] as const;

export function watchCanvasWrites() {
  if (patched || typeof CanvasRenderingContext2D === "undefined") return;
  patched = true;
  const proto = CanvasRenderingContext2D.prototype as unknown as Record<string, unknown>;
  for (const name of WRITE_METHODS) {
    const original = proto[name];
    if (typeof original !== "function") continue;
    proto[name] = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
      const canvas = this.canvas as RevisionCanvas | undefined;
      if (canvas) canvas.__rcRevision = (canvas.__rcRevision || 0) + 1;
      return (original as (...inner: unknown[]) => unknown).apply(this, args);
    };
  }
}

export function canvasSignature(canvas: HTMLCanvasElement | null | undefined) {
  if (!canvas) return "";
  return `${(canvas as RevisionCanvas).__rcRevision || 0}:${canvas.width}x${canvas.height}`;
}
