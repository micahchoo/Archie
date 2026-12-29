// Neutral home for the published-tree snapshot the pure publish planners share (Phase 3, slice C):
// the `path -> FileContent` shape and the walker that builds it. PURE — no transport, no network —
// so delta.ts and push-delta.ts can depend on the tree's shape without importing the GitHub adapter.
//
// JSON pages are text (inline tree `content`). Media stay bytes: most of them are on GitHub already, so only
// the upload of one file turns it into base64 (ghpages.ts). On a large library that text form costs seconds.

import type { FsDirectory } from "../fs/seam.js";

/** One published file: UTF-8 text (JSON pages), or bytes (media, and all that is not exact UTF-8). */
export type FileContent = { text: string } | { bytes: Uint8Array<ArrayBuffer> };

/** Media, which is bytes without a look at it. */
export const isMediaName = (name: string): boolean => BINARY_EXT_RE.test(name);
const BINARY_EXT_RE = /\.(jpe?g|png|webp|avif|heic|gif|tiff?|bmp|ico|mp4|webm|mov|m4v|ogv|m4a|mp3|wav|ogg|oga|opus|flac|aac|pdf)$/i;
/** Of all else, text only when it gives the same bytes back. The name does not tell: a list of endings forgets the next new kind of
 *  file, and a decoder that is not `fatal` then damages it without a word. */
const exact = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
function contentOf(name: string, bytes: ArrayBuffer): FileContent {
  const asBytes = () => ({ bytes: new Uint8Array(bytes) });
  if (isMediaName(name)) return asBytes();
  try {
    const text = exact.decode(bytes);
    return text.includes("\0") ? asBytes() : { text }; // git's own sign of a file that is not text
  } catch { return asBytes(); }
}

/** Base64-encode bytes in chunks — String.fromCharCode(...bytes) blows the call stack on a large image or library. */
export function toBase64(bytes: Uint8Array): string {
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(bin);
}

/** Recursively flatten a published directory into a `path -> FileContent` map (text or bytes). */
export async function collectFiles(dir: FsDirectory, prefix = ""): Promise<Record<string, FileContent>> {
  const out: Record<string, FileContent> = {};
  for await (const entry of dir.entries()) {
    const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.kind === "file") {
      const file = await dir.getFile(entry.name);
      const buf = await file.readable();
      out[path] = contentOf(entry.name, buf);
    } else {
      Object.assign(out, await collectFiles(await dir.getDirectory(entry.name), path));
    }
  }
  return out;
}
