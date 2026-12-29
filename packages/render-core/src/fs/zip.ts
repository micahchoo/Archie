// ZipFilesystem (ADR-0003 storage / Q-5; UX-Q2). Backs the
// Filesystem seam over an in-memory flat file tree, serializable to/from a `.archie.zip`
// (fflate). On non-Chromium the zip IS the canonical file: explicit Save = download the zip,
// Open = pick it (the "Word-doc 2003" model). Directories are implicit (zip path prefixes).

import { strFromU8, zipSync, unzipSync, type Unzipped, type Zippable, type UnzipFileInfo, type ZipOptions } from "fflate";
/** Unpack deflated bytes that have no header. For Studio's TIFF reader (tiff-inflate.ts there). */
export { inflateSync as inflateRaw } from "fflate";
import { crc32 } from "./crc32.js";
import { bufferedWritable } from "./buffered-writable.js";
import { hasPath, joinRelative, listChildren } from "./flat-paths.js";
import type { Filesystem, FsDirectory, FsFile, FsWritable } from "./seam.js";
import { assertSafeName } from "./names.js";
import { SRC_MAX_BYTES } from "../limits.js";

/** Store (no deflate). */
const STORED: ZipOptions = { level: 0 };

/**
 * Is this entry ALREADY compressed, so deflating it is pure cost?
 *
 * A published library is overwhelmingly JPEG DZI tiles, baked thumbnails and masters — all
 * entropy-coded already. Measured on a 1073-entry / 9.4 MB tree shaped like one pyramid: deflate at
 * fflate's default level took **150 ms and saved 0.7%**; storing took **19 ms** (~8x) and cost 0.7%
 * in the other direction. `toZip` is synchronous and on the main thread, so that time is a hard UI
 * freeze that scales with library size.
 *
 * Text (manifest.json, the HTML pages, sitemaps) still deflates — it compresses several-fold and is
 * a small share of the bytes, so it is worth the milliseconds. Extension-based on purpose: the store
 * is a flat path→bytes map with no recorded MIME.
 *
 * NOTE the streaming sink (`ZipStreamFilesystem`) hand-writes every entry STORED, including text.
 * The two sinks therefore emit different bytes for the same tree; both are valid
 * zips and both round-trip through `fromZip`, so nothing depends on them agreeing.
 */
export function isPrecompressed(path: string): boolean {
  return /\.(jpe?g|png|gif|webp|avif|heic|mp3|m4a|aac|ogg|opus|mp4|webm|mov|zip|gz|br|woff2?)$/i.test(path);
}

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
function overpacked({ size, originalSize }: UnzipFileInfo, limits: ZipLimits): boolean {
  return size > 0 && originalSize / size > limits.maxRatio;
}

/** A chunk sink for streaming serialization (A.1). Mirrors the slice of FileSystemWritableFileStream
 *  we need; `write` may be async (the browser sink awaits disk) and is drained serially. */
export interface ZipSink {
  write(chunk: Uint8Array): void | Promise<void>;
  close(): void | Promise<void>;
}

/**
 * Classic (non-Zip64) .zip WRITER ceilings — what fflate 0.8.2/0.8.3 can emit CORRECTLY on its own. Its
 * end-of-central-directory writer (`wzf`) stores the entry count in a 2-byte field and every offset in
 * a 4-byte field with NO overflow check (verified against the pinned source: the only Zip64 CODE anywhere
 * in the bundle is on the READ side — `z64hs`/`zh` — there is no write-side Zip64 emission at all), so an
 * archive with more than 65 535 entries or data past 4 GiB isn't refused by fflate itself — it's emitted
 * with silently wrapped/truncated headers that readers then mis-parse (fflate's own `unzipSync` reads the
 * 2-byte count back, so a 70k-entry export would reopen as ~4.5k files: silent data loss).
 *
 * `ZipFilesystem.toZip` (eager) enforces the ENTRIES ceiling and throws an ACTIONABLE error — it is the
 * non-Chromium fallback (memory-bounded separately, see `ZipStore`/`EAGER_ZIP_CEILING_BYTES`), and
 * fixing its entries cap the same way `ZipStreamFilesystem` does below would mean re-deriving its
 * central-directory offset/size independently of `zipSync`'s single-shot output (the same corruption
 * `ZipStreamFilesystem` routes around) — deferred as out of scope for Archie-1cf0's low-priority pass;
 * `libraryToZip`'s own doc calls this path "the non-Chromium fallback", not the one that matters at scale.
 * It has NO bytes handling either (was never exercised — its store is separately capped well under 4 GiB)
 * — this remains true after Archie-1cf0's byte-dimension pass below, which is streaming-only by the same
 * scoping the ticket already applied to the entries dimension.
 *
 * `ZipStreamFilesystem` (Archie-1cf0) refuses on NEITHER ceiling. It doesn't use fflate's `Zip`/
 * `ZipPassThrough` writer at all — every local header, central-directory entry, and the trailing EOCD
 * block is hand-written in `zip-stream.ts` from offset/size/crc values it tracks itself. Past
 * `maxEntries` (entries dimension) and/or past `maxBytes` (bytes dimension — an entry's own size, or its
 * local-header offset, or the central directory's own size/offset) it switches the affected field(s) to
 * Zip64 (sentinel + extra field) instead of trusting a 4-byte write that fflate's own writer would
 * silently truncate. See `zip-stream.ts`'s module doc for the full fflate trace (why patching only the
 * trailing block is NOT sufficient once bytes are in play) and `zip-stream.test.ts` for the round-trip
 * proofs through fflate's `unzipSync` and `ZipFilesystem.fromZip`. Archives past 4 GiB were checked once
 * by hand with Info-ZIP `unzip -t` and Python's `zipfile` (ticket Archie-1cf0, not a CI test): fflate's
 * own zip64 EOCD-record lookup does a 32-bit offset read, so IT cannot correctly reopen an archive whose
 * central directory starts past 4 GiB, independent of whether this writer produced it correctly.
 *
 * Injectable only so tests can trip the guard cheaply (a tiny ceiling) — production always uses this
 * default. NOTE: distinct from `ZIP_LIMITS`, the READ-side zip-bomb caps.
 */
export interface ZipFormatLimits {
  /** Max central-directory entries a 2-byte EOCD count can index. */
  readonly maxEntries: number;
  /** Max bytes (an entry's size, an offset, the central directory's own size/offset) a 4-byte zip
   *  format field can hold before `ZipStreamFilesystem` switches that field to Zip64. */
  readonly maxBytes: number;
}
export const ZIP_FORMAT_LIMITS: ZipFormatLimits = {
  maxEntries: 65_535,
  maxBytes: 0xffff_ffff,
};

/** The actionable refusal `ZipFilesystem.toZip` (eager) throws at its entries ceiling. */
function zipFormatError(limits: ZipFormatLimits): Error {
  return new Error(
    `This library doesn't fit in a .archie.zip: it has more than ${limits.maxEntries.toLocaleString()} ` +
      `files, which is past what the classic .zip format can index — the archive would be silently ` +
      `corrupt. Publish to a folder instead (it has no such limit), or export a subset of exhibits.`,
  );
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

export class ZipFilesystem implements Filesystem {
  private readonly store: ZipStore;
  /**
   * @param opts.maxUncompressedBytes Early-abort ceiling for the EAGER assembly path (the whole tree
   *   is held in memory, and `toZip()` doubles it). Omit (the default, and what `fromZip` uses) for
   *   an unbounded store. The streaming export path uses `ZipStreamFilesystem` instead — it never
   *   accumulates the tree, so it needs no such ceiling.
   */
  constructor(opts?: { maxUncompressedBytes?: number }) {
    this.store = new ZipStore(opts?.maxUncompressedBytes);
  }
  async root(): Promise<FsDirectory> {
    return new ZipDir(this.store, "");
  }
  /** Serialize the whole tree to a zip (the canonical `.archie.zip` to download on Save). Refuses a
   *  tree past `ZIP_FORMAT_LIMITS.maxEntries` — many small files (DZI tiles) can breach the 2-byte
   *  entry count well under the byte ceilings, and fflate would emit a silently corrupt archive.
   *  Refuses a zip over `SRC_MAX_BYTES` as well, because Archie would not open it. `limits` is injectable ONLY for tests (fromZip's pattern);
   *  production always serializes under the canonical default. */
  toZip(limits: ZipFormatLimits = ZIP_FORMAT_LIMITS): Uint8Array {
    if (this.store.files.size > limits.maxEntries) throw zipFormatError(limits);
    const data: Zippable = {};
    for (const [k, v] of this.store.files) {
      data[k] = isPrecompressed(k) ? [v, STORED] : v;
    }
    let zip = zipSync(data);
    // Only the packed size shows which entries `fromZip` would refuse. Reading the directory unpacks nothing.
    const tooFar: string[] = [];
    unzipSync(zip, { filter: (file) => { if (overpacked(file, ZIP_LIMITS)) tooFar.push(file.name); return false; } });
    if (tooFar.length > 0) {
      for (const name of tooFar) data[name] = [this.store.files.get(name)!, STORED];
      zip = zipSync(data);
    }
    if (zip.byteLength > SRC_MAX_BYTES) {
      throw new Error("This library doesn’t fit in a .archie.zip: Archie can’t open a file over 1 GB. Publish to a folder instead, or export a subset of exhibits.");
    }
    return zip;
  }

  /**
   * Load a ZipFilesystem from `.archie.zip` bytes (the Open / file-drop flow). Capped against zip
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
  static fromZip(bytes: Uint8Array, limits: ZipLimits = ZIP_LIMITS): ZipFilesystem {
    const fs = new ZipFilesystem();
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
