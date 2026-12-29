// The Filesystem seam (ADR-0003 storage row / Q-5 source-before-projection; spike-0001
// module 3, CLEAN-LIFT from anvil storage/backends/types.ts).
//
// This is the SOURCE interface; its backends live beside this file (memory, zip, zip-stream, fsa,
// tauri, node, http) and conformance.ts is the contract they share.
// The user-facing model is ONLY Playground vs Project; capability never leaks to the user.
//
// Names are Fs-prefixed to avoid shadowing the DOM `File` / `Directory` globals.

export interface Filesystem {
  /** True when a write keeps no list of its files for the next one. A file cannot be written a second time (a zip that goes out while it is made), or nobody needs to know what a write that stopped had made: a tree in memory for one use. */
  readonly writeOnce?: boolean;
  root(): Promise<FsDirectory>;
}

/**
 * ABSENT vs FAILED across every backend (render-core-data-integrity rule 2). A missing file/dir is
 * signalled by the seam's canonical `no such (file|directory)` error (Memory/Zip/Tauri/HTTP-404) OR a
 * `DOMException` named `NotFoundError` (FSA/OPFS). Anything else — a read fault (ENOSPC/EACCES on the
 * Tauri backend, a torn body, a decode error) — is a FAILURE, never absence. The ONE definition, so a new
 * backend's absence phrasing is matched in exactly one place.
 */
export function isNotFound(e: unknown): boolean {
  if (typeof DOMException !== "undefined" && e instanceof DOMException) return e.name === "NotFoundError";
  return e instanceof Error && /no such (file|directory)/i.test(e.message);
}

export interface FsDirectory {
  getDirectory(name: string, opts?: { create?: boolean }): Promise<FsDirectory>;
  getFile(name: string, opts?: { create?: boolean }): Promise<FsFile>;
  remove(name: string): Promise<void>;
  /**
   * Immediate children. CONTRACT: a directory is observable here once it has CONTENT — empty
   * directories are NOT guaranteed to persist or appear (zip-style backends keep dirs implicit
   * as path prefixes). Don't rely on empty-dir round-trips; the conformance suite pins this.
   */
  entries(): AsyncIterable<{ name: string; kind: "file" | "directory" }>;
}

export interface FsFile {
  readable(): Promise<ArrayBuffer>;
  writable(): Promise<FsWritable>;
  /**
   * A `File` handle mirroring FSA's `FileSystemFileHandle.getFile()`. CONTRACT (sharpened Archie-623e
   * Phase-2 seam extension): this NEVER pre-materializes the file's bytes into the JS heap — the read
   * is deferred until the returned File's content is consumed. FSA/OPFS give this for free (a live
   * disk-backed File); the Tauri backend reworks its old readFile()-whole implementation to a
   * stat-sized lazy File (fs/tauri.ts). The large-media publish path (readAssetBlob) depends on this.
   *
   * READ the returned File via `arrayBuffer()` / `stream()` / `text()` (or the seam's `readable()`).
   * Do NOT hand it to any consumer that reads a Blob's INTERNAL byte sequence rather than these JS
   * methods — `URL.createObjectURL`, `createImageBitmap`, `FileSystemWritableFileStream.write`, `slice()`
   * — a lazy backend's File has no materialized byte storage, so they see NOTHING (silently: an empty
   * blob: URL, a rejected decode, a truncated write — only `slice()` throws loud). To feed such a
   * consumer, make it whole first: `await wholeFile(file)` (lazy-file.ts). For native AV playback use `resolveUrl?.()`.
   *
   * The exception: code that knows its backend is not a lazy one may make a blob: URL from `slice()`, and
   * then nothing is read into memory. asset-store.ts `blobUrlFrom` (OPFS) and portable.ts `mintAssetBlob`
   * do that. The price is that the URL is dead once the file under it is changed or removed.
   */
  getFile(): Promise<File>;
  /**
   * Byte size WITHOUT reading the content (a stat) — Archie-623e capability (2). The pre-zip size
   * estimate (LARGE-MEDIA-MEMORY-CEILING) and `asset-store.ts` `assetSize` use this so metadata never
   * pulls a multi-GB asset into heap. Every backend implements it; a read-only backend with no cheap
   * probe (HTTP) may pay a read to answer.
   */
  size(): Promise<number>;
  /**
   * OPTIONAL — a backend-native URL a webview element can load DIRECTLY, bypassing a blob: URL.
   * Archie-623e capability (3): ONLY the Tauri backend implements it (`convertFileSrc` → an
   * `asset://…` URL the webview streams from disk with native byte-range seeking, so multi-GB AV
   * plays without reading into heap). Every other backend leaves it undefined; callers MUST fall back
   * to a blob: URL when `file.resolveUrl` is absent or resolves to `undefined`.
   */
  resolveUrl?(): Promise<string | undefined>;
  /** OPTIONAL: false when the bytes are not the ones that were stored. Only a zip knows it, from its checksums. The
   *  bytes can still be read, and a damaged picture often shows in part, so it is the caller who decides. */
  intact?(): Promise<boolean>;
}

export interface FsWritable {
  /** Append this chunk to the new file contents, in call order. Callers await each write before
   * starting the next; strings encode as UTF-8 and Blob/ArrayBuffer chunks retain their byte order.
   * After write resolves, mutating the caller's buffer cannot change the bytes captured by that write.
   * A new writable replaces the old file on close, including truncation when nothing is written. */
  write(data: string | Blob | ArrayBuffer): Promise<void>;
  close(): Promise<void>;
}
