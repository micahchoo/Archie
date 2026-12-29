// ZipFilesystem (ADR-0003 storage / Q-5; UX-Q2). Backs the
// Filesystem seam over an in-memory flat file tree, serializable to/from a `.archie.zip`
// (fflate). On non-Chromium the zip IS the canonical file: explicit Save = download the zip,
// Open = pick it (the "Word-doc 2003" model). Directories are implicit (zip path prefixes).

import { zipSync, unzipSync, type Zippable, type ZipOptions } from "fflate";
/** Unpack deflated bytes that have no header. For Studio's TIFF reader (tiff-inflate.ts there). */
export { inflateSync as inflateRaw } from "fflate";
import { UnzippedFilesystem, ZIP_LIMITS, overpacked } from "./unzip.js";
export { ZIP_LIMITS, type ZipLimits } from "./unzip.js";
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

export class ZipFilesystem extends UnzippedFilesystem {
  /**
   * @param opts.maxUncompressedBytes Early-abort ceiling for the EAGER assembly path (the whole tree
   *   is held in memory, and `toZip()` doubles it). Omit (the default, and what `fromZip` uses) for
   *   an unbounded store. The streaming export path uses `ZipStreamFilesystem` instead — it never
   *   accumulates the tree, so it needs no such ceiling.
   */
  constructor(opts?: { maxUncompressedBytes?: number }) {
    super(opts?.maxUncompressedBytes);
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
}
