// The file of a picture as a person gives it, made into what Archie stores: an upright picture that a browser can show, not
// larger than MAX_MASTER_DIM, with its size and its credits. For an import, and for an item that gets another picture.
import { MAX_MASTER_DIM, isOrientationNoop, orientationTransform, readExifOrientation } from "@render/core";
import { bakeDisplayMasterAsync, bakeThumbnailAsync, downscaleIfNeededAsync } from "./bake-async.js";
import { THUMB_DIM, TURNED_QUALITY } from "./picture-canvas.js";
import type { ObjectMeta, ObjectProvenance } from "./store.js";
import { isTiffMime, transcodeTiff } from "./tiff-transcode.js";

/** The name of a file as storage writes it, after the id of its item. The browser's store takes any length, but a disk takes
 *  255 bytes, so a linked folder or a website could not be written. The ending stays, because it says what the file is. The
 *  rest leaves room for what a move, a turn or a copy puts around it. The whole name is still in the title. */
export function storedName(name: string): string {
  const safe = name.replace(/[^a-zA-Z0-9._-]/g, "_"), ending = /\.[^.]{1,10}$/.exec(safe)?.[0] ?? "";
  return safe.slice(0, safe.length - ending.length).slice(0, 100) + ending;
}

export interface PictureFile {
  master: Blob;
  /** Its name in the store. */
  name: string;
  width: number;
  height: number;
  /** For a photo that was turned upright: its file goes to the originals, under this `originalName`. */
  provenance?: ObjectProvenance;
  asAdded: NonNullable<ObjectMeta["asAdded"]>;
  /** Null: the picture itself is small enough. It can fail, and the picture is good without it. */
  thumb(): Promise<Blob | null>;
}

/** `before` comes before the name in the store: the id of the item. Null: this browser cannot read it as a picture. */
export async function readPicture(file: File, bytes: ArrayBuffer, before: string): Promise<PictureFile | null> {
  const orientation = readExifOrientation(bytes), safe = storedName(file.name), named = (ending: string) => `${before}${safe.replace(/\.[^.]+$/, "")}.${ending}`;
  let mime = file.type, name = `${before}${safe}`, provenance: ObjectProvenance | undefined;
  let drawn: { blob: Blob; width: number; height: number; /** Undefined: still to bake. */ thumb?: Blob | null | undefined; from?: { width: number; height: number } | undefined };
  // A damaged file, or a format that this engine lacks, is refused by createImageBitmap in each of these.
  try {
    if (isTiffMime(file.type)) {
      // Browsers have no TIFF decoder. The WebP is 8 to 15 times smaller than an LZW source of the same quality
      // (docs/research/browser-storage-quota.md, follow-up 3). The TIFF itself is not kept: that would cost the space again.
      drawn = await transcodeTiff(bytes, MAX_MASTER_DIM);
      mime = "image/webp";
      name = named("webp");
    } else if (!isOrientationNoop(orientation)) {
      // Upright, so that no place on it depends on the tag. The untouched file is kept for citation.
      // A JPEG, because only a JPEG has this tag, whatever its name says. A PNG of a photo is five to nine times as large.
      mime = "image/jpeg";
      drawn = await bakeDisplayMasterAsync(file, { maxDim: MAX_MASTER_DIM, thumbDim: THUMB_DIM, mime, quality: TURNED_QUALITY });
      provenance = { exifOrientation: orientation, transform: orientationTransform(orientation), originalName: name };
      name = named("jpg");
    } else drawn = await downscaleIfNeededAsync(file, MAX_MASTER_DIM, mime, THUMB_DIM); // the file itself when it is not too large
  } catch (e) {
    console.warn(`[picture] could not decode ${file.name}`, e);
    return null;
  }
  const { width, height, from = { width, height } } = drawn, isWhole = !drawn.from && !isTiffMime(file.type); // then `drawn.blob` is the file
  const asAdded = { ...from, type: file.type, ...(isWhole || provenance ? { kept: true as const } : {}) };
  let master = drawn.blob;
  // A canvas writes a PNG for a kind that it cannot write, such as a WebP in WebKitGTK. The name says what the file is.
  if (master.type === "image/png" && mime !== master.type) {
    mime = master.type;
    name = named("png");
  }
  // Drawn again, so it has pixels only: put the credits back. For a TIFF and a picture over the size limit this is
  // the only copy that Archie keeps.
  if (master.size !== file.size) {
    master = await import("./location/credits.js").then((m) => m.withCredits(drawn.blob, file)).catch((e: unknown) => {
      console.warn(`[picture] the credits of ${file.name} stay behind`, e);
      return drawn.blob;
    });
  }
  return {
    master, name, width, height, asAdded, ...(provenance ? { provenance } : {}),
    thumb: async () => (drawn.thumb === undefined ? bakeThumbnailAsync(master, THUMB_DIM, mime) : drawn.thumb),
  };
}
