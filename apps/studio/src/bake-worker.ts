// Ingest bake worker — the off-main-thread half of bake-async.ts.
//
// Mirrors bake.ts exactly, with OffscreenCanvas in place of document.createElement("canvas") (there is
// no DOM here). The dimension math is the SAME imported core seam (fitWithin / exceedsCap), so the two
// implementations cannot drift on the part that decides what gets stored.
// The DOM-FREE subpath, deliberately — NOT the "@render/core" barrel, which re-exports
// text/sanitize.ts and dies on import in a worker (no DOM for DOMPurify to attach to).
// See packages/render-core/src/worker.ts for the measurement and the failing line.
import { fitWithin, exceedsCap } from "@render/core/worker";
import { colorSpaceOf, drawTurned, pictureContext, type ColorSpace, type Turn } from "./picture-canvas.js";

interface MasterMsg { kind: "master"; id: number; file: Blob; maxDim: number; mime: string; quality: number; thumbDim?: number; rotate?: Turn["rotate"] }
interface ThumbMsg { kind: "thumb"; id: number; master: Blob; dim: number; mime: string; quality: number }
interface DownscaleMsg { kind: "downscale"; id: number; file: Blob; maxDim: number; mime: string; thumbDim?: number }

/** A thumbnail tolerates more compression than the master. Same value in bake.ts. */
const THUMB_QUALITY = 0.8;

/** Shared encode tail: draw `source` into a target-sized OffscreenCanvas and encode. With `thumbDim`, also
 *  make the thumbnail, from the master's own pixels. The canvas is emptied at the end, because its pixels
 *  (about 17 MB) otherwise stay until garbage collection, and a publish makes hundreds before that. */
async function encode(source: ImageBitmap | OffscreenCanvas, width: number, height: number, mime: string, quality: number, colors: ColorSpace, thumbDim?: number, rotate: Turn["rotate"] = 0): Promise<{ blob: Blob; thumb: Blob | null | undefined }> {
  const canvas = new OffscreenCanvas(width, height);
  try {
    const ctx = pictureContext(canvas, colors, "a bake");
    drawTurned(ctx, source, width, height, { flipX: false, flipY: false, rotate });
    const lossy = mime === "image/jpeg" || mime === "image/webp";
    const blob = await canvas.convertToBlob(lossy ? { type: mime, quality } : { type: mime });
    return { blob, thumb: await thumbFrom(canvas, thumbDim, mime, colors) };
  } finally {
    canvas.width = canvas.height = 0;
  }
}

/** bake.ts's `thumbFrom`: `source` holds the master's pixels; null = already small; undefined = not asked
 *  for, or failed. Never throws, because an error reply would refuse a good master. */
async function thumbFrom(source: ImageBitmap | OffscreenCanvas, dim: number | undefined, mime: string, colors: ColorSpace): Promise<Blob | null | undefined> {
  if (dim === undefined) return undefined;
  if (!exceedsCap(source.width, source.height, dim)) return null;
  try {
    const t = fitWithin(source.width, source.height, dim);
    return (await encode(source, t.width, t.height, mime, THUMB_QUALITY, colors)).blob;
  } catch (e) {
    console.warn("bake-worker: no thumbnail with the master", e);
    return undefined;
  }
}

// Nothing can say which job this was, so report it the one way that ends them all: as a worker error.
self.onmessageerror = () => { throw new Error("a bake request could not be read"); };

self.onmessage = async (e: MessageEvent<MasterMsg | ThumbMsg | DownscaleMsg>) => {
  const msg = e.data;
  const post = (m: unknown) => (self as unknown as Worker).postMessage(m);
  try {
    if (msg.kind === "master") {
      // imageOrientation: "from-image" — the EXIF bake contract from bake.ts (decode already upright).
      const bmp = await createImageBitmap(msg.file, { imageOrientation: "from-image" });
      try {
        const [width, height] = (msg.rotate ?? 0) % 180 ? [bmp.height, bmp.width] : [bmp.width, bmp.height];
        const t = msg.maxDim > 0 ? fitWithin(width, height, msg.maxDim) : { width, height };
        const { blob, thumb } = await encode(bmp, t.width, t.height, msg.mime, msg.quality, await colorSpaceOf(msg.file), msg.thumbDim, msg.rotate);
        post({ kind: "done", id: msg.id, blob, thumb, width: t.width, height: t.height, from: t.width < width ? { width, height } : undefined });
      } finally { bmp.close(); }
      return;
    }
    if (msg.kind === "thumb") {
      const bmp = await createImageBitmap(msg.master);
      try {
        if (!exceedsCap(bmp.width, bmp.height, msg.dim)) { post({ kind: "done", id: msg.id, blob: null }); return; }
        const t = fitWithin(bmp.width, bmp.height, msg.dim);
        const { blob } = await encode(bmp, t.width, t.height, msg.mime, msg.quality, await colorSpaceOf(msg.master));
        post({ kind: "done", id: msg.id, blob, width: t.width, height: t.height });
      } finally { bmp.close(); }
      return;
    }
    // downscale: return the ORIGINAL bytes untouched when already under the cap (bake.ts contract).
    const bmp = await createImageBitmap(msg.file);
    try {
      if (!exceedsCap(bmp.width, bmp.height, msg.maxDim)) {
        const thumb = await thumbFrom(bmp, msg.thumbDim, msg.mime, await colorSpaceOf(msg.file));
        post({ kind: "done", id: msg.id, blob: msg.file, thumb, width: bmp.width, height: bmp.height });
        return;
      }
      const t = fitWithin(bmp.width, bmp.height, msg.maxDim);
      const { blob, thumb } = await encode(bmp, t.width, t.height, msg.mime, 0.92, await colorSpaceOf(msg.file), msg.thumbDim);
      post({ kind: "done", id: msg.id, blob, thumb, width: t.width, height: t.height, from: { width: bmp.width, height: bmp.height } });
    } finally { bmp.close(); }
  } catch (err) {
    post({ kind: "error", id: msg.id, message: String((err as Error)?.message ?? err) });
  }
};
