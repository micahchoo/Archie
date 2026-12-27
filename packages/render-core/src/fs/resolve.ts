// tryResolveFile and its directory twin — the ONE classified absent-vs-failed traversal across the read stack.
// ABSENT (isNotFound — the seam's canonical `no such (file|directory)` error or a DOMException
// NotFoundError) → `null`; FAILED (anything else — EACCES, ENOSPC, a torn body, a decode error)
// → rethrown unchanged, never silently read as "no data" (data-integrity contract #2). Callers keep
// their own domain decision on the null: an optional read returns it as-is, a hard read turns it back
// into the canonical absent error.

import type { Filesystem, FsDirectory, FsFile } from "./seam.js";
import { isNotFound } from "./seam.js";

/** Walk `segments` from the filesystem root (every segment but the last via `getDirectory`, the last
 *  via `getFile`). Returns `null` iff the walk failed with an ABSENT signal; a failed (non-absent)
 *  walk error is rethrown for the caller to classify. The ONE classified traversal — readers must not
 *  hand-roll getDirectory/getFile chains with their own try/catch. */
export async function tryResolveFile(fs: Filesystem, segments: string[]): Promise<FsFile | null> {
  return nullIfAbsent(async () => (await walk(await fs.root(), segments.slice(0, -1))).getFile(segments.at(-1)!));
}

/** The same walk to a directory, from one that is open. For a reader that takes many files from it. */
export function tryResolveDirectory(from: FsDirectory, segments: string[]): Promise<FsDirectory | null> {
  return nullIfAbsent(() => walk(from, segments));
}

/** The last step alone: a file in a directory that is open. */
export function tryGetFile(dir: FsDirectory, name: string): Promise<FsFile | null> {
  return nullIfAbsent(() => dir.getFile(name));
}

async function walk(dir: FsDirectory, segments: string[]): Promise<FsDirectory> {
  for (const segment of segments) dir = await dir.getDirectory(segment);
  return dir;
}

async function nullIfAbsent<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}
