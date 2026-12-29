import { describe, it, expect, vi, beforeEach } from "vitest";
import { probeArchive, type ProbedFile } from "./archive-probe.js";

// The library → probe-input pass (Archie-c367), and the measurement that decided its shape.
//
// PROBE COST, measured 2026-07-27 on this machine over a synthetic 10,000-entry inventory, three runs
// each (`probeArchive cost` below counts the work, not the time, so it does not depend on the machine):
//
//   10,000 sampled 6000 px images (tiles at archival, 5.96 M published files) → 23.1 / 15.1 / 13.6 ms
//   10,000 sampled 2000 px images (no tiling)                                 → 10.1 /  4.9 /  5.1 ms
//   10,000 UNsampled images                                                   →  9.2 /  8.7 /  7.4 ms
//    1,000 sampled 6000 px images                                             →  0.9 /  0.8 /  0.7 ms
//
// So `probeArchive` itself is ONE FRAME of work at the top of the range, not a freeze — it is left
// unchunked deliberately. The expensive half is the INVENTORY: one OPFS stat per stored asset. That is
// what `libraryInventory` chunks and yields between, and what the scheduling tests below pin.

const assetSize = vi.fn<(slug: string, name: string) => Promise<number>>();
vi.mock("./store.js", () => ({
  assetSize: (slug: string, name: string) => assetSize(slug, name),
  isAsset: (source: string) => source.startsWith("/assets/"),
  ASSET_PREFIX: "/assets/",
}));

const { libraryInventory, INVENTORY_CHUNK } = await import("./archive-inventory.js");
type ExhibitLike = Parameters<typeof libraryInventory>[0][number];

/** A minimal exhibit shaped like `WorkingExhibitMeta` — only the fields the inventory reads. */
function exhibit(slug: string, objects: Record<string, unknown>[]): ExhibitLike {
  return { id: `ex-${slug}`, slug, title: slug, objects } as unknown as ExhibitLike;
}
const imported = (id: string, over: Record<string, unknown> = {}) => ({
  id, source: `/assets/${id}.jpg`, label: id, format: "image/jpeg", width: 4000, height: 3000, ...over,
});

beforeEach(() => {
  assetSize.mockReset();
  assetSize.mockResolvedValue(1_000_000);
});

describe("libraryInventory", () => {
  it("carries the dimensions ingest already measured, so the probe is fully sampled", async () => {
    // This is the whole reason the publish surface's probe is better grounded than a folder pick's:
    // nothing has to be decoded, because the library already knows its own pixels.
    const files = await libraryInventory([exhibit("folios", [imported("a"), imported("b", { width: 6000, height: 8000 })])]);
    expect(files.map((f) => [f.width, f.height])).toEqual([[4000, 3000], [6000, 8000]]);

    const probe = probeArchive(files);
    expect(probe.confidence.imagesSampledFraction).toBe(1);
    expect(probe.folder.images).toBe(2);
  });

  it("stats every stored asset exactly once, by exhibit slug and stored name", async () => {
    assetSize.mockImplementation(async (_slug, name) => (name === "a.jpg" ? 7 : 11));
    const files = await libraryInventory([exhibit("folios", [imported("a")]), exhibit("maps", [imported("b")])]);
    expect(assetSize.mock.calls).toEqual([["folios", "a.jpg"], ["maps", "b.jpg"]]);
    expect(files.map((f) => f.bytes)).toEqual([7, 11]);
    expect(files.map((f) => f.relativePath)).toEqual(["folios/a.jpg", "maps/b.jpg"]);
  });

  it("never stats a remote source, and still counts it as an object", async () => {
    // A IIIF object holds no local bytes, but publish fetches and (over the threshold) tiles it — so
    // it must not read as weightless, and it must still be one object in the file counts.
    const files = await libraryInventory([
      exhibit("remote", [{ id: "r1", source: "https://example.org/iiif/1/info.json", label: "r1", width: 2000, height: 1500 }]),
    ]);
    expect(assetSize).not.toHaveBeenCalled();
    expect(files).toHaveLength(1);
    expect(files[0]!.bytes).toBeGreaterThan(0);
    expect(probeArchive(files).folder.images).toBe(1);
  });

  it("counts a stored picture at the size that its kind will have, also when no format was recorded", async () => {
    // The desktop app keeps a TIFF as a large PNG, and an import records no format for a picture.
    assetSize.mockResolvedValue(8_000_000);
    const stored = (id: string, name: string, size: number) => ({ id, source: `/assets/${name}`, label: id, width: size, height: size });
    const web = async (object: Record<string, unknown>, imageType: "image/webp" | "image/jpeg") =>
      probeArchive(await libraryInventory([exhibit("scans", [object])]), { imageType }).tiers.web.bytesByMedia.image;
    expect(await web(stored("a", "a.png", 3000), "image/jpeg")).toBe(8_000_000); // it goes out as it is
    expect(await web(stored("b", "b.png", 3000), "image/webp")).toBeLessThan(2_000_000);
    expect(await web(stored("c", "c.jpg", 3000), "image/jpeg")).toBeLessThan(2_000_000);
    // Larger than an import makes a picture today: what is stored is not made again.
    const { archival } = probeArchive(await libraryInventory([exhibit("scans", [stored("d", "d.png", 12_000)])]), { tileThresholdPx: 99_999 }).tiers;
    expect(archival.bytesByMedia.image).toBe(8_000_000);
  });

  it("classifies audio and video by the media type when no format was recorded", async () => {
    const files = await libraryInventory([exhibit("av", [
      { id: "s1", source: "/assets/s1.wav", label: "s1", mediaType: "sound", duration: 60 },
      { id: "v1", source: "/assets/v1.mov", label: "v1", mediaType: "video", duration: 30 },
    ])]);
    const probe = probeArchive(files);
    expect(probe.folder.audio).toBe(1);
    expect(probe.folder.video).toBe(1);
    // Duration comes from the model, so the Opus estimate is grounded rather than inferred from bytes.
    expect(files.map((f) => f.durationSec)).toEqual([60, 30]);
  });

  it("yields between chunks — the scheduling claim, not just the result", async () => {
    // The point of chunking is that OTHER work gets to run. A macrotask queued before the walk starts
    // must therefore land BEFORE the walk finishes; with a single unyielded loop it could not.
    const objects = Array.from({ length: INVENTORY_CHUNK * 3 }, (_, i) => imported(`o${i}`));
    const order: string[] = [];
    assetSize.mockImplementation(async () => 1);

    const walk = libraryInventory([exhibit("big", objects)]).then(() => order.push("inventory-done"));
    setTimeout(() => order.push("other-work"), 0);
    await walk;

    expect(order).toEqual(["other-work", "inventory-done"]);
  });

  it("reports progress once per chunk, ending on total/total", async () => {
    const objects = Array.from({ length: INVENTORY_CHUNK * 2 + 5 }, (_, i) => imported(`o${i}`));
    const seen: [number, number][] = [];
    await libraryInventory([exhibit("big", objects)], (done, total) => seen.push([done, total]));
    // Monotone and never past the total — a progress line that goes backwards or overshoots is worse
    // than none, because the author reads it as the app being confused.
    const total = objects.length;
    expect(seen).toEqual([[INVENTORY_CHUNK, total], [INVENTORY_CHUNK * 2, total], [total, total]]);
  });

  it("an empty library produces an empty inventory and no stats", async () => {
    expect(await libraryInventory([])).toEqual([]);
    expect(assetSize).not.toHaveBeenCalled();
  });
});

describe("probeArchive cost", () => {
  it("reads each file a fixed number of times, however many files there are", () => {
    // A canary for an accidental quadratic: the figures in this file's header hold only while the work
    // grows with the number of files.
    const reads = (count: number) => {
      let n = 0;
      const files = Array.from({ length: count }, (_, i): ProbedFile => new Proxy({
        name: `scan-${i}.tif`, relativePath: `masters/scan-${i}.tif`, type: "image/tiff",
        bytes: 76_000_000, width: 6000, height: 8000,
      }, { get: (file, key) => { n++; return Reflect.get(file, key); } }));
      expect(probeArchive(files, { exhibitCount: 10 }).folder.images).toBe(count);
      return n / count;
    };
    expect(reads(2000)).toBeCloseTo(reads(200), 0);
  });
});
