import { describe, it, expect } from "vitest";
import { zipSync, type Zippable, type ZipOptions } from "fflate";
import { ZipFilesystem, ZIP_LIMITS } from "./zip.js";
import type { FsDirectory } from "./seam.js";
import { tryResolveFile } from "./resolve.js";
import { writeAnnotations, readAnnotations } from "../spine/persist.js";
import { appendNew, appendEdit } from "../spine/log.js";
import { asClientId } from "../wadm/brand.js";
import type { AnnotationLog } from "../wadm/types.js";

// ZipFilesystem (UX-Q2: the zip IS the canonical file). Backs
// the Filesystem seam over an in-memory file tree, serializable to/from a .archie.zip (fflate).

/** Rewrite every uncompressed-size field (central dir +0x18, local header +0x16) to `size`. */
function patchUncompressedSizes(zip: Uint8Array, size: number): Uint8Array {
  const out = zip.slice();
  const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
  for (let i = 0; i + 4 <= out.length; i++) {
    const sig = dv.getUint32(i, true);
    if (sig === 0x02014b50 && i + 0x18 + 4 <= out.length) dv.setUint32(i + 0x18, size >>> 0, true); // central dir: uncompressed size @ +0x18
    else if (sig === 0x04034b50 && i + 0x16 + 4 <= out.length) dv.setUint32(i + 0x16, size >>> 0, true); // local header: uncompressed size @ +0x16
  }
  return out;
}

describe("ZipFilesystem — seam + zip serialization round-trip", () => {
  it("round-trips a nested file tree through toZip / fromZip", async () => {
    const fs = new ZipFilesystem();
    const root = await fs.root();
    const w1 = await (await root.getFile("manifest.json", { create: true })).writable();
    await w1.write('{"type":"Manifest"}');
    await w1.close();
    const sub = await root.getDirectory("annotations", { create: true });
    const w2 = await (await sub.getFile("index.json", { create: true })).writable();
    await w2.write('{"a":1}');
    await w2.close();

    const bytes = fs.toZip();
    expect(bytes.byteLength).toBeGreaterThan(0);

    const fs2 = ZipFilesystem.fromZip(bytes);
    const root2 = await fs2.root();
    const m = new TextDecoder().decode(await (await root2.getFile("manifest.json")).readable());
    expect(m).toBe('{"type":"Manifest"}');
    const idx = new TextDecoder().decode(await (await (await root2.getDirectory("annotations")).getFile("index.json")).readable());
    expect(idx).toBe('{"a":1}');
  });

  it("lists immediate entries (files and implicit directories) by prefix", async () => {
    const fs = new ZipFilesystem();
    const root = await fs.root();
    await (await (await root.getFile("a.json", { create: true })).writable()).close();
    const d = await root.getDirectory("history", { create: true });
    await (await (await d.getFile("x.json", { create: true })).writable()).close();
    const top: string[] = [];
    for await (const e of root.entries()) top.push(`${e.kind}:${e.name}`);
    expect(top).toContain("file:a.json");
    expect(top).toContain("directory:history");
  });

  it("getFile/getDirectory without create throws on missing paths", async () => {
    const fs = new ZipFilesystem();
    const root = await fs.root();
    await expect(root.getFile("missing.json")).rejects.toThrow();
    await expect(root.getDirectory("missing")).rejects.toThrow();
  });

  it("INTEGRATION: persist the annotation spine through a zip round-trip (the canonical-file path)", async () => {
    const alice = asClientId("alice");
    const { log: l1, record: v1 } = appendNew([], { target: "c1", body: { type: "TextualBody", value: "v1" }, lastEditor: alice, modifiedAt: "t1", now: 1 });
    const { log }: { log: AnnotationLog } = appendEdit(l1, v1.logicalId, { body: { type: "TextualBody", value: "v2" }, lastEditor: alice, modifiedAt: "t2", now: 2 });

    const fs = new ZipFilesystem();
    await writeAnnotations(await fs.root(), "published", log, { baseUrl: "b/" });
    // Save → reopen (the "Open a .archie.zip" flow): serialize and reload from the bytes.
    const reopened = ZipFilesystem.fromZip(fs.toZip());
    const reloaded = await readAnnotations(await reopened.root(), "published");

    const sort = (l: AnnotationLog) => [...l].sort((a, b) => (a.rev < b.rev ? -1 : 1));
    expect(sort(reloaded)).toEqual(sort(log));
  });
});

// Strategy item 5.1 — cap decompression in fromZip (the file-drop path). Before this guard, the
// local drop flow (apps/studio/src/ingest-flows.ts, packages/reader/src/published.ts → fromZip) fed
// attacker-controlled bytes straight into unzipSync with NO ceiling — a zip bomb (a few KB that
// declares GBs uncompressed) would OOM the tab. (The ?src= fetch path already had a 256MB cap; this
// closes the matching High on the drop path.) The guard reads the central-directory metadata via
// fflate's `filter` callback (originalSize / compressed size are known BEFORE decompression) and
// fails CLOSED on breach of: total uncompressed bytes, entry count, or per-entry compression ratio.
describe("ZipFilesystem.fromZip — decompression cap (strategy 5.1, zip-bomb defense)", () => {
  // Build a zip whose entries are STORED (compression 0) with attacker-chosen declared sizes — we
  // can't make fflate emit GBs cheaply, so we drive the guard with the declared `originalSize` that
  // the filter sees from the central directory. A genuinely bomb-sized real payload is unnecessary:
  // the guard must reject on the DECLARED size, before paying to decompress.
  const enc = (s: string) => new TextEncoder().encode(s);
  const STORED: ZipOptions = { level: 0 }; // no deflate → originalSize === payload length

  it("exposes documented, sane default caps (SCALE-rescaled for a real large library)", () => {
    expect(ZIP_LIMITS.maxTotalBytes).toBe(4 * 1024 * 1024 * 1024); // 4 GiB total uncompressed
    expect(ZIP_LIMITS.maxEntries).toBe(500_000);
    expect(ZIP_LIMITS.maxRatio).toBe(100); // per-entry decompressed:compressed (unchanged — the real bomb guard)
  });

  // Enforcement is driven with an INJECTED tiny `limits` (fromZip's optional 2nd arg — a test seam,
  // default `ZIP_LIMITS`), NOT a production-cap-sized real archive: building 4 GiB / 500k entries to
  // trip the raised caps would be absurd. This proves the guard LOGIC; the test above pins the values.
  it("rejects an archive whose total uncompressed size exceeds the cap, with a clear error", () => {
    // A few small STORED entries whose declared sizes accumulate past a tiny injected total cap. Each
    // entry's ratio is 1× (stored, declared == compressed), so the ratio guard is NOT what trips.
    const tree: Zippable = {};
    for (let i = 0; i < 4; i++) tree[`big/${i}.bin`] = [new Uint8Array(50).fill(65), STORED]; // ~200 declared bytes total
    const bytes = zipSync(tree);
    const tinyTotal = { maxTotalBytes: 100, maxEntries: 500_000, maxRatio: 100 }; // 100-byte total cap
    expect(() => ZipFilesystem.fromZip(bytes, tinyTotal)).toThrow(/too large|exceed|uncompress|total|MB/i);
  });

  it("stores already-compressed media instead of deflating it, and still round-trips", async () => {
    // toZip picks a per-entry compression level: media is entropy-coded already, so deflating it burns
    // main-thread time (measured 150ms vs 19ms on a 1073-entry pyramid) to save ~0.7%. Text still
    // deflates. This pins BOTH halves — a regression to a single global level would break one of them.
    const fs = new ZipFilesystem();
    const root = await fs.root();
    // Incompressible bytes standing in for a JPEG tile, and highly compressible text.
    const media = new Uint8Array(20_000);
    for (let i = 0; i < media.length; i++) media[i] = (i * 2654435761) % 251;
    // Varied, JSON-ish text — realistic for manifest.json. (A single repeated phrase compresses ~230x
    // and trips fromZip's own 100x zip-bomb ratio guard, which would be testing the wrong thing.)
    const prose = JSON.stringify(
      Array.from({ length: 300 }, (_, i) => ({ id: `canvas-${i}`, label: `Folio ${i} recto`, width: 2000 + i, height: 3000 - i })),
    );

    const write = async (name: string, data: Uint8Array | string) => {
      const f = await root.getFile(name, { create: true });
      const w = await f.writable();
      await w.write(typeof data === "string" ? data : data.buffer as ArrayBuffer);
      await w.close();
    };
    await write("tile.jpg", media);
    await write("manifest.json", prose);

    const bytes = fs.toZip();
    // fflate records the method per entry: 0 = stored, 8 = deflated. Read it off the local headers so
    // this asserts the ARCHIVE, not our intent.
    const methodOf = (name: string): number => {
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      for (let i = 0; i + 30 < bytes.length; i++) {
        if (dv.getUint32(i, true) !== 0x04034b50) continue; // local file header signature
        const nameLen = dv.getUint16(i + 26, true);
        const entry = new TextDecoder().decode(bytes.subarray(i + 30, i + 30 + nameLen));
        if (entry === name) return dv.getUint16(i + 8, true);
      }
      throw new Error(`no local header for ${name}`);
    };
    expect(methodOf("tile.jpg")).toBe(0);       // stored — no deflate attempt on entropy-coded bytes
    expect(methodOf("manifest.json")).toBe(8);  // deflated — text still pays off

    // The whole point is that this is invisible downstream: the tree reopens byte-identically.
    const reopened = ZipFilesystem.fromZip(bytes);
    const rroot = await reopened.root();
    expect(new Uint8Array(await (await rroot.getFile("tile.jpg")).readable())).toEqual(media);
    expect(new TextDecoder().decode(await (await rroot.getFile("manifest.json")).readable())).toBe(prose);
  });

  it("rejects an entry whose declared decompression ratio exceeds the cap, with a clear error", () => {
    // A small compressed entry that DECLARES a wildly larger uncompressed size (ratio > 100x) — the
    // classic single-entry bomb. Forged via the same directory-patch helper.
    const bomb = makeRatioBomb({ compressedSize: 1000, declaredOriginalSize: 1000 * (ZIP_LIMITS.maxRatio + 5) });
    expect(() => ZipFilesystem.fromZip(bomb)).toThrow(/ratio|too large|exceed|bomb/i);
  });

  it("accepts a benign archive sitting just under the caps (no false positive)", () => {
    const tree: Zippable = {};
    for (let i = 0; i < 100; i++) tree[`note/${i}.json`] = enc(JSON.stringify({ i, body: "hello world".repeat(20) }));
    const bytes = zipSync(tree);
    const fs = ZipFilesystem.fromZip(bytes);
    expect(fs).toBeInstanceOf(ZipFilesystem);
  });

  // --- bomb forgers: patch the ZIP central directory so the filter sees an attacker-declared size,
  // --- without allocating the payload. ZIP stores uncompressed size at +0x18 of each central
  // --- directory header (signature 0x02014b50, little-endian) and of each local file header
  // --- (signature 0x04034b50, +0x16). fflate's `filter` reads the central directory.
  function makeRatioBomb(opts: { compressedSize: number; declaredOriginalSize: number }): Uint8Array {
    // A real entry with `compressedSize` STORED bytes (so size==compressedSize), then forge the
    // declared uncompressed size to blow the ratio — the directory disagrees with reality on size.
    const payload = new Uint8Array(opts.compressedSize).fill(65);
    const bytes = zipSync({ "ratio.bin": [payload, STORED] });
    return patchUncompressedSizes(bytes, opts.declaredOriginalSize);
  }
});

// SCALE requirement #2 — the EAGER assembly path (Tauri/non-Chromium) holds the whole tree in memory
// AND toZip() doubles it, so a runaway library OOMs the webview. `maxUncompressedBytes` tracks
// cumulative retained bytes during assembly and aborts EARLY with an actionable error — catching media
// (generated DZI tiles, remote bakes) a pre-assembly asset-size estimate can't see.
describe("ZipFilesystem — eager-assembly memory ceiling (maxUncompressedBytes)", () => {
  const write = async (fs: ZipFilesystem, name: string, n: number): Promise<void> => {
    const w = await (await (await fs.root()).getFile(name, { create: true })).writable();
    await w.write(new Uint8Array(n).buffer);
    await w.close();
  };

  it("aborts early, with an actionable error, once the tree crosses the ceiling", async () => {
    const fs = new ZipFilesystem({ maxUncompressedBytes: 1024 }); // 1 KB ceiling
    await write(fs, "a.bin", 600); // under — fine
    await expect(write(fs, "b.bin", 600)).rejects.toThrow(/too large|folder|URL|memory/i); // 1200 > 1024
  });

  it("is unbounded by default (no ceiling → large writes never throw)", async () => {
    const fs = new ZipFilesystem();
    await expect(write(fs, "big.bin", 8 * 1024 * 1024)).resolves.toBeUndefined(); // 8 MB, no cap
    expect(fs.toZip().byteLength).toBeGreaterThan(0);
  });

  it("counts a delete back off the running total (a rewrite/prune frees headroom)", async () => {
    const fs = new ZipFilesystem({ maxUncompressedBytes: 1000 });
    await write(fs, "a.bin", 800);
    await (await fs.root()).remove("a.bin"); // frees 800
    await expect(write(fs, "b.bin", 800)).resolves.toBeUndefined(); // fits again
  });
});

// Format guard (ZIP_FORMAT_LIMITS): fflate's zipSync writes the EOCD entry count into a 2-byte field
// with no overflow check, so a >65 535-file tree would serialize to a silently corrupt archive (its
// own reader would reopen count-mod-65536 files). toZip must refuse instead. Limits injected tiny —
// same guard at the production ceiling.
describe("ZipFilesystem — toZip entry-count format guard", () => {
  const write = async (fs: ZipFilesystem, name: string): Promise<void> => {
    const w = await (await (await fs.root()).getFile(name, { create: true })).writable();
    await w.write("{}");
    await w.close();
  };

  it("refuses a tree past the entry ceiling with the actionable steer", async () => {
    const fs = new ZipFilesystem();
    await write(fs, "a.json");
    await write(fs, "b.json");
    await write(fs, "c.json");
    expect(() => fs.toZip({ maxEntries: 2, maxBytes: 0xffff_ffff })).toThrow(/save it in a folder/i);
    expect(() => fs.toZip({ maxEntries: 3, maxBytes: 0xffff_ffff })).not.toThrow(); // at the limit — fine
  });
});

// Hostile ENTRY NAMES (read-path adversarial case A2): a zip can carry entry names that would
// escape a path-joining backend ("../x", "/abs/x", "a\\b", "a/../b"). They decode as inert in-memory
// map keys — but the containment gate every OTHER backend applies to caller-supplied segments must
// hold here too, or a later copy-tree re-join of an entries() name re-joins an unguarded segment
// onto the guarded tauri/node/http backends. The zip's store can't escape itself, so the gate is
// defense-in-depth (same trust boundary as the untrusted-archive open seam): getFile/getDirectory
// refuse a hostile segment with the shared fs wording "unsafe path segment" (fs/names.ts).
describe("ZipFilesystem — a zip of another program", () => {
  it("does not take the entry of a folder for a file without a name", async () => {
    const text = new TextEncoder().encode("x");
    const root = await ZipFilesystem.fromZip(zipSync({ "a/": new Uint8Array(0), "a/assets/": new Uint8Array(0), "a/assets/photo.jpg": text, "a/empty/": new Uint8Array(0) })).root();
    const names = async (dir: FsDirectory) => { const out: string[] = []; for await (const e of dir.entries()) out.push(`${e.kind} ${e.name}`); return out; };
    const a = await root.getDirectory("a");
    expect([await names(root), await names(a), await names(await a.getDirectory("assets"))]).toEqual([["directory a"], ["directory assets"], ["file photo.jpg"]]);
    await expect(a.getDirectory("empty")).rejects.toThrow(/no such directory/); // as in a zip of Archie, which has no empty folders
  });
});

describe("ZipFilesystem — hostile entry-name containment (assertSafeName gate)", () => {
  const enc = (s: string) => new TextEncoder().encode(s);

  it("refuses hostile names on getFile with the unsafe-path-segment gate", async () => {
    const fs = ZipFilesystem.fromZip(
      zipSync({ "../x": enc("esc1"), "/abs/x": enc("esc2"), "a\\b": enc("bs"), "a/../b": enc("dotdot") }),
    );
    const root = await fs.root();
    await expect(root.getFile("../x")).rejects.toThrow(/unsafe path segment/);
    await expect(root.getFile("/abs/x")).rejects.toThrow(/unsafe path segment/);
    await expect(root.getFile("a\\b")).rejects.toThrow(/unsafe path segment/);
    await expect(root.getFile("a/../b")).rejects.toThrow(/unsafe path segment/);
  });

  it("refuses hostile names on getDirectory with the unsafe-path-segment gate", async () => {
    const fs = ZipFilesystem.fromZip(zipSync({ "a/../b": enc("dotdot"), "a\\b": enc("bs") }));
    const root = await fs.root();
    await expect(root.getDirectory("..")).rejects.toThrow(/unsafe path segment/);
    await expect(root.getDirectory("a\\b")).rejects.toThrow(/unsafe path segment/);
  });

  it("the read-stack walk (tryResolveFile) refuses a hostile path too", async () => {
    const fs = ZipFilesystem.fromZip(zipSync({ "a/../b": enc("dotdot"), "a\\b": enc("bs") }));
    // "a/../b".split("/") → ["a", "..", "b"]: the ".." segment trips the gate mid-walk.
    await expect(tryResolveFile(fs, "a/../b".split("/"))).rejects.toThrow(/unsafe path segment/);
    // "/abs/x".split("/") → ["", "abs", "x"]: the empty leading segment is gated too.
    await expect(tryResolveFile(fs, "/abs/x".split("/"))).rejects.toThrow(/unsafe path segment/);
  });

  it("safe names still resolve (the gate is containment, not a false positive)", async () => {
    const fs = ZipFilesystem.fromZip(zipSync({ "deep/nested/file.json": enc("{}") }));
    const root = await fs.root();
    // Segments are gated one at a time — a legitimate path walks directory-by-directory, so
    // "nested/file.json" must be reached as getDirectory("deep") → getDirectory("nested") → getFile("file.json").
    const bytes = new TextDecoder().decode(
      await (await (await (await root.getDirectory("deep")).getDirectory("nested")).getFile("file.json")).readable(),
    );
    expect(bytes).toBe("{}");
  });
});

// Friendly DECODE failures + torn-body verification (read-path adversarial cases A3/A5). Two
// distinct fromZip defects:
//   • A corrupt/truncated/unsupported-method zip surfaced fflate's raw messages ("invalid zip data",
//     "unknown compression type 99") verbatim through the open seam (which does not wrap errors).
//     A dropped garbage zip deserves the friendly steer, with the raw detail kept for diagnosis.
//   • A truncated STORED entry decoded silently to SHORT bytes: fflate's stored slice clamps at EOF
//     (mixing in trailing bytes), so an EOCD-declared size was never verified against actual bytes —
//     the corrupt≠empty trap. fromZip must refuse a declared-vs-actual mismatch, never serve the
//     short bytes. Real zips are unaffected: well-formed entries match their declared sizes.
describe("ZipFilesystem.fromZip — hostile/truncated archives (friendly decode failures)", () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  const STORED: ZipOptions = { level: 0 };
  /** Rewrite every compression-method field (local header +0x08, central dir +0x0A) to `method`. */
  function patchMethods(zip: Uint8Array, method: number): Uint8Array {
    const out = zip.slice();
    const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
    for (let i = 0; i + 4 <= out.length; i++) {
      const sig = dv.getUint32(i, true);
      if (sig === 0x02014b50 && i + 0x0a + 2 <= out.length) dv.setUint16(i + 0x0a, method, true); // central dir: method @ +0x0A
      else if (sig === 0x04034b50 && i + 0x08 + 2 <= out.length) dv.setUint16(i + 0x08, method, true); // local header: method @ +0x08
    }
    return out;
  }

  it("wraps fflate's raw decode errors in the friendly open steer (PK-prefixed garbage)", () => {
    // PK\x03\x04 + garbage with no EOCD: fflate throws "invalid zip data" — the user must see the
    // friendly steer ("That file couldn't be opened… a valid .archie.zip"), never the raw message.
    const garbage = new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...Array(64).fill(7)]);
    expect(() => ZipFilesystem.fromZip(garbage)).toThrow(/couldn't be opened/i);
    expect(() => ZipFilesystem.fromZip(garbage)).toThrow(/\.archie\.zip/i);
    // The raw fflate message must not BE the message (it may appear only as a parenthetical detail).
    expect(() => ZipFilesystem.fromZip(garbage)).not.toThrow(/^invalid zip data/);
  });

  it("wraps an unsupported compression method in the same friendly steer", () => {
    // Method 99 — fflate throws "unknown compression type 99"; the friendly steer leads, the raw
    // detail is retained for diagnosis.
    const m99 = patchMethods(zipSync({ "m.txt": [enc("x"), STORED] }), 99);
    expect(() => ZipFilesystem.fromZip(m99)).toThrow(/couldn't be opened/i);
    expect(() => ZipFilesystem.fromZip(m99)).toThrow(/unknown compression type 99/);
  });

  it("refuses a truncated STORED entry whose decoded bytes fall short of its declared size (never silent short bytes)", () => {
    // A STORED entry whose directory declares 100 uncompressed bytes while the payload holds 6:
    // fflate's stored slice clamps at EOF, so the decoded entry would be short — silent corruption
    // unless fromZip verifies declared vs actual (the corrupt≠empty trap).
    const bytes = patchUncompressedSizes(zipSync({ "t.txt": [enc("short!"), STORED] }), 100);
    expect(() => ZipFilesystem.fromZip(bytes)).toThrow(/couldn't be opened/i);
    expect(() => ZipFilesystem.fromZip(bytes)).toThrow(/truncated|declares/i);
  });

  it("the cap refusals keep their exact text through the decode-failure wrap", () => {
    // The friendly wrap must never swallow a cap refusal — A18 pins the exact cap messages.
    const tree: Zippable = {};
    for (let i = 0; i <= 5; i++) tree[`f/${i}.b`] = [enc("x"), STORED]; // 6 entries over the injected cap of 5
    const fewEntries = { maxTotalBytes: 4 * 1024 * 1024 * 1024, maxEntries: 5, maxRatio: 100 };
    expect(() => ZipFilesystem.fromZip(zipSync(tree), fewEntries)).toThrow(
      "archie.zip rejected: too many entries (> 5) — possible zip bomb",
    );
  });
});

describe("ZipFilesystem: is a file as it was when the zip was made?", () => {
  const PICTURE = Uint8Array.from({ length: 700 }, (_, i) => (i * i) % 251);
  const intact = async (zip: Uint8Array, name: string) => (await (await ZipFilesystem.fromZip(zip).root()).getFile(name)).intact!();

  it("yes for each file of a zip, stored or deflated, with a name in any letters, and before a comment at the end", async () => {
    const zip = zipSync({ "a.png": [PICTURE, { level: 0 }], "b.png": [PICTURE, { level: 9 }], "Größe–写.png": [PICTURE, { level: 0 }] }, { comment: "made by hand" });
    for (const name of ["a.png", "b.png", "Größe–写.png"]) expect(await intact(zip, name)).toBe(true);
  });

  it("no when bytes in it changed, and only for that file", async () => {
    const zip = zipSync({ "a.png": [PICTURE, { level: 0 }], "b.png": [PICTURE, { level: 0 }] });
    zip[1000]! ^= 1; // each file is 700 bytes and a short head
    expect(await intact(zip, "a.png")).toBe(true);
    expect(await intact(zip, "b.png")).toBe(false);
  });

  it("yes for a file that was written after the zip was opened", async () => {
    const root = await ZipFilesystem.fromZip(zipSync({ "a.txt": PICTURE })).root(), file = await root.getFile("a.txt"), w = await file.writable();
    await w.write("another text");
    await w.close();
    expect(await file.intact!()).toBe(true);
  });
});
