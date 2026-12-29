// The reading half of the zip code: an archive that is unpacked into memory, behind the Filesystem seam. It is a file of
// its own because the reader opens an `.archie.zip` and never packs one, and a bundler cannot leave a method out of a class.

import { strFromU8, unzipSync, type Unzipped, type UnzipFileInfo } from "fflate";
import { crc32 } from "./crc32.js";
import { bufferedWritable } from "./buffered-writable.js";
import { hasPath, joinRelative, listChildren } from "./flat-paths.js";
import type { Filesystem, FsDirectory, FsFile, FsWritable } from "./seam.js";
import { assertSafeName } from "./names.js";

/**
 * Decompression caps for `fromZip` — zip-bomb defense on the file-drop path (strategy 5.1). The
 * file-drop flow (`apps/studio/src/ingest-flows.ts`, `packages/reader/src/published.ts`) feeds
 * attacker-controlled bytes straight into `unzipSync`; without a ceiling a few-KB archive that
 * DECLARES gigabytes uncompressed would OOM the tab. The `?src=` fetch path already had a 256MB
 * byte cap at the network layer; these caps close the matching gap on the drop path, where the
 * bytes never traverse the network.
 *
 * Defaults (rescaled by SCALE zip round-trip — the old 512 MB / 50k refused a legitimately large
 * library that Studio's OWN export produced, so Archie's viewer/ingest couldn't reopen it):
 *  - `maxTotalBytes` 4 GiB — total DECLARED uncompressed bytes across all entries. A 100-exhibit ×
 *    100-object library with masters + baked thumbnails + publish-time DZI tiles runs to several GB;
 *    512 MB was well under a real media library. The open side decodes the whole archive into an
 *    in-memory Map, so this is ALSO the practical ceiling of what a browser tab can reopen — a
 *    library beyond a few GB is a HOSTED published tree, not a zip round-trip. Paired with `maxRatio`
 *    (per-entry) it still refuses a single-entry declared-huge bomb.
 *  - `maxEntries` 500 000 — a large library is ~70k structural files (folios + sidecars + per-reading
 *    annotation pages); publish-time DZI tiling of large masters adds pyramids (~1.4k tiles per
 *    >4096px image), so a media-heavy export reaches the 10^5–10^6 range. 500k admits that with
 *    headroom while a "millions of empty inodes" handle-exhaustion archive (10M+) is still refused.
 *    OUT OF SCOPE by design: a library whose tiling ALONE exceeds ~500k entries (thousands of huge
 *    masters) is not a zip round-trip candidate — host it as a published tree (folder / GitHub Pages);
 *    the cap message says so.
 *  - `maxRatio` 100 — per-entry decompressed:compressed (UNCHANGED — this is the real bomb defense).
 *    Deflate tops out near ~1032:1. Silence, a steady tone, a blank scan and repeated text come near it,
 *    so `toZip` stores such an entry, and `fromZip` accepts a little of it (`MAX_OVERPACKED_BYTES`).
 *
 * Enforced from the CENTRAL DIRECTORY (via fflate's `filter`) BEFORE any entry is decompressed —
 * the declared `originalSize` / compressed `size` are read from directory headers, so a bomb is
 * rejected without paying to inflate it.
 */
export interface ZipLimits {
  readonly maxTotalBytes: number;
  readonly maxEntries: number;
  readonly maxRatio: number;
}
export const ZIP_LIMITS: ZipLimits = {
  maxTotalBytes: 4 * 1024 * 1024 * 1024,
  maxEntries: 500_000,
  maxRatio: 100,
};
/** What deflated entries over `maxRatio` may unpack to, together: older saves hold such recordings. It counts in
 *  `maxTotalBytes`, so the most that a hostile file can unpack to stays the same. An entry that is not deflated
 *  and still claims to grow is a lie, and gets none of this. */
const MAX_OVERPACKED_BYTES = 256 * 1024 * 1024;

/** The one test of the ratio, for the reader and the writer: a zip that Archie wrote must open in Archie. */
export function overpacked({ size, originalSize }: UnzipFileInfo, limits: ZipLimits): boolean {
  return size > 0 && originalSize / size > limits.maxRatio;
}

/**
 * The eager in-memory tree behind a `ZipFilesystem`. Optionally bounded by `maxBytes`: the eager
 * publish/assembly path (`toZip()` builds a 2nd full copy, so peak ≈ 2× the tree) holds the WHOLE
 * published tree — media included — in this Map, which OOMs a webview at scale. When a ceiling is
 * set, `set()` tracks cumulative retained bytes and throws an ACTIONABLE error the moment assembly
 * crosses it (early-abort per SCALE requirement #2), catching generated media — DZI tiles, remote
 * bakes — that a pre-assembly asset-size ESTIMATE can't see. `fromZip` constructs an UNBOUNDED store
 * (decode is already gated by `ZIP_LIMITS`), so loading never trips this.
 */
class ZipStore {
  readonly files = new Map<string, Uint8Array>();
  /** What the opened zip says of its files. Not for one that was written since. */
  sums = new Map<string, number>();
  private total = 0;
  constructor(private readonly maxBytes?: number) {}
  set(path: string, bytes: Uint8Array): void {
    if (this.maxBytes !== undefined) {
      this.total += bytes.byteLength - (this.files.get(path)?.byteLength ?? 0);
      if (this.total > this.maxBytes) {
        const mb = Math.round(this.total / (1024 * 1024));
        throw new Error(
          `This library is too large to build a .archie.zip in memory here (~${mb} MB and counting). ` +
            `Publish to a folder instead (Chromium “Save to disk” streams straight to disk), or link ` +
            `large media by URL so the library references it rather than copying it in.`,
        );
      }
    }
    this.files.set(path, bytes);
    this.sums.delete(path);
  }
  delete(path: string): void {
    if (this.maxBytes !== undefined) this.total -= this.files.get(path)?.byteLength ?? 0;
    this.files.delete(path);
  }
}

class ZipFile implements FsFile {
  constructor(
    private readonly store: ZipStore,
    private readonly path: string,
    public readonly name: string,
  ) {}
  async readable(): Promise<ArrayBuffer> {
    const bytes = this.store.files.get(this.path);
    if (bytes === undefined) throw new Error(`no such file: ${this.path}`);
    return bytes.slice().buffer;
  }
  async writable(): Promise<FsWritable> {
    return bufferedWritable((bytes) => { this.store.set(this.path, bytes); });
  }
  async getFile(): Promise<File> {
    const bytes = this.store.files.get(this.path) ?? new Uint8Array(0);
    return new File([bytes.slice()], this.name);
  }
  async size(): Promise<number> {
    return this.store.files.get(this.path)?.byteLength ?? 0;
  }
  async intact(): Promise<boolean> {
    const sum = this.store.sums.get(this.path), bytes = this.store.files.get(this.path);
    return sum === undefined || bytes === undefined || crc32(bytes) === sum;
  }
}

class ZipDir implements FsDirectory {
  constructor(
    private readonly store: ZipStore,
    private readonly prefix: string,
  ) {}
  async getDirectory(name: string, opts?: { create?: boolean }): Promise<FsDirectory> {
    // Name containment, same placement as HttpDir/Tauri (fs/names.ts): a zip entry named "../x",
    // "/abs/x", "a\\b" or "a/../b" decodes as an inert in-memory map key but MUST NOT be
    // addressable — a later copy-tree re-join of an entries() name re-joins it through the guarded
    // tauri/node/http backends, so the zip backend cannot be the unguarded one (probe A2).
    assertSafeName(name);
    const p = joinRelative(this.prefix, name);
    if (opts?.create !== true && !hasPath(this.store.files.keys(), p)) throw new Error(`no such directory: ${name}`);
    return new ZipDir(this.store, p);
  }
  async getFile(name: string, opts?: { create?: boolean }): Promise<FsFile> {
    assertSafeName(name);
    const p = joinRelative(this.prefix, name);
    if (!this.store.files.has(p)) {
      if (opts?.create !== true) throw new Error(`no such file: ${name}`);
      this.store.set(p, new Uint8Array(0));
    }
    return new ZipFile(this.store, p, name);
  }
  async remove(name: string): Promise<void> {
    const p = joinRelative(this.prefix, name);
    this.store.delete(p);
    for (const k of [...this.store.files.keys()]) if (k.startsWith(`${p}/`)) this.store.delete(k);
  }
  async *entries(): AsyncIterable<{ name: string; kind: "file" | "directory" }> {
    yield* listChildren(this.store.files.keys(), this.prefix);
  }
}

/**
 * Friendly decode-failure message for a corrupt/truncated `.archie.zip` — the same steer the open
 * seam surfaces ("That file couldn't be opened…"), with the underlying detail kept for diagnosis.
 * Deliberately NOT fflate's raw message on its own ("invalid zip data", "unknown compression
 * type 99"): a user dropping a garbage zip deserves the steer (probe A3), and `openArchieLibrary` lets
 * the Error through unchanged, so fromZip must carry the friendly message itself. The cap refusals
 * (strategy 5.1) keep their own exact text — this wrap is ONLY for fflate's own decode failures
 * and the torn-body verification below.
 */
function zipDecodeError(detail: string): Error {
  return new Error(
    `That file couldn't be opened: this doesn't look like a valid .archie.zip (${detail}). ` +
      `Choose a published .archie.zip exported from Archie.`,
  );
}

/** The checksum of each file, from the central directory (APPNOTE 4.3.12 and 4.3.14). fflate reads them and checks none
 *  (its `unzipSync` says nothing of a file that changed). Empty when the directory is not where it should be. */
function checksums(zip: Uint8Array): Map<string, number> {
  const sums = new Map<string, number>(), v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  try {
    let end = zip.length - 22; // a comment of up to 65,535 bytes can come after it
    while (v.getUint32(end, true) !== 0x06054b50) end--;
    let count = v.getUint16(end + 10, true), at = v.getUint32(end + 16, true);
    if ((count === 0xffff || at === 0xffffffff) && v.getUint32(end - 20, true) === 0x07064b50) {
      const large = Number(v.getBigUint64(end - 12, true));
      count = Number(v.getBigUint64(large + 32, true));
      at = Number(v.getBigUint64(large + 48, true));
    }
    for (; count > 0 && v.getUint32(at, true) === 0x02014b50; count--) {
      const name = v.getUint16(at + 28, true);
      sums.set(strFromU8(zip.subarray(at + 46, at + 46 + name), !(v.getUint16(at + 8, true) & 0x800)), v.getUint32(at + 16, true));
      at += 46 + name + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    }
  } catch { /* past the end: what was read is good */ }
  return sums;
}

/** What an `.archie.zip` holds. `ZipFilesystem` (zip.ts) can pack it again. */
export class UnzippedFilesystem implements Filesystem {
  protected readonly store: ZipStore;
  constructor(maxBytes?: number) {
    this.store = new ZipStore(maxBytes);
  }
  async root(): Promise<FsDirectory> {
    return new ZipDir(this.store, "");
  }

  /**
   * Load a filesystem from `.archie.zip` bytes (the Open / file-drop flow). Capped against zip
   * bombs (strategy 5.1 — see {@link ZIP_LIMITS}): rejects, with a clear error, an archive that
   * declares too many total uncompressed bytes, too many entries, or any single entry whose
   * decompression ratio is implausibly high. The checks run from the central directory (fflate's
   * `filter`, invoked per entry BEFORE decompression), so a bomb is refused without inflating it.
   *
   * Two further fail-closed guarantees on top of the caps:
   *   • A DECODE failure (corrupt/truncated zip, unsupported compression method, torn body) throws
   *     the friendly open steer (`zipDecodeError`) instead of fflate's raw message — the cap
   *     refusals keep their own exact text.
   *   • Every decoded entry's bytes are verified against the size its central-directory entry
   *     DECLARED: a truncated STORED entry would otherwise decode to short bytes (fflate's slice
   *     clamps at EOF, mixing in trailing bytes) — the corrupt≠empty trap (probe A5). A mismatch
   *     is a refusal, never silent short bytes.
   *
   * `limits` defaults to the canonical `ZIP_LIMITS` — the untrusted-open seam (`open.ts`) always
   * calls `fromZip(raw)` with the default. It is injectable ONLY so tests can drive the enforcement
   * cheaply (a tiny ceiling) instead of building a production-cap-sized real archive; production
   * never passes it.
   */
  static fromZip<T extends UnzippedFilesystem>(this: new () => T, bytes: Uint8Array, limits: ZipLimits = ZIP_LIMITS): T {
    const fs = new this();
    let entries = 0;
    let totalBytes = 0;
    let overpackedBytes = 0;
    // Declared UNCOMPRESSED size per entry name, captured by `filter` from the central directory
    // (the same metadata the caps gate on). Verified against the decoded bytes after unzipSync —
    // see the torn-body note in the doc above.
    const declaredSize = new Map<string, number>();
    // A cap refusal thrown by `filter` is OUR error — it must survive the decode-failure wrap below
    // with its exact text (the probe pins it); only fflate's own decode errors get the friendly wrap.
    let capRefusal: Error | null = null;
    let unzipped: Unzipped;
    try {
      // fflate calls `filter` once per central-directory entry, before decompressing. We don't drop
      // anything (always extract); we use it purely as a pre-decompression gate that throws on breach.
      unzipped = unzipSync(bytes, {
        filter: (file) => {
          entries++;
          if (entries > limits.maxEntries) {
            capRefusal = new Error(
              `archie.zip rejected: too many entries (> ${limits.maxEntries.toLocaleString()}) — possible zip bomb`,
            );
            throw capRefusal;
          }
          const declared = file.originalSize; // uncompressed size from the directory header
          const compressed = file.size;
          // Per-entry ratio: a small compressed blob declaring a huge uncompressed size is the classic
          // single-file bomb.
          if (overpacked(file, limits) && (file.compression !== 8 || (overpackedBytes += declared) > MAX_OVERPACKED_BYTES)) {
            capRefusal = new Error(
              `archie.zip rejected: entry "${file.name}" has an implausible compression ratio ` +
                `(${Math.round(declared / compressed)}× > ${limits.maxRatio}×) — possible zip bomb`,
            );
            throw capRefusal;
          }
          totalBytes += declared;
          if (totalBytes > limits.maxTotalBytes) {
            capRefusal = new Error(
              `archie.zip rejected: total uncompressed size exceeds the ` +
                `${(limits.maxTotalBytes / (1024 * 1024)).toFixed(0)} MB cap — possible zip bomb`,
            );
            throw capRefusal;
          }
          declaredSize.set(file.name, declared);
          return true;
        },
      });
    } catch (e) {
      // A cap refusal is a deliberate, already-friendly refusal — rethrow its EXACT text. Anything
      // else is fflate's own decode failure: surface the friendly steer, keeping the underlying
      // detail for diagnosis.
      if (capRefusal) throw capRefusal;
      throw zipDecodeError(e instanceof Error ? e.message : String(e));
    }
    for (const [k, v] of Object.entries(unzipped)) {
      if (k.endsWith("/")) continue; // a folder: most programs write an entry for each, and it holds nothing
      // Torn-body verification: a decoded entry must actually hold what its directory declared. A
      // mismatch means the archive's body doesn't match its index — corruption, never an empty/short
      // file. Well-formed entries (every real .archie.zip) match, so this only fires on the lie.
      const declared = declaredSize.get(k);
      if (declared !== undefined && v.length !== declared) {
        throw zipDecodeError(`entry "${k}" is truncated (declares ${declared} bytes, holds ${v.length})`);
      }
      fs.store.set(k, v);
    }
    fs.store.sums = checksums(bytes);
    return fs;
  }
}
