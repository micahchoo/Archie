// Display-master bake: on import of a phone photo with EXIF orientation, generate an
// UPRIGHT derivative so everything downstream — OSD, Annotorious coords, publish — is orientation-blind
// (the decision's whole point: "ZERO orientation-awareness in the coord layer"). The original is
// preserved separately (store.saveOriginalFile); this produces the master the object's `source` points at.
//
// Browser-only (createImageBitmap + canvas) — verified in the browser, not headless. The pixel push
// is delegated to the browser via `imageOrientation: "from-image"`, which decodes already-upright;
// the core reader (readExifOrientation) decides WHETHER to bake and records the orientation/transform.
// The dimension math (fitWithin) is the headless-tested core seam; only the canvas re-encode is here.
import { fitWithin, exceedsCap } from "@render/core";
import { colorSpaceOf, drawTurned, pictureContext, type ColorSpace, type Turn } from "./picture-canvas.js";

export interface BakedMaster {
  blob: Blob;
  width: number;
  height: number;
  /** The thumbnail, when the caller asked for one. `null`: the master is small enough to be its own
   *  thumbnail. `undefined`: not asked for, or it failed — the master is still good, so bake it with
   *  {@link bakeThumbnail}. */
  thumb?: Blob | null | undefined;
  /** The size before it was made smaller, turned as the result is. Absent: it has all its pixels. */
  from?: { width: number; height: number } | undefined;
}

export interface BakeOptions {
  /** Also return a thumbnail with this longer edge, from the same decode. Omit = master only. */
  thumbDim?: number | undefined;
  /** Cap the longer edge to this many px (downscale-only, LARGE-MEDIA-MEMORY-CEILING #4). Omit or 0
   *  = keep full dimensions. */
  maxDim?: number;
  /** Output mime. Default "image/png", which loses nothing. Pass the SOURCE mime for an import:
   *  re-encoding a JPEG photo to PNG would bloat it. */
  mime?: string;
  /** Encode quality (0–1) for a lossy `mime` (jpeg/webp). Default 0.92. Ignored for png. */
  quality?: number;
  /** Turn the upright picture clockwise by so many degrees. */
  rotate?: Turn["rotate"];
}

/** A thumbnail tolerates more compression than the master. Same value in bake-worker.ts. */
const THUMB_QUALITY = 0.8;

/** Shared encode tail: draw `source` into a target-sized canvas and encode. `what` names the output in
 *  errors. With `thumbDim`, also make the thumbnail, from the master's own pixels. The canvas is emptied at
 *  the end, because its pixels otherwise stay until garbage collection. */
async function encode(source: ImageBitmap | HTMLCanvasElement, width: number, height: number, mime: string, quality: number, what: string, colors: ColorSpace, thumbDim?: number, rotate: Turn["rotate"] = 0): Promise<{ blob: Blob; thumb: Blob | null | undefined }> {
  const canvas = document.createElement("canvas");
  try {
    canvas.width = width;
    canvas.height = height;
    const ctx = pictureContext(canvas, colors, what);
    drawTurned(ctx, source, width, height, { flipX: false, flipY: false, rotate }); // dest dims = the downscale
    const lossy = mime === "image/jpeg" || mime === "image/webp";
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, lossy ? quality : undefined));
    if (!blob) throw new Error(`canvas.toBlob produced no ${what}`);
    return { blob, thumb: await thumbFrom(canvas, thumbDim, mime, colors) };
  } finally {
    canvas.width = canvas.height = 0;
  }
}

/** The thumbnail for a master whose pixels are `source`. Same result as {@link bakeThumbnail} on the
 *  stored master, without the second decode. So `source` must be what the master holds: its own canvas
 *  when it was re-encoded. Shrinking the larger original instead gives a visibly different thumbnail.
 *  Never throws: a thumbnail failure must not cost the caller a good master. */
async function thumbFrom(source: ImageBitmap | HTMLCanvasElement, dim: number | undefined, mime: string, colors: ColorSpace): Promise<Blob | null | undefined> {
  if (dim === undefined) return undefined;
  if (!exceedsCap(source.width, source.height, dim)) return null;
  try {
    const target = fitWithin(source.width, source.height, dim);
    return (await encode(source, target.width, target.height, mime, THUMB_QUALITY, "thumbnail", colors)).blob;
  } catch (e) {
    console.warn("bake: no thumbnail with the master", e);
    return undefined;
  }
}

/** Re-encode `file` to a display master via the browser canvas. Dimensions come from the decoded
 *  (upright) bitmap, optionally capped to `maxDim` on the longer edge (aspect-preserving downscale) —
 *  deterministic, and exactly what the stored master measures. Default output is PNG; an
 *  import passes `mime` to keep the format of its source. */
export async function bakeDisplayMaster(file: Blob, opts: BakeOptions = {}): Promise<BakedMaster> {
  const { maxDim = 0, mime = "image/png", quality = 0.92, thumbDim, rotate = 0 } = opts;
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const [width, height] = rotate % 180 ? [bmp.height, bmp.width] : [bmp.width, bmp.height];
    const target = maxDim > 0 ? fitWithin(width, height, maxDim) : { width, height };
    const { blob, thumb } = await encode(bmp, target.width, target.height, mime, quality, "display master", await colorSpaceOf(file), thumbDim, rotate);
    return { blob, width: target.width, height: target.height, thumb, from: target.width < width ? { width, height } : undefined };
  } finally {
    bmp.close();
  }
}

/** Bake a small gallery/overview THUMBNAIL from an already-baked display master (the grid loads this, not
 *  the full master — the multi-object load win). Decodes the master (already ≤ MAX_MASTER_DIM, so cheap)
 *  and downscales to `dim` on the longer edge in the SAME `mime` (so the stored name's extension stays
 *  truthful). Returns null when the master is already within `dim` — then there's nothing to gain and the
 *  caller leaves the object thumbnail-less (the grid uses the master). Lossy mimes use `quality` (default
 *  0.8 — a thumbnail tolerates more compression than the master). */
export async function bakeThumbnail(master: Blob, dim: number, mime: string, quality = THUMB_QUALITY): Promise<Blob | null> {
  const bmp = await createImageBitmap(master);
  try {
    if (!exceedsCap(bmp.width, bmp.height, dim)) return null; // master already small — use it directly
    const target = fitWithin(bmp.width, bmp.height, dim);
    return (await encode(bmp, target.width, target.height, mime, quality, "thumbnail", await colorSpaceOf(master))).blob; // awaited so bmp closes after the encode
  } finally {
    bmp.close();
  }
}

/** Decode `file` ONCE to read its dimensions; if it exceeds `maxDim` on the longer edge, re-encode a
 *  downscaled master (preserving `mime`, quality 0.92 for lossy); otherwise return the file untouched
 *  with its real dimensions. Used by the non-rotated import path to avoid the double-decode of probing
 *  dims with a separate `<img>` and then re-decoding to bake (POLISH P6). `thumbDim` as in
 *  {@link BakeOptions}. */
export async function downscaleIfNeeded(file: Blob, maxDim: number, mime: string, thumbDim?: number): Promise<BakedMaster> {
  const bmp = await createImageBitmap(file);
  try {
    if (!exceedsCap(bmp.width, bmp.height, maxDim)) {
      return { blob: file, width: bmp.width, height: bmp.height, thumb: await thumbFrom(bmp, thumbDim, mime, await colorSpaceOf(file)) }; // under cap → keep the raw bytes
    }
    const target = fitWithin(bmp.width, bmp.height, maxDim);
    const { blob, thumb } = await encode(bmp, target.width, target.height, mime, 0.92, "downscaled master", await colorSpaceOf(file), thumbDim);
    return { blob, width: target.width, height: target.height, thumb, from: { width: bmp.width, height: bmp.height } };
  } finally {
    bmp.close();
  }
}
