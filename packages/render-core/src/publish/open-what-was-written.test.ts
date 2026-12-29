// Archie opens every zip that Archie writes, also when a file in it is nearly empty of information: a silent
// recording, one steady tone, a blank scan, a note that repeats itself. Such a file packs over 100 times, and
// the reader takes that for a zip bomb.
import { describe, expect, it, vi } from "vitest";
import { unzipSync, zipSync, type UnzipFileInfo } from "fflate";
import { writeBag } from "./bag.js";
import { openArchieLibrary, SRC_MAX_BYTES } from "./open.js";
import { libraryToZip, publishLibrary } from "./site.js";
import { ZipFilesystem, ZIP_LIMITS } from "../fs/zip.js";
import { ZipStreamFilesystem } from "../fs/zip-stream.js";
import { readBytes } from "../fs/test-read.js";
import { asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import type { Library } from "../model/model.js";

vi.mock("../limits.js", () => ({ SRC_MAX_BYTES: 16 * 1024 * 1024 })); // a real 1 GiB file is too much for a test

/** A mono 16-bit recording of 20 seconds. */
function wav(sample: (i: number) => number): Uint8Array<ArrayBuffer> {
  const samples = Int16Array.from({ length: 20 * 44_100 }, (_, i) => sample(i));
  const out = new Uint8Array(44 + samples.byteLength);
  out.set(new TextEncoder().encode("RIFF"));
  out.set(new Uint8Array(samples.buffer), 44);
  return out;
}
const FILES: Record<string, Uint8Array<ArrayBuffer>> = {
  "silent.wav": wav(() => 0),
  "tone.wav": wav((i) => Math.round(20_000 * Math.sin((2 * Math.PI * (i % 100)) / 100))), // 441 Hz
  "blank.bmp": new Uint8Array(1_000_000).fill(255),
};
const library: Library = {
  id: asLibraryId("lib"), title: "L",
  exhibits: [{
    id: asExhibitId("ex"), slug: "ex", title: "E", summary: "ha ".repeat(200_000),
    objects: Object.keys(FILES).map((name) => ({ id: asObjectId(name), source: `/assets/${name}`, label: name, width: 10, height: 10 })),
  }],
};
const OPTS = { getAsset: async (_slug: string, name: string) => new Blob([FILES[name]!]) };

const WRITERS: [string, () => Promise<Uint8Array>][] = [
  ["built in memory: the single .html, and a save in an older browser", async () => (await libraryToZip(library, () => [], OPTS)).zip],
  ["written as it goes: a save in Chromium, Firefox, Safari and the desktop app", async () => {
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    const fs = new ZipStreamFilesystem({ write: (c) => { chunks.push(new Uint8Array(c)); }, close: () => {} });
    await publishLibrary(fs, library, () => [], OPTS);
    await fs.finish();
    return new Uint8Array(await new Blob(chunks).arrayBuffer());
  }],
];

function directory(zip: Uint8Array): UnzipFileInfo[] {
  const found: UnzipFileInfo[] = [];
  unzipSync(zip, { filter: (f) => { found.push(f); return false; } });
  return found;
}
const packedTooFar = (zip: Uint8Array) => directory(zip).filter((f) => f.originalSize > f.size * ZIP_LIMITS.maxRatio).map((f) => f.name);

describe("a library with files that pack over 100 times", () => {
  it.each(WRITERS)("opens again with the same bytes, %s", async (_name, write) => {
    const fs = await openArchieLibrary(await write());
    for (const [name, bytes] of Object.entries(FILES)) {
      expect(Buffer.compare(await readBytes(fs, `ex/assets/${name}`), bytes), name).toBe(0);
    }
  });

  // Copies of Archie that are out already, and the reader inside a page, have the limit of 100 for every entry.
  it.each(WRITERS)("opens in an older Archie as well, %s", async (_name, write) => {
    expect(packedTooFar(await write())).toEqual([]);
  });

  it("is a deposit copy that no reader takes for a bomb", async () => {
    const fs = new ZipFilesystem();
    await writeBag(fs, library, () => [], OPTS, { baggingDate: "2026-12-28" });
    expect(packedTooFar(fs.toZip())).toEqual([]);
  });

  it("still packs the rest", async () => {
    const zip = (await libraryToZip({ ...library, exhibits: [{ ...library.exhibits[0]!, summary: "" }] }, () => [], OPTS)).zip;
    expect(directory(zip).find((f) => f.name === "ex/manifest.json")!.compression).toBe(8);
  });
});

it("a zip over the size that Archie opens is not written", async () => {
  const fs = new ZipFilesystem();
  const w = await (await (await fs.root()).getFile("a.jpg", { create: true })).writable();
  await w.write(new ArrayBuffer(SRC_MAX_BYTES));
  await w.close();
  expect(() => fs.toZip()).toThrow(/can’t open a file over .*folder/i);
});

// Files that an older Archie wrote. What stays refused is in zip.test.ts.
describe("a file with entries that pack over 100 times", () => {
  /** Deflated entries whose directory says `size` bytes; the refusal must come before anything is unpacked. */
  function saying(size: number, count = 1): Uint8Array {
    const zip = zipSync(Object.fromEntries(Array.from({ length: count }, (_, i) => [`${i}.wav`, new Uint8Array(size / 200)])));
    const view = new DataView(zip.buffer);
    for (let at = 0; at + 46 < zip.length; at++) if (view.getUint32(at, true) === 0x02014b50) view.setUint32(at + 24, size, true);
    return zip;
  }

  it("opens when the entries are small", async () => {
    const zip = zipSync({ "exhibits.json": new TextEncoder().encode("{}"), "collection.json": new TextEncoder().encode("{}"), "ex/assets/silent.wav": FILES["silent.wav"]! });
    expect(packedTooFar(zip)).toEqual(["ex/assets/silent.wav"]);
    const fs = await openArchieLibrary(zip);
    expect((await readBytes(fs, "ex/assets/silent.wav")).length).toBe(FILES["silent.wav"]!.length);
  });

  it("is refused when one entry, or all of them together, would unpack to over 256 MB", () => {
    const MB = 1024 * 1024;
    expect(() => ZipFilesystem.fromZip(saying(300 * MB))).toThrow(/implausible compression ratio/);
    expect(() => ZipFilesystem.fromZip(saying(100 * MB, 3))).toThrow(/implausible compression ratio/);
  });
});
