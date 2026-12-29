// What Archie can take of a file that somebody picked. Apart from folder-import.ts, because a start needs only this.
import { mimeFromName } from "@render/core";

/** The slice of File that an import reads — keeps tests free of real File construction. */
export interface PickedFile {
  name: string;
  /** Path relative to the picked folder root, e.g. "scans/page-2.jpg" (webkitRelativePath). */
  relativePath: string;
  /** MIME type if the browser knows it (File.type; often "" for unusual extensions). */
  type: string;
  /** EXIF capture moment (epoch ms), when the caller pre-read it; null = read attempted, absent. */
  capturedAt?: number | null;
}

/** The file's MIME as ingest will see it: File.type, else inferred from the extension (the browser
 *  leaves some untyped: .tiff on Linux, .avif, …), else "". The plan and the ingest MUST agree on
 *  importability — addObjectFromFile branches on MIME, so anything the plan admits gets a usable type
 *  from here (otherwise a typeless .tiff counts in the progress total, then silently drops at ingest). */
export function inferredMime(f: PickedFile): string {
  return f.type || mimeFromName(f.name);
}

/** Media we can ingest — true exactly when inferredMime lands in addObjectFromFile's branches. */
export function isImportableMedia(f: PickedFile): boolean {
  return /^(image|audio|video)\//.test(inferredMime(f));
}

/** True when any path segment is hidden (".thumbnails/…") or OS junk we never want as an object. */
export function isHiddenPath(relativePath: string): boolean {
  return relativePath
    .split("/")
    .some((seg) => seg.startsWith(".") || seg === "__MACOSX" || /^(thumbs\.db|desktop\.ini)$/i.test(seg));
}
